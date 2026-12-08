import { useCallback, useEffect, useRef, useState } from 'react';
import { PhoneOff, RotateCw, X } from 'lucide-react';
import {
  ConnectionError,
  ConnectionErrorReason,
  DisconnectReason,
  ExternalE2EEKeyProvider,
  isE2EESupported,
  Room,
  RoomEvent,
} from 'livekit-client';
import E2EEWorker from 'livekit-client/e2ee-worker?worker';
import * as api from '../../api';
import type { ActiveConference } from '../../context/ConferenceContext';
import { ConferenceLobby, type JoinChoices } from './ConferenceLobby';
import { ConferenceRoom } from './ConferenceRoom';

/**
 * Neue schul.cloud-Videokonferenz (LiveKit) — Vorraum, Verbindung, Raum.
 *
 * Verbindungsaufbau wie `ConferenceService.joinRoom` im offiziellen Webclient:
 * Room mit adaptiveStream/dynacast; bei verschluesseltem Raum ein
 * ExternalE2EEKeyProvider mit dem (vom Server entschluesselten) Raumschluessel
 * als Base64-String, dann setE2EEEnabled(true) und erst danach connect().
 */

type Phase =
  | { kind: 'lobby' }
  | { kind: 'connecting' }
  | { kind: 'connected'; room: Room; roomId: string; encrypted: boolean }
  | { kind: 'ended'; title: string; message: string };

class UserFacingError extends Error {}

function joinErrorMessage(err: unknown): string {
  if (err instanceof UserFacingError) return err.message;
  if (err instanceof ConnectionError) {
    if (err.reason === ConnectionErrorReason.NotAllowed) {
      return 'Der Konferenzserver hat den Zutritt abgelehnt. Bitte versuche es erneut.';
    }
    return 'Keine Verbindung zum Konferenzserver. Bitte prüfe die Internetverbindung und versuche es erneut.';
  }
  return `Die Konferenz konnte nicht betreten werden${err instanceof Error && err.message ? `: ${err.message}` : '.'}`;
}

function disconnectMessage(reason: DisconnectReason | undefined): { title: string; message: string } {
  switch (reason) {
    case DisconnectReason.DUPLICATE_IDENTITY:
      return { title: 'Konferenz verlassen', message: 'Du bist der Konferenz auf einem anderen Gerät oder in einem anderen Fenster beigetreten.' };
    case DisconnectReason.PARTICIPANT_REMOVED:
      return { title: 'Aus der Konferenz entfernt', message: 'Du wurdest aus der Konferenz entfernt.' };
    case DisconnectReason.ROOM_DELETED:
      return { title: 'Konferenz beendet', message: 'Die Konferenz wurde beendet.' };
    default:
      return { title: 'Verbindung getrennt', message: 'Die Verbindung zur Konferenz wurde getrennt.' };
  }
}

export default function ConferenceView({
  conference,
  minimized,
  onMinimize,
  onRestore,
  onClose,
}: {
  conference: ActiveConference;
  minimized: boolean;
  onMinimize: () => void;
  onRestore: () => void;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'lobby' });
  const roomRef = useRef<Room | null>(null);
  const leavingRef = useRef(false);
  const mountedRef = useRef(true);

  // Beim Schliessen der Ansicht (auch Konferenzwechsel) immer trennen.
  useEffect(() => {
    mountedRef.current = true;
    const onUnload = () => {
      void roomRef.current?.disconnect();
    };
    window.addEventListener('pagehide', onUnload);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('pagehide', onUnload);
      leavingRef.current = true;
      void roomRef.current?.disconnect();
      roomRef.current = null;
    };
  }, []);

  const join = useCallback(
    async (choices: JoinChoices) => {
      setPhase({ kind: 'connecting' });
      leavingRef.current = false;
      let room: Room | null = null;
      try {
        const info = await api.joinConference(conference.chatType, conference.chatId);
        if (!info.url) throw new UserFacingError('Der Server hat keine Adresse für den Konferenzraum geliefert.');
        if (!info.urlAllowed) {
          throw new UserFacingError(
            `Der Konferenzserver (${info.url}) ist für den BBZ Chat nicht freigegeben. Bitte die Administration, ihn in LIVEKIT_URL einzutragen.`,
          );
        }
        if (info.e2eeKey && !isE2EESupported()) {
          throw new UserFacingError(
            'Diese Konferenz ist Ende-zu-Ende-verschlüsselt, aber dieser Browser unterstützt das nicht. Bitte einen aktuellen Chrome, Edge, Firefox oder Safari verwenden.',
          );
        }

        let keyProvider: ExternalE2EEKeyProvider | null = null;
        if (info.e2eeKey) {
          keyProvider = new ExternalE2EEKeyProvider();
          room = new Room({
            adaptiveStream: true,
            dynacast: true,
            encryption: { keyProvider, worker: new E2EEWorker() },
          });
          await keyProvider.setKey(info.e2eeKey);
          await room.setE2EEEnabled(true);
        } else {
          room = new Room({ adaptiveStream: true, dynacast: true });
        }
        roomRef.current = room;

        const connectedRoom = room;
        connectedRoom.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
          if (leavingRef.current || !mountedRef.current) return;
          roomRef.current = null;
          setPhase({ kind: 'ended', ...disconnectMessage(reason) });
        });

        await connectedRoom.connect(info.url, info.token);
        if (!mountedRef.current || leavingRef.current) {
          void connectedRoom.disconnect();
          return;
        }

        // Geraete erst nach dem Verbinden einschalten. Ein Fehler hier (z. B.
        // Kamera belegt) soll das Beitreten nicht abbrechen.
        const local = connectedRoom.localParticipant;
        await Promise.allSettled([
          choices.micOn ? local.setMicrophoneEnabled(true, choices.micId ? { deviceId: choices.micId } : undefined) : null,
          choices.camOn ? local.setCameraEnabled(true, choices.camId ? { deviceId: choices.camId } : undefined) : null,
        ]);
        await connectedRoom.startAudio().catch(() => {});

        setPhase({ kind: 'connected', room: connectedRoom, roomId: info.room.id, encrypted: !!info.e2eeKey });
      } catch (err) {
        if (room) {
          leavingRef.current = true;
          void room.disconnect();
        }
        roomRef.current = null;
        if (!mountedRef.current) return;
        if (!(err instanceof UserFacingError)) console.warn('[Konferenz] Beitritt fehlgeschlagen', err);
        setPhase({ kind: 'ended', title: 'Beitritt fehlgeschlagen', message: joinErrorMessage(err) });
      }
    },
    [conference.chatType, conference.chatId],
  );

  const leave = useCallback(() => {
    leavingRef.current = true;
    void roomRef.current?.disconnect();
    roomRef.current = null;
    onClose();
  }, [onClose]);

  if (phase.kind === 'lobby' || phase.kind === 'connecting') {
    return (
      <ConferenceLobby
        chatName={conference.chatName}
        joining={phase.kind === 'connecting'}
        onJoin={(choices) => void join(choices)}
        onCancel={leave}
      />
    );
  }

  if (phase.kind === 'ended') {
    return (
      <div className="fixed inset-0 z-[70] flex items-center justify-center bg-surface-950/95 p-4 text-white" role="alertdialog" aria-modal="true" aria-label={phase.title}>
        <div className="w-full max-w-sm rounded-2xl bg-surface-900 p-8 text-center shadow-2xl">
          <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-red-500/15">
            <PhoneOff size={28} className="text-red-300" />
          </div>
          <h2 className="mb-1 text-lg font-semibold">{phase.title}</h2>
          <p className="mb-6 text-sm text-surface-300">{phase.message}</p>
          <div className="flex gap-3">
            <button type="button" onClick={onClose} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-surface-700 px-4 py-2.5 text-sm font-medium text-surface-200 hover:bg-surface-800">
              <X size={16} /> Schließen
            </button>
            <button type="button" onClick={() => setPhase({ kind: 'lobby' })} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary-700">
              <RotateCw size={16} /> Erneut beitreten
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <ConferenceRoom
      room={phase.room}
      roomId={phase.roomId}
      encrypted={phase.encrypted}
      conference={conference}
      minimized={minimized}
      onMinimize={onMinimize}
      onRestore={onRestore}
      onLeave={leave}
    />
  );
}
