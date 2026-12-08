import { useEffect, useState } from 'react';
import { clsx } from 'clsx';
import {
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  MonitorX,
  PhoneOff,
  Settings,
  Users,
  Video,
  VideoOff,
  Volume2,
  WifiOff,
} from 'lucide-react';
import { ConnectionState, RoomEvent, type Room } from 'livekit-client';
import { ConferenceTile, RoomAudio } from './ConferenceTile';
import { collectTiles, type TileItem } from './conferenceUtils';
import { ConferenceParticipantsPanel } from './ConferenceParticipantsPanel';
import { ConferenceDeviceMenu } from './ConferenceDeviceMenu';
import { useRoomVersion } from './useRoomVersion';
import { useLayoutMode } from '../../hooks/useLayoutMode';
import type { ActiveConference } from '../../context/ConferenceContext';

interface Props {
  room: Room;
  roomId: string;
  encrypted: boolean;
  conference: ActiveConference;
  minimized: boolean;
  onMinimize: () => void;
  onRestore: () => void;
  onLeave: () => void;
}

function gridColumns(count: number, narrow: boolean): number {
  if (narrow) return count <= 2 ? 1 : 2;
  if (count <= 1) return 1;
  if (count <= 4) return 2;
  if (count <= 9) return 3;
  if (count <= 16) return 4;
  return 5;
}

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mmss = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return h ? `${h}:${mmss}` : mmss;
}

function Duration({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return <span className="tabular-nums">{formatDuration(now - since)}</span>;
}

const canShareScreen = typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';

export function ConferenceRoom({ room, roomId, encrypted, conference, minimized, onMinimize, onRestore, onLeave }: Props) {
  useRoomVersion(room);
  const layout = useLayoutMode();
  const [joinedAt] = useState(() => Date.now());
  const [pinnedKey, setPinnedKey] = useState<string | null>(null);
  const [panel, setPanel] = useState<'none' | 'participants' | 'devices'>('none');
  const [busy, setBusy] = useState<null | 'mic' | 'camera' | 'screen'>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [encryptionError, setEncryptionError] = useState(false);

  useEffect(() => {
    const onError = () => setEncryptionError(true);
    room.on(RoomEvent.EncryptionError, onError);
    return () => {
      room.off(RoomEvent.EncryptionError, onError);
    };
  }, [room]);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(id);
  }, [notice]);

  const local = room.localParticipant;
  const micOn = local.isMicrophoneEnabled;
  const camOn = local.isCameraEnabled;
  const screenOn = local.isScreenShareEnabled;
  const { cameras, screens } = collectTiles(room);
  const participantCount = cameras.length;
  const reconnecting =
    room.state === ConnectionState.Reconnecting || room.state === ConnectionState.SignalReconnecting;

  // Gross angezeigt wird: angeheftete Kachel, sonst eine Bildschirmfreigabe.
  const allTiles = [...screens, ...cameras];
  const pinned = pinnedKey ? allTiles.find((t) => t.key === pinnedKey) : undefined;
  const focus: TileItem | undefined = pinned ?? screens[0];

  const toggle = async (kind: 'mic' | 'camera' | 'screen') => {
    if (busy) return;
    setBusy(kind);
    try {
      if (kind === 'mic') await local.setMicrophoneEnabled(!micOn);
      else if (kind === 'camera') await local.setCameraEnabled(!camOn);
      else await local.setScreenShareEnabled(!screenOn, { audio: true });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError') {
        setNotice(
          kind === 'screen'
            ? 'Bildschirmfreigabe abgebrochen oder nicht erlaubt.'
            : `Kein Zugriff auf ${kind === 'mic' ? 'das Mikrofon' : 'die Kamera'} — bitte im Browser erlauben.`,
        );
      } else if (name === 'NotFoundError') {
        setNotice(`Kein${kind === 'mic' ? ' Mikrofon' : 'e Kamera'} gefunden.`);
      } else if (kind !== 'screen' || name !== 'AbortError') {
        setNotice(err instanceof Error ? err.message : 'Aktion fehlgeschlagen.');
      }
    } finally {
      setBusy(null);
    }
  };

  const togglePin = (key: string) => setPinnedKey((cur) => (cur === key ? null : key));

  // ── Minimiert: kleines Fenster unten rechts ──────────────────────────────
  if (minimized) {
    const speaker = room.activeSpeakers.find((p) => !p.isLocal);
    const preview =
      focus ??
      cameras.find((t) => t.participant === speaker) ??
      cameras.find((t) => !t.participant.isLocal && t.publication?.track && !t.publication.isMuted) ??
      cameras[0];
    return (
      <div
        className="fixed bottom-4 right-4 z-[70] w-80 overflow-hidden rounded-2xl border border-surface-700 bg-surface-900 text-white shadow-2xl"
        role="region"
        aria-label={`Videokonferenz ${conference.chatName}`}
      >
        <RoomAudio room={room} />
        <div className="aspect-video">{preview && <ConferenceTile item={preview} compact />}</div>
        <div className="flex items-center gap-1 px-2 py-2">
          <span className="min-w-0 flex-1 truncate px-1 text-xs text-surface-300">
            {conference.chatName} · {participantCount}
          </span>
          <ControlButton small pressed={micOn} variant={micOn ? 'default' : 'off'} onClick={() => void toggle('mic')} label={micOn ? 'Mikrofon ausschalten' : 'Mikrofon einschalten'}>
            {micOn ? <Mic size={16} /> : <MicOff size={16} />}
          </ControlButton>
          <ControlButton small pressed={camOn} variant={camOn ? 'default' : 'off'} onClick={() => void toggle('camera')} label={camOn ? 'Kamera ausschalten' : 'Kamera einschalten'}>
            {camOn ? <Video size={16} /> : <VideoOff size={16} />}
          </ControlButton>
          <ControlButton small onClick={onRestore} label="Konferenz vergrößern">
            <Maximize2 size={16} />
          </ControlButton>
          <ControlButton small variant="danger" onClick={onLeave} label="Konferenz verlassen">
            <PhoneOff size={16} />
          </ControlButton>
        </div>
      </div>
    );
  }

  // ── Vollansicht ──────────────────────────────────────────────────────────
  const narrow = layout === 'mobile';
  const stripTiles = focus ? allTiles.filter((t) => t.key !== focus.key) : [];
  const cols = gridColumns(cameras.length, narrow);
  const rows = Math.ceil(cameras.length / cols);

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col bg-surface-950 text-white"
      role="dialog"
      aria-modal="true"
      aria-label={`Videokonferenz ${conference.chatName}`}
    >
      <RoomAudio room={room} />

      {/* Kopfzeile */}
      <header className="flex shrink-0 items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold">{conference.chatName}</h2>
          <p className="flex items-center gap-2 text-xs text-surface-400">
            <Duration since={joinedAt} />
            <span>·</span>
            <span>{participantCount} {participantCount === 1 ? 'Person' : 'Personen'}</span>
            {encrypted && room.isE2EEEnabled && (
              <span className="inline-flex items-center gap-1 text-green-400" title="Ende-zu-Ende-verschlüsselt">
                <Lock size={12} /> verschlüsselt
              </span>
            )}
          </p>
        </div>
        <ControlButton onClick={onMinimize} label="Minimieren — im Chat weiterarbeiten">
          <Minimize2 size={18} />
        </ControlButton>
      </header>

      {(reconnecting || !room.canPlaybackAudio || encryptionError || notice) && (
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 px-4 pb-2 text-sm">
          {reconnecting && (
            <span className="inline-flex items-center gap-2 rounded-lg bg-amber-500/20 px-3 py-1.5 text-amber-200">
              <WifiOff size={14} /> Verbindung wird wiederhergestellt…
            </span>
          )}
          {!room.canPlaybackAudio && (
            <button
              type="button"
              onClick={() => void room.startAudio()}
              className="inline-flex items-center gap-2 rounded-lg bg-primary-600 px-3 py-1.5 font-medium hover:bg-primary-700"
            >
              <Volume2 size={14} /> Ton aktivieren
            </button>
          )}
          {encryptionError && (
            <span className="rounded-lg bg-red-500/20 px-3 py-1.5 text-red-200">
              Entschlüsselung fehlgeschlagen — einzelne Teilnehmer sind evtl. nicht zu sehen oder zu hören.
            </span>
          )}
          {notice && <span className="rounded-lg bg-surface-800 px-3 py-1.5 text-surface-200">{notice}</span>}
        </div>
      )}

      {/* Buehne + Seitenleiste */}
      <div className="flex min-h-0 flex-1 gap-3 px-3 pb-3">
        <main className="min-h-0 min-w-0 flex-1">
          {focus ? (
            <div className={clsx('flex h-full min-h-0 gap-3', narrow ? 'flex-col' : 'flex-row')}>
              <div className="min-h-0 min-w-0 flex-1">
                <ConferenceTile item={focus} pinned={focus.key === pinnedKey} onTogglePin={() => togglePin(focus.key)} />
              </div>
              {stripTiles.length > 0 && (
                <div
                  className={clsx(
                    'flex shrink-0 gap-3 overflow-auto',
                    narrow ? 'h-28 flex-row' : 'w-56 flex-col',
                  )}
                >
                  {stripTiles.map((t) => (
                    <div key={t.key} className={clsx('shrink-0', narrow ? 'h-full w-40' : 'aspect-video w-full')}>
                      <ConferenceTile item={t} compact pinned={t.key === pinnedKey} onTogglePin={() => togglePin(t.key)} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div
              className="grid h-full min-h-0 gap-3"
              style={{
                gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
              }}
            >
              {cameras.map((t) => (
                <div key={t.key} className="min-h-0 min-w-0">
                  <ConferenceTile item={t} pinned={false} onTogglePin={() => togglePin(t.key)} />
                </div>
              ))}
            </div>
          )}
        </main>

        {panel === 'participants' && (
          <ConferenceParticipantsPanel
            room={room}
            roomId={roomId}
            conference={conference}
            onClose={() => setPanel('none')}
          />
        )}
      </div>

      {/* Bedienleiste */}
      <footer className="relative flex shrink-0 items-center justify-center gap-2 px-4 pb-4 pt-1 sm:gap-3">
        <ControlButton pressed={micOn} variant={micOn ? 'default' : 'off'} disabled={busy === 'mic'} onClick={() => void toggle('mic')} label={micOn ? 'Mikrofon ausschalten' : 'Mikrofon einschalten'}>
          {micOn ? <Mic size={20} /> : <MicOff size={20} />}
        </ControlButton>
        <ControlButton pressed={camOn} variant={camOn ? 'default' : 'off'} disabled={busy === 'camera'} onClick={() => void toggle('camera')} label={camOn ? 'Kamera ausschalten' : 'Kamera einschalten'}>
          {camOn ? <Video size={20} /> : <VideoOff size={20} />}
        </ControlButton>
        {canShareScreen && (
          <ControlButton pressed={screenOn} variant={screenOn ? 'on' : 'default'} disabled={busy === 'screen'} onClick={() => void toggle('screen')} label={screenOn ? 'Bildschirmfreigabe beenden' : 'Bildschirm teilen'}>
            {screenOn ? <MonitorX size={20} /> : <MonitorUp size={20} />}
          </ControlButton>
        )}
        <div className="relative">
          <ControlButton
            pressed={panel === 'devices'}
            variant={panel === 'devices' ? 'on' : 'default'}
            onClick={() => setPanel((p) => (p === 'devices' ? 'none' : 'devices'))}
            label="Geräte auswählen"
          >
            <Settings size={20} />
          </ControlButton>
          {panel === 'devices' && <ConferenceDeviceMenu room={room} onClose={() => setPanel('none')} />}
        </div>
        <ControlButton
          pressed={panel === 'participants'}
          variant={panel === 'participants' ? 'on' : 'default'}
          onClick={() => setPanel((p) => (p === 'participants' ? 'none' : 'participants'))}
          label="Teilnehmende und Einladen"
        >
          <Users size={20} />
          <span className="ml-1 text-xs tabular-nums">{participantCount}</span>
        </ControlButton>
        <ControlButton variant="danger" onClick={onLeave} label="Konferenz verlassen">
          <PhoneOff size={20} />
        </ControlButton>
      </footer>
    </div>
  );
}

export function ControlButton({
  children,
  onClick,
  label,
  pressed,
  variant = 'default',
  disabled,
  small,
}: {
  children: React.ReactNode;
  onClick: () => void;
  label: string;
  /** Fuer Umschalter (aria-pressed). */
  pressed?: boolean;
  /** off: Geraet aus (rot getoent), on: aktiv hervorgehoben, danger: Verlassen. */
  variant?: 'default' | 'off' | 'on' | 'danger';
  disabled?: boolean;
  small?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={clsx(
        'inline-flex items-center justify-center rounded-full transition disabled:opacity-50',
        small ? 'h-8 min-w-8 px-2' : 'h-12 min-w-12 px-3',
        variant === 'danger' && 'bg-red-600 text-white hover:bg-red-700',
        variant === 'on' && 'bg-primary-600 text-white hover:bg-primary-700',
        variant === 'off' && 'bg-red-500/20 text-red-300 hover:bg-red-500/30',
        variant === 'default' && 'bg-surface-800 text-white hover:bg-surface-700',
      )}
    >
      {children}
    </button>
  );
}
