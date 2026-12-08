import { useCallback, useEffect, useState } from 'react';
import { Loader2, Mic, MicOff, Video, VideoOff } from 'lucide-react';
import { createLocalVideoTrack, Room, type LocalVideoTrack } from 'livekit-client';
import { TrackVideo } from './ConferenceTile';
import { ControlButton } from './ConferenceRoom';

export interface JoinChoices {
  micOn: boolean;
  camOn: boolean;
  micId?: string;
  camId?: string;
}

// Wie der offizielle Client (conference_mic_on_join / conference_vid_on_join)
// merkt sich der Vorraum die letzte Wahl.
const MIC_KEY = 'schulchat_conference_mic';
const CAM_KEY = 'schulchat_conference_cam';

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // privater Modus o. ä. — dann eben nicht merken
  }
}

function mediaError(err: unknown, what: 'Kamera' | 'Mikrofon'): string {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError') return `Kein Zugriff auf ${what === 'Kamera' ? 'die Kamera' : 'das Mikrofon'} — bitte im Browser erlauben.`;
  if (name === 'NotFoundError') return what === 'Kamera' ? 'Keine Kamera gefunden.' : 'Kein Mikrofon gefunden.';
  if (name === 'NotReadableError') return `${what} wird gerade von einem anderen Programm benutzt.`;
  return err instanceof Error ? err.message : `${what} nicht verfügbar.`;
}

/**
 * Vorraum: Kamera-Vorschau, Mikrofon/Kamera vorwaehlen, dann "Beitreten".
 * Der Klick auf "Beitreten" ist zugleich die User-Geste, die Browser fuer die
 * Tonwiedergabe verlangen.
 */
export function ConferenceLobby({
  chatName,
  joining,
  onJoin,
  onCancel,
}: {
  chatName: string;
  joining: boolean;
  onJoin: (choices: JoinChoices) => void;
  onCancel: () => void;
}) {
  const [micOn, setMicOn] = useState(() => readFlag(MIC_KEY));
  const [camOn, setCamOn] = useState(() => readFlag(CAM_KEY));
  const [micId, setMicId] = useState<string>('');
  const [camId, setCamId] = useState<string>('');
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [cams, setCams] = useState<MediaDeviceInfo[]>([]);
  const [preview, setPreview] = useState<LocalVideoTrack | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadDevices = useCallback(() => {
    Promise.all([Room.getLocalDevices('audioinput', false), Room.getLocalDevices('videoinput', false)])
      .then(([a, v]) => {
        setMics(a.filter((d) => d.deviceId));
        setCams(v.filter((d) => d.deviceId));
      })
      .catch(() => {
        // Geraeteliste ist nur Komfort
      });
  }, []);

  useEffect(loadDevices, [loadDevices]);

  // Kamera-Vorschau an/aus bzw. Geraet wechseln. Die Spur wird beim Wechsel
  // und beim Verlassen des Vorraums immer gestoppt (Kameralicht aus).
  useEffect(() => {
    if (!camOn) return;
    let cancelled = false;
    let track: LocalVideoTrack | null = null;
    createLocalVideoTrack(camId ? { deviceId: camId } : {})
      .then((t) => {
        if (cancelled) {
          t.stop();
          return;
        }
        track = t;
        setPreview(t);
        loadDevices(); // nach der Freigabe kennt der Browser die Geraetenamen
      })
      .catch((err) => {
        if (cancelled) return;
        setError(mediaError(err, 'Kamera'));
        setCamOn(false);
      });
    return () => {
      cancelled = true;
      track?.stop();
      setPreview(null);
    };
  }, [camOn, camId, loadDevices]);

  const toggleMic = async () => {
    setError(null);
    if (micOn) {
      setMicOn(false);
      return;
    }
    // Berechtigung schon im Vorraum einholen, damit "Beitreten" nicht haengt.
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: micId ? { deviceId: micId } : true });
      stream.getTracks().forEach((t) => t.stop());
      setMicOn(true);
      loadDevices();
    } catch (err) {
      setError(mediaError(err, 'Mikrofon'));
    }
  };

  const join = () => {
    writeFlag(MIC_KEY, micOn);
    writeFlag(CAM_KEY, camOn);
    // Vorschau freigeben — im Raum oeffnet LiveKit die Kamera selbst.
    preview?.stop();
    setPreview(null);
    onJoin({ micOn, camOn, micId: micId || undefined, camId: camId || undefined });
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-surface-950/95 p-4 text-white" role="dialog" aria-modal="true" aria-label="Videokonferenz beitreten">
      <div className="w-full max-w-xl rounded-2xl bg-surface-900 p-6 shadow-2xl">
        <h2 className="text-lg font-semibold">Videokonferenz</h2>
        <p className="mb-4 truncate text-sm text-surface-400">{chatName}</p>

        <div className="relative mb-4 flex aspect-video items-center justify-center overflow-hidden rounded-xl bg-surface-800">
          {preview && !joining ? (
            <TrackVideo track={preview} mirror />
          ) : (
            <span className="text-sm text-surface-400">{joining ? 'Verbinde…' : camOn ? 'Kamera wird gestartet…' : 'Kamera ist aus'}</span>
          )}
          <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-3">
            <ControlButton pressed={micOn} variant={micOn ? 'default' : 'off'} onClick={() => void toggleMic()} label={micOn ? 'Mikrofon ausschalten' : 'Mikrofon einschalten'}>
              {micOn ? <Mic size={20} /> : <MicOff size={20} />}
            </ControlButton>
            <ControlButton pressed={camOn} variant={camOn ? 'default' : 'off'} onClick={() => { setError(null); setCamOn((v) => !v); }} label={camOn ? 'Kamera ausschalten' : 'Kamera einschalten'}>
              {camOn ? <Video size={20} /> : <VideoOff size={20} />}
            </ControlButton>
          </div>
        </div>

        {(mics.length > 1 || cams.length > 1) && (
          <div className="mb-4 grid gap-3 sm:grid-cols-2">
            {mics.length > 1 && (
              <label className="text-xs text-surface-400">
                Mikrofon
                <select value={micId} onChange={(e) => setMicId(e.target.value)} className="mt-1 block w-full rounded-lg border border-surface-700 bg-surface-800 px-2 py-1.5 text-sm text-white">
                  <option value="">Standard</option>
                  {mics.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>{d.label || `Mikrofon ${i + 1}`}</option>
                  ))}
                </select>
              </label>
            )}
            {cams.length > 1 && (
              <label className="text-xs text-surface-400">
                Kamera
                <select value={camId} onChange={(e) => setCamId(e.target.value)} className="mt-1 block w-full rounded-lg border border-surface-700 bg-surface-800 px-2 py-1.5 text-sm text-white">
                  <option value="">Standard</option>
                  {cams.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>{d.label || `Kamera ${i + 1}`}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}

        {error && <p className="mb-4 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-200">{error}</p>}

        <div className="flex gap-3">
          <button type="button" onClick={onCancel} className="flex-1 rounded-xl border border-surface-700 px-4 py-2.5 text-sm font-medium text-surface-200 hover:bg-surface-800">
            Abbrechen
          </button>
          <button
            type="button"
            onClick={join}
            disabled={joining}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-70"
          >
            {joining && <Loader2 size={16} className="animate-spin" />}
            {joining ? 'Verbinde…' : 'Beitreten'}
          </button>
        </div>
      </div>
    </div>
  );
}
