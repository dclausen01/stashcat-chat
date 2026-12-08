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

/**
 * Listenfelder der Schule robust lesen. Der offizielle Client iteriert ueber
 * die Werte (`for…in`, nur Strings) — so klappt es mit Array wie Objekt; ein
 * Komma-String wird zur Sicherheit auch akzeptiert.
 */
function toList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  if (typeof value === 'string') return value.split(/[\s,]+/).filter(Boolean);
  if (value && typeof value === 'object') {
    return Object.values(value).filter((v): v is string => typeof v === 'string');
  }
  return [];
}

/**
 * Begruendung der Entscheidung einmal pro Schule in die Browser-Konsole —
 * damit sich "Warum sehe ich den Konferenz-Button nicht?" ohne Debugger
 * beantworten laesst.
 */
const loggedDecisions = new Set<string>();
function logDecision(key: string, message: string) {
  if (loggedDecisions.has(key)) return;
  loggedDecisions.add(key);
  console.info(`[Konferenz] ${message}`);
}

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
    if (!livekitEnabled || chat.type !== 'channel') return;
    if (!companyId) {
      logDecision(`nocompany:${chat.id}`, `Channel „${chat.name}“ hat keine Schul-ID — kein Konferenz-Button.`);
      return;
    }
    if (isMobileBridge()) {
      logDecision('mobile', 'In der App (WebView) noch nicht verfügbar — kein Konferenz-Button.');
      return;
    }
    if (!browserSupportsWebRtc()) {
      logDecision('webrtc', 'Browser ohne WebRTC/Kamerazugriff — kein Konferenz-Button.');
    }
  }, [livekitEnabled, chat.type, chat.id, chat.name, companyId]);

  useEffect(() => {
    if (!eligible || !companyId) return;
    let cancelled = false;
    loadCompanies()
      .then((companies) => {
        if (cancelled) return;
        const company = companies.find((c) => String(c.id) === companyId);
        const raw = company as unknown as Record<string, unknown> | undefined;
        const modules = toList(raw?.marketplace_modules);
        const permissions = toList(raw?.permission);
        const access = {
          available: modules.includes('rooms'),
          canCreate: permissions.includes('create_conference_room'),
        };
        logDecision(
          `company:${companyId}`,
          company
            ? `Schule „${company.name}“ (${companyId}): Modul „rooms“ ${access.available ? 'aktiv' : 'fehlt'}` +
                `${raw && !('marketplace_modules' in raw) ? ' (Feld marketplace_modules fehlt)' : ` (Module: ${modules.join(', ') || 'keine'})`}` +
                `, Recht „create_conference_room“ ${access.canCreate ? 'vorhanden' : 'fehlt'}` +
                `${raw && !('permission' in raw) ? ' (Feld permission fehlt)' : ''}.` +
                (access.available
                  ? access.canCreate
                    ? ' → Konferenz-Button wird angezeigt.'
                    : ' → Button nur, solange eine Konferenz läuft.'
                  : ' → kein Konferenz-Button.')
            : `Schule ${companyId} nicht in /company/member gefunden — kein Konferenz-Button.`,
        );
        setResult({ companyId, access });
      })
      .catch((err) => {
        logDecision(`error:${companyId}`, `Schuldaten nicht ladbar (${err instanceof Error ? err.message : String(err)}) — kein Konferenz-Button.`);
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
