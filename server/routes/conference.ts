import { Router } from 'express';
import type { StashcatClient } from 'stashcat-api';
import { errorMessage, serverLog } from '../lib/logging';
import { createLivekitKey, decryptLivekitKey, isLivekitUrlAllowed } from '../lib/livekit';

/**
 * Neue schul.cloud-Videokonferenz (LiveKit, Marktplatz-Modul "rooms").
 *
 * Ablauf nachgebaut nach `ConferenceService.joinRoomOfChat` im offiziellen
 * Webclient: pro Chat gibt es hoechstens einen Raum. Existiert er, wird mit
 * `/conference/join` beigetreten, sonst mit `/conference/create` angelegt.
 * In verschluesselten Chats ist der Raum Ende-zu-Ende-verschluesselt: Der
 * Raumschluessel liegt mit dem Chat-Schluessel verschluesselt beim Server.
 * Wie bei den Nachrichten entschluesselt ihn dieser Server und reicht ihn an
 * den Browser weiter, der ihn an LiveKit uebergibt.
 */

const router = Router();

type ChatType = 'channel' | 'conversation';

interface ApiRoom {
  id: string | number;
  name?: string;
  chat_id?: string | number;
  chat_type?: string;
  created_at?: string | number;
  room_url?: string;
  encryption_type?: string;
  encryption_key?: string | null;
  encryption_key_iv?: string | null;
}

interface ApiParticipant {
  name?: string;
  identity?: string;
  attributes?: { user_id?: string | number; user_image?: string };
}

function parseChatType(value: string): ChatType | null {
  return value === 'channel' || value === 'conversation' ? value : null;
}

function toBool(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

/** Die Stashcat-API meldet "kein Raum" als Fehlerstatus `not_found`. */
function isNotFound(err: unknown): boolean {
  return /not_found/i.test(errorMessage(err));
}

/** Chat-Schluessel, falls der Chat verschluesselt ist, sonst null. */
async function getChatKey(client: StashcatClient, chatType: ChatType, chatId: string): Promise<Buffer | null> {
  if (chatType === 'channel') {
    const channel = await client.getChannelInfo(chatId, true);
    return toBool(channel.encrypted) ? client.getChannelAesKey(chatId) : null;
  }
  const conversation = await client.getConversation(chatId);
  return toBool(conversation.encrypted) ? client.getConversationAesKey(chatId) : null;
}

async function getRoom(client: StashcatClient, chatType: ChatType, chatId: string): Promise<ApiRoom | null> {
  try {
    const data = client.api.createAuthenticatedRequestData({ chat_id: chatId, chat_type: chatType });
    const result = await client.api.post<{ room?: ApiRoom }>('/conference/get', data);
    return result.room ?? null;
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
}

function publicRoom(room: ApiRoom) {
  return {
    id: String(room.id),
    encrypted: !!room.encryption_type && room.encryption_type !== 'none',
    createdAt: room.created_at ? Number(room.created_at) * 1000 : null,
  };
}

/**
 * Raumschluessel fuer den Browser. Ein verschluesselter Raum ohne Chat-Schluessel
 * ist ein Fehler — niemals unverschluesselt beitreten, wenn der Raum E2EE verlangt.
 */
function roomKey(room: ApiRoom, chatKey: Buffer | null): string | null {
  if (!room.encryption_type || room.encryption_type === 'none') return null;
  if (!chatKey) throw new Error('Der Konferenzraum ist verschlüsselt, aber der Chat-Schlüssel fehlt.');
  if (!room.encryption_key || !room.encryption_key_iv) {
    throw new Error('Der Konferenzraum ist verschlüsselt, liefert aber keinen Schlüssel.');
  }
  return decryptLivekitKey(chatKey, room.encryption_key, room.encryption_key_iv);
}

// Status fuer den Chat-Kopf: laeuft ein Raum, und wer ist drin?
router.get('/conference/:chatType/:chatId', async (req, res) => {
  const chatType = parseChatType(req.params.chatType);
  if (!chatType) return res.status(400).json({ error: 'Ungültiger Chat-Typ' });
  const chatId = String(req.params.chatId);
  try {
    const client = req.client!;
    const room = await getRoom(client, chatType, chatId);
    if (!room) return res.json({ room: null, participants: [] });

    let participants: ApiParticipant[] = [];
    try {
      const data = client.api.createAuthenticatedRequestData({ id: String(room.id), chat_id: chatId, chat_type: chatType });
      const result = await client.api.post<{ participants?: ApiParticipant[] }>('/conference/list_participants', data);
      participants = result.participants ?? [];
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
    res.json({
      room: publicRoom(room),
      participants: participants.map((p) => ({
        userId: p.attributes?.user_id != null ? String(p.attributes.user_id) : '',
        name: p.name || '',
        image: p.attributes?.user_image || null,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err, 'Konferenzstatus konnte nicht geladen werden') });
  }
});

// Beitreten — legt den Raum an, wenn noch keiner laeuft.
router.post('/conference/:chatType/:chatId/join', async (req, res) => {
  const chatType = parseChatType(req.params.chatType);
  if (!chatType) return res.status(400).json({ error: 'Ungültiger Chat-Typ' });
  const chatId = String(req.params.chatId);
  try {
    const client = req.client!;
    const chatKey = await getChatKey(client, chatType, chatId);
    const existing = await getRoom(client, chatType, chatId);

    let room: ApiRoom;
    let token: string;
    let e2eeKey: string | null;
    let expiresAt: number | null = null;

    if (existing) {
      const data = client.api.createAuthenticatedRequestData({ id: String(existing.id) });
      const result = await client.api.post<{ access_token?: string; expiration_time?: string | number; room?: ApiRoom }>(
        '/conference/join',
        data,
      );
      if (!result.access_token || !result.room) throw new Error('Beitritt zur Konferenz fehlgeschlagen.');
      room = result.room;
      token = result.access_token;
      e2eeKey = roomKey(room, chatKey);
      expiresAt = result.expiration_time ? Number(result.expiration_time) * 1000 : null;
    } else {
      const created = chatKey ? createLivekitKey(chatKey) : null;
      const data = client.api.createAuthenticatedRequestData({
        chat_id: chatId,
        chat_type: chatType,
        encryption_type: created ? 'shared_key' : 'none',
        encrypted_encryption_key: created?.encryptedKey,
        encrypted_encryption_key_iv: created?.iv,
      });
      const result = await client.api.post<{ conference_room?: ApiRoom; access_token?: string }>('/conference/create', data);
      if (!result.access_token || !result.conference_room) throw new Error('Konferenz konnte nicht erstellt werden.');
      room = result.conference_room;
      token = result.access_token;
      // Hat parallel schon jemand einen Raum angelegt, liefert der Server dessen
      // Schluessel statt unseres — dann den gelieferten entschluesseln.
      e2eeKey = created && room.encryption_key === created.encryptedKey ? created.key : roomKey(room, chatKey);
    }

    const url = room.room_url || '';
    const urlAllowed = isLivekitUrlAllowed(url);
    if (!urlAllowed) {
      serverLog(`[Conference] room_url ${url || '(leer)'} ist nicht in LIVEKIT_URL freigegeben — der Browser darf sich nicht verbinden.`);
    }
    serverLog(`[Conference] ${existing ? 'join' : 'create'} ${chatType} ${chatId} room=${room.id} e2ee=${!!e2eeKey}`);
    res.json({ url, urlAllowed, token, e2eeKey, expiresAt, room: publicRoom(room) });
  } catch (err) {
    serverLog(`[Conference] join failed for ${chatType} ${chatId}: ${errorMessage(err)}`);
    res.status(500).json({ error: errorMessage(err, 'Konferenz konnte nicht betreten werden') });
  }
});

// Personen anklingeln (offizieller Client: "Einladen" in der Teilnehmerliste).
router.post('/conference/rooms/:roomId/invite', async (req, res) => {
  const userIds = (req.body as { userIds?: unknown })?.userIds;
  if (!Array.isArray(userIds) || userIds.length === 0) {
    return res.status(400).json({ error: 'Keine Personen ausgewählt' });
  }
  try {
    const client = req.client!;
    const data = client.api.createAuthenticatedRequestData({
      room_id: String(req.params.roomId),
      user_ids: userIds.map(String),
      emails: [],
    });
    const result = await client.api.post<{ invite_url?: string }>('/conference/invite', data);
    res.json({ inviteUrl: result.invite_url ?? null });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err, 'Einladung fehlgeschlagen') });
  }
});

// Einladungslink fuer Gaeste (offizieller Client: "Link kopieren").
router.post('/conference/rooms/:roomId/link', async (req, res) => {
  try {
    const client = req.client!;
    const data = client.api.createAuthenticatedRequestData({
      room_id: String(req.params.roomId),
      user_ids: [],
      emails: [],
    });
    const result = await client.api.post<{ invite_url?: string }>('/conference/invite', data);
    if (!result.invite_url) throw new Error('Kein Einladungslink erhalten');
    res.json({ inviteUrl: result.invite_url });
  } catch (err) {
    res.status(500).json({ error: errorMessage(err, 'Einladungslink konnte nicht erstellt werden') });
  }
});

export default router;
