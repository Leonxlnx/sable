import { memo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Icon } from '@/icons';
import { IconButton } from '@/ui';
import { resumeAllWords } from './model';
import { forgetStopped, resume, resumeAll, useResumable, useResumableCount } from './stopped';
import '@/features/composer/until.css';

/** As the composer's other strips rise out from behind the pane's edge (UntilStrip.tsx). */
const rise = {
  initial: { opacity: 0, y: 10, scale: 0.985 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: 4, transition: { duration: 0.14, ease: [0.5, 0, 0.9, 0.4] as const } },
  transition: { type: 'spring' as const, stiffness: 460, damping: 36 },
};

/**
 * Above the composer of a chat that "Stop all chats" stopped, while it rests: one quiet line with
 * Resume (the person's own "Continue"), "Resume all 3" when other chats wait the same way, and a way
 * to put the line away. Gone the moment the chat works again.
 */
export const ResumeStrip = memo(function ResumeStrip({ sessionId }: { sessionId: string }) {
  const shown = useResumable(sessionId);
  const count = useResumableCount();
  const [busy, setBusy] = useState(false);
  const go = (run: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    void run().finally(() => setBusy(false));
  };

  return (
    <AnimatePresence initial={false}>
      {shown && (
        <motion.div key="stopped" className="us-slot" {...rise}>
          <section className="us" data-spot aria-live="polite">
            <span className="us-mark">
              <Icon name="pause" size={14} weight="fill" />
            </span>
            <span className="us-label truncate">Stopped</span>
            <span className="us-actions">
              {count > 1 && (
                <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => go(resumeAll)}>
                  {resumeAllWords(count)}
                </button>
              )}
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => go(() => resume(sessionId))}>
                Resume
              </button>
              <IconButton icon="x" size={13} label="Dismiss" className="icon-btn-sm" onClick={() => forgetStopped(sessionId)} />
            </span>
          </section>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
