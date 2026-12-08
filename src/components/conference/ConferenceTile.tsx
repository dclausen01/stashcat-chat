import { useEffect, useRef } from 'react';
import { clsx } from 'clsx';
import { MicOff, MonitorUp, Pin } from 'lucide-react';
import type { Room, Track } from 'livekit-client';
import Avatar from '../Avatar';
import { participantName, type TileItem } from './conferenceUtils';

/** Haengt eine Video-Spur an ein <video>-Element (Ton laeuft separat ueber RoomAudio). */
export function TrackVideo({
  track,
  mirror = false,
  fit = 'cover',
}: {
  track: Track;
  mirror?: boolean;
  fit?: 'cover' | 'contain';
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      className={clsx(
        'h-full w-full',
        fit === 'cover' ? 'object-cover' : 'object-contain',
        mirror && '-scale-x-100',
      )}
    />
  );
}

/** Sichtbare Video-Spur einer Kachel, falls vorhanden und nicht stummgeschaltet. */
function visibleTrack(item: TileItem): Track | undefined {
  const pub = item.publication;
  if (!pub || pub.isMuted || !pub.track) return undefined;
  return pub.track;
}

export function ConferenceTile({
  item,
  pinned = false,
  compact = false,
  onTogglePin,
}: {
  item: TileItem;
  pinned?: boolean;
  compact?: boolean;
  onTogglePin?: () => void;
}) {
  const { participant, source } = item;
  const track = visibleTrack(item);
  const name = participantName(participant);
  const label = source === 'screen'
    ? `Bildschirm von ${participant.isLocal ? 'dir' : name}`
    : participant.isLocal ? `${name} (Du)` : name;
  const image = participant.attributes?.user_image || null;
  const micOff = source === 'camera' && !participant.isMicrophoneEnabled;

  return (
    <div
      className={clsx(
        'group relative flex h-full w-full items-center justify-center overflow-hidden rounded-xl bg-surface-800',
        source === 'camera' && participant.isSpeaking && 'ring-2 ring-primary-400',
      )}
    >
      {track ? (
        <TrackVideo
          track={track}
          mirror={participant.isLocal && source === 'camera'}
          fit={source === 'screen' ? 'contain' : 'cover'}
        />
      ) : (
        <Avatar name={name} image={image} size={compact ? 'md' : 'lg'} />
      )}

      <div className="pointer-events-none absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-md bg-black/60 px-2 py-1 text-xs text-white">
        {source === 'screen' && <MonitorUp size={12} className="shrink-0" />}
        {micOff && <MicOff size={12} className="shrink-0 text-red-400" aria-label="Mikrofon aus" />}
        <span className="truncate">{label}</span>
      </div>

      {onTogglePin && (
        <button
          type="button"
          onClick={onTogglePin}
          className={clsx(
            'absolute right-2 top-2 rounded-md bg-black/60 p-1.5 text-white transition focus:opacity-100',
            pinned ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
          )}
          aria-pressed={pinned}
          title={pinned ? 'Nicht mehr groß anzeigen' : 'Groß anzeigen'}
        >
          <Pin size={14} />
        </button>
      )}
    </div>
  );
}

/** Spielt den Ton aller entfernten Teilnehmer ab (Mikrofon und Bildschirmton). */
export function RoomAudio({ room }: { room: Room }) {
  const tracks: Track[] = [];
  for (const p of room.remoteParticipants.values()) {
    for (const pub of p.audioTrackPublications.values()) {
      if (pub.track && pub.isSubscribed) tracks.push(pub.track);
    }
  }
  return (
    <div hidden>
      {tracks.map((t) => (
        <AudioTrackElement key={t.sid ?? t.mediaStreamTrack.id} track={t} />
      ))}
    </div>
  );
}

function AudioTrackElement({ track }: { track: Track }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);
  return <audio ref={ref} autoPlay />;
}
