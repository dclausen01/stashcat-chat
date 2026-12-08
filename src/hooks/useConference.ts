import { useCallback, useEffect, useState } from 'react';
import * as api from '../api';
import type { ConferenceStatus } from '../api';
import type { ChatTarget, Company } from '../types';
import { useConfig } from '../context/ConfigContext';
import { isMobileBridge } from '../lib/mobileBridge';
import { useRealtimeEvents } from './useRealtimeEvents';

/**
 * Wer die neue Videokonferenz (LiveKit) nutzen darf — nachgebaut nach dem
 * Chat-Kopf des offiziellen Webclients:
 *  - Die Schule hat das Marktplatz-Modul "rooms".
 *  - Nur in Channels (in 1:1-Chats nutzt schul.cloud Anrufe).
 *  - Starten darf, wer das Recht "create_conference_room" hat; beitreten darf
 *    jedes Mitglied, sobald eine Konferenz laeuft.
 * Zusaetzlich hier: LIVEKIT_URL ist auf dem Server gesetzt, der Browser kann
 * WebRTC, und es ist nicht die Flutter-App (deren WebView ist noch nicht auf
 * Kamera/Mikrofon vorbereitet). Sonst bleibt es bei Jitsi ueber den Chat Bot.
 */

const COMPANY_TTL = 5 * 60 * 1000;
let companiesCache: { at: number; promise: Promise<Company[]> } | null = null;

function loadCompanies(): Promise<Company[]> {
  if (!companiesCache || Date.now() - companiesCache.at > COMPANY_TTL) {
    const promise = api.getCompanies().catch((err) => {
      companiesCache = null;
      throw err;
    });
    companiesCache = { at: Date.now(), promise };
  }
  return companiesCache.promise;
}

export interface ConferenceAccess {
  /** Neue Videokonferenz grundsaetzlich nutzbar (Modul, Server, Browser). */
  available: boolean;
  /** Eigenes Recht, eine Konferenz zu starten. */
  canCreate: boolean;
}

const NO_ACCESS: ConferenceAccess = { available: false, canCreate: false };

function browserSupportsWebRtc(): boolean {
  return typeof window !== 'undefined' && typeof window.RTCPeerConnection === 'function' && !!navigator.mediaDevices;
}

export function useConferenceAccess(chat: ChatTarget): ConferenceAccess {
  const { livekitEnabled } = useConfig();
  // Ergebnis je Schule merken, damit beim Channel-Wechsel nie die Rechte
  // einer anderen Schule durchscheinen.
  const [result, setResult] = useState<{ companyId: string; access: ConferenceAccess } | null>(null);
  const companyId = chat.type === 'channel' ? chat.company_id : undefined;
  const eligible = !!livekitEnabled && !!companyId && !isMobileBridge() && browserSupportsWebRtc();

  useEffect(() => {
    if (!eligible || !companyId) return;
    let cancelled = false;
    loadCompanies()
      .then((companies) => {
        if (cancelled) return;
        const company = companies.find((c) => String(c.id) === companyId);
        const modules = company?.marketplace_modules ?? [];
        const permissions = company?.permission ?? [];
        setResult({
          companyId,
          access: {
            available: modules.includes('rooms'),
            canCreate: permissions.includes('create_conference_room'),
          },
        });
      })
      .catch(() => {
        if (!cancelled) setResult({ companyId, access: NO_ACCESS });
      });
    return () => {
      cancelled = true;
    };
  }, [eligible, companyId]);

  return eligible && result?.companyId === companyId ? result.access : NO_ACCESS;
}

const EMPTY_STATUS: ConferenceStatus = { room: null, participants: [] };

/** Laufende Konferenz eines Channels samt Teilnehmern, live ueber SSE aktualisiert. */
export function useChannelConference(chat: ChatTarget, enabled: boolean) {
  // Status je Chat merken: nach einem Chatwechsel gilt der alte nicht mehr.
  const [state, setState] = useState<{ chatId: string; status: ConferenceStatus } | null>(null);
  const chatId = chat.id;
  const chatType = chat.type;
  const active = enabled && chatType === 'channel';

  const refresh = useCallback(() => {
    if (!active) return;
    api
      .getConferenceStatus(chatType, chatId)
      .then((next) =>
        setState((prev) =>
          prev?.chatId === chatId && prev.status.room?.id === next.room?.id && sameParticipants(prev.status, next)
            ? prev
            : { chatId, status: next },
        ),
      )
      .catch(() => {});
  }, [active, chatType, chatId]);

  useEffect(refresh, [refresh]);

  // Ereignisse anderer Channels ignorieren; ohne chat_id lieber neu laden.
  const onLivekitEvent = useCallback(
    (data: unknown) => {
      const room = (data as { room?: { chat_id?: unknown } } | null)?.room;
      if (room?.chat_id != null && String(room.chat_id) !== chatId) return;
      refresh();
    },
    [chatId, refresh],
  );

  useRealtimeEvents(
    {
      livekit_room_started: onLivekitEvent,
      livekit_participant_joined: onLivekitEvent,
      livekit_participant_left: onLivekitEvent,
      reconnect: refresh,
    },
    active,
  );

  const status = active && state?.chatId === chatId ? state.status : EMPTY_STATUS;
  return { status, refresh };
}

function sameParticipants(a: ConferenceStatus, b: ConferenceStatus): boolean {
  if (a.participants.length !== b.participants.length) return false;
  return a.participants.every((p, i) => p.userId === b.participants[i].userId && p.name === b.participants[i].name);
}
