import { useEffect, useState } from 'react';
import { Room } from 'livekit-client';

const KINDS: Array<{ kind: MediaDeviceKind; label: string }> = [
  { kind: 'audioinput', label: 'Mikrofon' },
  { kind: 'videoinput', label: 'Kamera' },
  { kind: 'audiooutput', label: 'Lautsprecher' },
];

// Lautsprecher waehlen geht nur, wo der Browser setSinkId kennt (nicht in Safari/Firefox aelter).
const supportsOutputSelection = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

/** Geraeteauswahl waehrend der Konferenz (Popover ueber dem Zahnrad). */
export function ConferenceDeviceMenu({ room, onClose }: { room: Room; onClose: () => void }) {
  const [devices, setDevices] = useState<Partial<Record<MediaDeviceKind, MediaDeviceInfo[]>>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const next: Partial<Record<MediaDeviceKind, MediaDeviceInfo[]>> = {};
      for (const { kind } of KINDS) {
        if (kind === 'audiooutput' && !supportsOutputSelection) continue;
        try {
          next[kind] = await Room.getLocalDevices(kind, false);
        } catch {
          next[kind] = [];
        }
      }
      if (!cancelled) setDevices(next);
    };
    void load();
    navigator.mediaDevices?.addEventListener?.('devicechange', load);
    return () => {
      cancelled = true;
      navigator.mediaDevices?.removeEventListener?.('devicechange', load);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const change = async (kind: MediaDeviceKind, deviceId: string) => {
    setError(null);
    try {
      await room.switchActiveDevice(kind, deviceId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gerät konnte nicht gewechselt werden.');
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-[71]" onClick={onClose} aria-hidden="true" />
      <div
        className="absolute bottom-full left-1/2 z-[72] mb-3 w-72 -translate-x-1/2 rounded-xl border border-surface-700 bg-surface-900 p-4 shadow-2xl"
        role="dialog"
        aria-label="Geräte auswählen"
      >
        {KINDS.filter(({ kind }) => devices[kind]).map(({ kind, label }) => {
          const list = devices[kind] ?? [];
          const current = room.getActiveDevice(kind) ?? list[0]?.deviceId ?? '';
          return (
            <label key={kind} className="mb-3 block text-xs text-surface-400 last:mb-0">
              {label}
              <select
                value={current}
                onChange={(e) => void change(kind, e.target.value)}
                disabled={list.length === 0}
                className="mt-1 block w-full rounded-lg border border-surface-700 bg-surface-800 px-2 py-1.5 text-sm text-white"
              >
                {list.length === 0 && <option value="">Kein Gerät gefunden</option>}
                {list.map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>
                    {d.label || `${label} ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
        {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
      </div>
    </>
  );
}
