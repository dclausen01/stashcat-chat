import { useEffect, useRef, useState } from 'react';
import { BellRing, Check, Link2, MicOff, Search, X } from 'lucide-react';
import type { Room } from 'livekit-client';
import * as api from '../../api';
import Avatar from '../Avatar';
import { participantName } from './conferenceUtils';
import type { ActiveConference } from '../../context/ConferenceContext';

interface Member {
  id: string;
  name: string;
  image: string | null;
}

/** So lange zeigt der offizielle Client "klingelt" an (ConferenceService.INVITE_TIME). */
const RING_MS = 120_000;

export function ConferenceParticipantsPanel({
  room,
  roomId,
  conference,
  onClose,
}: {
  room: Room;
  roomId: string;
  conference: ActiveConference;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [members, setMembers] = useState<Member[] | null>(null);
  const [ringing, setRinging] = useState<ReadonlySet<string>>(() => new Set());
  const ringTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [linkState, setLinkState] = useState<'idle' | 'loading' | 'copied' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (conference.chatType !== 'channel') return;
    let cancelled = false;
    api
      .getChannelMembers(conference.chatId)
      .then((list) => {
        if (cancelled) return;
        setMembers(
          list.map((m) => ({
            id: String(m.id),
            name: `${m.first_name ?? ''} ${m.last_name ?? ''}`.trim() || 'Unbekannt',
            image: m.image || null,
          })),
        );
      })
      .catch(() => {
        if (!cancelled) setMembers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [conference.chatType, conference.chatId]);

  useEffect(() => {
    const timers = ringTimers.current;
    return () => timers.forEach(clearTimeout);
  }, []);

  const participants = [room.localParticipant, ...room.remoteParticipants.values()];
  const inRoom = new Set(participants.map((p) => String(p.attributes?.user_id ?? '')).filter(Boolean));
  const q = query.trim().toLowerCase();
  const matches = (name: string) => !q || name.toLowerCase().includes(q);
  const invitable = (members ?? []).filter((m) => !inRoom.has(m.id) && matches(m.name));

  const ring = async (member: Member) => {
    setError(null);
    try {
      await api.inviteToConference(roomId, [member.id]);
      setRinging((cur) => new Set(cur).add(member.id));
      // "Klingelt"-Markierung nach Ablauf wieder entfernen.
      clearTimeout(ringTimers.current.get(member.id));
      ringTimers.current.set(
        member.id,
        setTimeout(() => {
          ringTimers.current.delete(member.id);
          setRinging((cur) => {
            const next = new Set(cur);
            next.delete(member.id);
            return next;
          });
        }, RING_MS),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Einladung fehlgeschlagen.');
    }
  };

  const copyLink = async () => {
    setLinkState('loading');
    try {
      const { inviteUrl } = await api.getConferenceInviteLink(roomId);
      await navigator.clipboard.writeText(inviteUrl);
      setLinkState('copied');
      setTimeout(() => setLinkState('idle'), 3000);
    } catch {
      setLinkState('error');
    }
  };

  return (
    <aside
      className="flex w-full max-w-xs shrink-0 flex-col overflow-hidden rounded-xl bg-surface-900 max-md:fixed max-md:inset-x-3 max-md:bottom-24 max-md:top-16 max-md:z-[71] max-md:max-w-none"
      aria-label="Teilnehmende"
    >
      <div className="flex items-center gap-2 border-b border-surface-800 px-4 py-3">
        <h3 className="flex-1 text-sm font-semibold">Teilnehmende ({participants.length})</h3>
        <button type="button" onClick={onClose} className="rounded-md p-1 text-surface-400 hover:bg-surface-800 hover:text-white" aria-label="Schließen">
          <X size={16} />
        </button>
      </div>

      <div className="px-4 pt-3">
        <label className="flex items-center gap-2 rounded-lg bg-surface-800 px-2 py-1.5">
          <Search size={14} className="text-surface-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Suchen"
            className="w-full bg-transparent text-sm text-white placeholder:text-surface-500 focus:outline-none"
          />
        </label>
        <button
          type="button"
          onClick={() => void copyLink()}
          disabled={linkState === 'loading'}
          className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-surface-700 px-3 py-1.5 text-sm text-surface-200 hover:bg-surface-800 disabled:opacity-60"
        >
          {linkState === 'copied' ? <Check size={14} className="text-green-400" /> : <Link2 size={14} />}
          {linkState === 'copied' ? 'Link kopiert' : linkState === 'error' ? 'Link nicht verfügbar' : 'Einladungslink kopieren'}
        </button>
        {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
        <ul className="mb-3">
          {participants
            .filter((p) => matches(participantName(p)))
            .map((p) => (
              <li key={p.identity} className="flex items-center gap-3 rounded-lg px-2 py-1.5">
                <Avatar name={participantName(p)} image={p.attributes?.user_image || null} size="sm" />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {participantName(p)}
                  {p.isLocal && <span className="text-surface-400"> (Du)</span>}
                </span>
                {!p.isMicrophoneEnabled && <MicOff size={14} className="text-surface-500" aria-label="Mikrofon aus" />}
              </li>
            ))}
        </ul>

        {conference.chatType === 'channel' && (
          <>
            <p className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-surface-500">Einladen</p>
            {members === null ? (
              <p className="px-2 py-1 text-sm text-surface-400">Mitglieder werden geladen…</p>
            ) : invitable.length === 0 ? (
              <p className="px-2 py-1 text-sm text-surface-400">{q ? 'Keine Treffer.' : 'Alle Mitglieder sind dabei.'}</p>
            ) : (
              <ul>
                {invitable.map((m) => {
                  const isRinging = ringing.has(m.id);
                  return (
                    <li key={m.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5">
                      <Avatar name={m.name} image={m.image} size="sm" />
                      <span className="min-w-0 flex-1 truncate text-sm">{m.name}</span>
                      <button
                        type="button"
                        onClick={() => void ring(m)}
                        disabled={isRinging}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-primary-300 hover:bg-surface-800 disabled:text-surface-400"
                        title={isRinging ? 'Klingelt…' : `${m.name} anklingeln`}
                      >
                        <BellRing size={13} className={isRinging ? 'animate-pulse' : undefined} />
                        {isRinging ? 'Klingelt…' : 'Anklingeln'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
