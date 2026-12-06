import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { PermissionRequest, QuestionRequest } from '@shared/protocol';
import { cueCardLeft } from '@/features/session/dock-glide';
import { useStore } from '@/state/store';
import { leftByAnswer } from './leave';
import { CardWarmup, PermissionCard } from './PermissionCard';
import { QuestionCard } from './QuestionCard';
import { seatCard } from './seat';
import './prompts.css';

const NONE_P: PermissionRequest[] = [];
const NONE_Q: QuestionRequest[] = [];

const rise = {
  initial: { opacity: 0, y: 18, scale: 0.985 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: 4, transition: { duration: 0.14, ease: [0.5, 0, 0.9, 0.4] as const } },
  transition: { type: 'spring' as const, stiffness: 440, damping: 36 },
};

/**
 * What waits above the composer: the oldest question or permission request (one at a time).
 * Rendered as direct children of the dock column. The task strip is the composer's own (its
 * stack, `TaskSlot` in Composer.tsx), so it stays with the pane whatever card asks here.
 */
export function PromptDock({ sessionId }: { sessionId: string }) {
  const permissions = useStore((s) => s.data[sessionId]?.permissions ?? NONE_P);
  const questions = useStore((s) => s.data[sessionId]?.questions ?? NONE_Q);
  const status = useStore((s) => s.sessions[sessionId]?.status);
  const running = status === 'running' || status === 'awaiting' || status === 'starting';

  const queue: ({ kind: 'permission'; req: PermissionRequest } | { kind: 'question'; req: QuestionRequest })[] = [
    ...permissions.map((req) => ({ kind: 'permission' as const, req })),
    ...questions.map((req) => ({ kind: 'question' as const, req })),
  ].sort((a, b) => a.req.createdAt - b.req.createdAt);
  const head = queue[0];
  const more = queue.length - 1;
  // The card that stood last, for the moment it has gone.
  const headId = head?.req.id;
  const last = useRef<string | undefined>(undefined);
  useEffect(
    () => () => {
      last.current = headId;
    },
    [headId],
  );
  // A card the bridge took away (answered on the phone or in the deck, a stopped turn) has faded
  // where it stood and gives its room back now: the conversation's end is told, as it is when the
  // person answers here (leave.ts), and follows once the window draws on time again.
  const gone = () => {
    if (last.current && !leftByAnswer(last.current)) cueCardLeft();
  };

  return (
    <>
      <CardWarmup active={running} />
      <AnimatePresence initial={false} mode="wait" onExitComplete={gone}>
        {head && (
          <motion.div key={head.req.id} className="pd-slot" data-req={head.req.id} {...rise}>
            <Seat sessionId={sessionId}>
              {head.kind === 'permission' ? (
                <PermissionCard sessionId={sessionId} req={head.req} more={more} />
              ) : (
                <QuestionCard sessionId={sessionId} req={head.req} more={more} />
              )}
            </Seat>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

/** The card's holder: under a short conversation it rises to stand under the turn it answers, in its own chat's view (seat.ts). */
function Seat({ sessionId, children }: { sessionId: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (ref.current ? seatCard(ref.current, sessionId) : undefined), [sessionId]);
  return (
    <div ref={ref} className="pd-seat">
      {children}
    </div>
  );
}
