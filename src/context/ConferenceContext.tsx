import { createContext, lazy, Suspense, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { ConferenceChatType } from '../api';
import { useConfirm } from './ConfirmContext';

/**
 * Laufende Videokonferenz (LiveKit) der App. Die Konferenz liegt ueber der
 * ganzen Oberflaeche und laesst sich minimieren — dann laeuft sie in einem
 * kleinen Fenster weiter, waehrend man im Chat weiterarbeitet.
 *
 * Die Konferenzansicht (und damit livekit-client) wird erst beim ersten
 * Beitreten geladen.
 */

const ConferenceView = lazy(() => import('../components/conference/ConferenceView'));

export interface ActiveConference {
  chatType: ConferenceChatType;
  chatId: string;
  chatName: string;
}

interface ConferenceContextValue {
  active: ActiveConference | null;
  minimized: boolean;
  /** Konferenz dieses Chats oeffnen (bzw. nach vorne holen). */
  open: (conference: ActiveConference) => Promise<void>;
  setMinimized: (minimized: boolean) => void;
}

const ConferenceContext = createContext<ConferenceContextValue | null>(null);

export function ConferenceProvider({ children }: { children: ReactNode }) {
  const confirm = useConfirm();
  const [active, setActive] = useState<ActiveConference | null>(null);
  const [minimized, setMinimized] = useState(false);
  // Neuer Key pro Beitritt, damit "Erneut beitreten" frisch startet.
  const [session, setSession] = useState(0);

  const open = useCallback(
    async (conference: ActiveConference) => {
      if (active && active.chatType === conference.chatType && active.chatId === conference.chatId) {
        setMinimized(false);
        return;
      }
      if (active) {
        const ok = await confirm(
          `Du bist gerade in der Konferenz von „${active.chatName}“. Verlassen und der Konferenz von „${conference.chatName}“ beitreten?`,
          'Wechseln',
        );
        if (!ok) return;
      }
      setActive(conference);
      setMinimized(false);
      setSession((s) => s + 1);
    },
    [active, confirm],
  );

  const close = useCallback(() => {
    setActive(null);
    setMinimized(false);
  }, []);

  const value = useMemo<ConferenceContextValue>(
    () => ({ active, minimized, open, setMinimized }),
    [active, minimized, open],
  );

  return (
    <ConferenceContext value={value}>
      {children}
      {active && (
        <Suspense fallback={null}>
          <ConferenceView
            key={session}
            conference={active}
            minimized={minimized}
            onMinimize={() => setMinimized(true)}
            onRestore={() => setMinimized(false)}
            onClose={close}
          />
        </Suspense>
      )}
    </ConferenceContext>
  );
}

export function useConference(): ConferenceContextValue {
  const ctx = useContext(ConferenceContext);
  if (!ctx) throw new Error('useConference must be used within ConferenceProvider');
  return ctx;
}
