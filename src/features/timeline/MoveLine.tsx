import { memo, useState } from 'react';
import { DEFAULT_ACCOUNT, type NoticeItem } from '@shared/protocol';
import { Tiles } from '@/art/Logo';
import { Icon } from '@/icons';
import { duration } from '@/features/usage/format';
import { continueRefused } from '@/state/actions';
import { useStore } from '@/state/store';
import { useTimeline } from './ctx';
import './agent-switch.css';

/** "8s", "1m 20s" past a minute: how long a move took. */
export function tookText(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return s % 60 && s < 600 ? `${Math.floor(s / 60)}m ${s % 60}s` : duration(ms);
}

/** The line's words as stored, without the context clause the mark says in the second tone: the head, then what else it names (commands lost). */
export function moveParts(text: string): { head: string; extra: string[] } {
  const [head, ...rest] = text.split(' · ');
  return { head, extra: rest.filter((p) => !/^context\b/.test(p)) };
}

/** Detail paragraphs the mark already says (how the context went) are not said twice. */
const SAID = /reads all .* tokens again|^With a summary of the conversation so far$/;

/**
 * Where the chat moved to another account (`NoticeItem.move`): one calm line, "Moved to X", with
 * what happened to the context and how long the move took in the second tone. While the move runs
 * it is the line with the living mark ("Moving to X", "Compacting on Y"). A move that went on from a
 * summary offers "Bring the whole conversation" once, while the chat has not gone on from it.
 */
export const MoveLine = memo(function MoveLine({ item }: { item: NoticeItem }) {
  const mark = item.move!;
  const { sessionId } = useTimeline();
  const offer = useStore((s) => !!mark.whole && s.sessions[sessionId]?.moveNote?.summary === item.id);
  const busy = useStore((s) => {
    const m = s.sessions[sessionId];
    return m?.status === 'running' || m?.status === 'starting' || m?.status === 'awaiting' || !!m?.moving;
  });
  const accountId = useStore((s) => s.sessions[sessionId]?.accountId ?? DEFAULT_ACCOUNT);
  const [going, setGoing] = useState(false);

  if (mark.live)
    return (
      <div className="notice as-line mv-line" data-variant="move" data-live="" role="status">
        <div className="notice-line">
          <span className="notice-rule" />
          <span className="notice-label">
            <Tiles size={12} />
            <span className="truncate">{item.text}</span>
          </span>
          <span className="notice-rule" />
        </div>
      </div>
    );

  const { head, extra } = moveParts(item.text);
  const quiet = [mark.context, ...extra, mark.tookMs ? tookText(mark.tookMs) : undefined].filter(Boolean);
  const detail = item.detail
    ?.split('\n\n')
    .filter((p) => !SAID.test(p))
    .join('\n\n');
  const off = busy || going;
  const bring = () => {
    if (off) return;
    setGoing(true);
    void continueRefused(sessionId, accountId, undefined, { context: 'whole', retry: false }).finally(() => setGoing(false));
  };
  return (
    <div className="notice as-line mv-line" data-variant="move">
      <div className="notice-line">
        <span className="notice-rule" />
        <span className="notice-label">
          <Icon name="user" size={13} />
          <span className="mv-words truncate">
            <span className="mv-head">{head}</span>
            {quiet.length > 0 && <span className="mv-quiet"> · {quiet.join(' · ')}</span>}
          </span>
        </span>
        {offer && (
          <button type="button" className="as-back" aria-disabled={off || undefined} onClick={bring}>
            Bring the whole conversation
          </button>
        )}
        <span className="notice-rule" />
      </div>
      {detail && <div className="notice-detail">{detail}</div>}
    </div>
  );
});
