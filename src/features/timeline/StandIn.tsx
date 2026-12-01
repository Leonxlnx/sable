import { memo, useCallback, useEffect, useMemo } from 'react';
import type { UserItem } from '@shared/protocol';
import { Tiles } from '@/art/Logo';
import { useStore, type Store } from '@/state/store';
import { dropStandIn, LINE_HANDOVER_MS, markStandInLine, standInLineTitle, standInRows, standInSettled, useStandIns, type StandIn } from './stand-in';
import { UserMessage } from './User';
import { Sweep } from '@/components/Sweep';

/**
 * The messages sent in this chat whose rows the bridge has not added yet, at the conversation's
 * end in the timeline's own layout (stand-in.ts): the sent card lands here and anything added
 * meanwhile lays out above. A stand-in whose row is there is not drawn in that same commit, and the
 * row takes its place without an entrance (items.tsx, `takesStandIn`).
 *
 * Under the card stands the running turn's live line from the press ("Starting", then "Thinking"),
 * in a running turn's own layout (`.tg` > the run's fold > `.tl-work[data-live]`), so the
 * conversation shows that the agent started before the bridge has answered anything. The line stays
 * until the real turn's line is there (the chat is busy), even for the frames between the real row
 * and the turn's start, and then goes in the commit that draws the real one, which takes over with no
 * entrance of its own (TurnView `WorkHead`, `standInLineRecent`). A refused send takes it with the card.
 */
export const StandInCards = memo(function StandInCards({ sessionId }: { sessionId: string }) {
  const all = useStandIns();
  const mine = useMemo(() => all.filter((s) => s.session === sessionId), [all, sessionId]);
  const found = useStore(
    useCallback(
      (s: Store) => {
        if (!mine.length) return '';
        const d = s.data[sessionId];
        return d ? [...standInRows(mine, sessionId, d.roots, d.items, d.queue).keys()].join('\n') : '';
      },
      [mine, sessionId],
    ),
  );
  const status = useStore((s) => s.sessions[sessionId]?.status);
  const busy = status === 'running' || status === 'starting' || status === 'awaiting';
  // Every row that took over has its outcome already (queued, or something stands after it): no line is coming.
  const settled = useStore(
    useCallback(
      (s: Store) => {
        const d = s.data[sessionId];
        if (!found || !d) return false;
        const rows = standInRows(mine, sessionId, d.roots, d.items, d.queue);
        return rows.size > 0 && [...rows.values()].every((row) => standInSettled(row, d.roots, d.queue));
      },
      [found, mine, sessionId],
    ),
  );
  // Rows that took over: their stand-ins are done once the real turn's line is there too (after the
  // commit that drew both). A row whose turn never shows as busy lets its line go after a moment.
  useEffect(() => {
    if (!found) return;
    const ids = new Set(found.split('\n'));
    const done = mine.filter((s) => ids.has(s.id));
    if (!done.length) return;
    if (busy || settled) {
      for (const s of done) dropStandIn(s);
      return;
    }
    const t = window.setTimeout(() => done.forEach(dropStandIn), LINE_HANDOVER_MS);
    return () => window.clearTimeout(t);
  }, [found, mine, busy, settled]);
  const taken = found ? new Set(found.split('\n')) : null;
  if (!mine.length) return null;
  // The line stands under the newest stand-in only, and only until the real turn's line is drawn.
  const last = mine[mine.length - 1];
  const lineShown = !(taken?.has(last.id) && (busy || settled));
  return (
    <>
      {mine.map((s) =>
        s === last ? (
          <StandInTurn key={s.id} s={s} card={!taken?.has(s.id)} line={lineShown} title={standInLineTitle(status)} sessionId={sessionId} />
        ) : taken?.has(s.id) ? null : (
          <StandInRow key={s.id} s={s} />
        ),
      )}
    </>
  );
});

const StandInRow = memo(function StandInRow({ s }: { s: StandIn }) {
  // The person's own words, just sent: `authored`, so the card shows every one of them as the row that
  // takes its place will (`userItemText`: a message that quotes a note of Sable's is not cut).
  const item = useMemo(() => ({ id: s.id, type: 'user', text: s.text, ts: s.wall, authored: true }) as UserItem, [s.id, s.text, s.wall]);
  return (
    <div className="tl-item" data-t="user" data-standin>
      <UserMessage item={item} landingId={s.submitId} />
    </div>
  );
});

/** The newest stand-in as a running turn: its card (until the real row is there) and the live line under it. */
const StandInTurn = memo(function StandInTurn({ s, card, line, title, sessionId }: { s: StandIn; card: boolean; line: boolean; title: string; sessionId: string }) {
  if (line) markStandInLine(sessionId);
  // As it goes, the moment is noted once more: the real line that replaces it starts from here.
  useEffect(() => (line ? () => markStandInLine(sessionId) : undefined), [line, sessionId]);
  if (!card && !line) return null;
  return (
    <section className="tg" data-state="running" data-standin>
      {card && <StandInRow s={s} />}
      {line && <StandInLine title={title} />}
    </section>
  );
});

/** The running turn's live line as TurnView draws it (`LiveLine`), with its entrance: tiles and the title. */
const StandInLine = memo(function StandInLine({ title }: { title: string }) {
  const tiles = useMemo(() => <Tiles size={12} />, []);
  return (
    <div className="collapse tl-fold fold-run" data-open="" data-settled="">
      <div className="collapse-inner">
        <div className="seg-work">
          <div className="tl-item tl-work" data-live data-enter data-standin-line>
            <div className="work-head" data-live role="status" aria-live="off">
              <button type="button" className="work-line work-live" data-static tabIndex={-1}>
                <span className="work-ind">{tiles}</span>
                <span className="work-label work-live-title shimmer truncate">{title}<Sweep text={title} /></span>
              </button>
              <span className="work-band" aria-hidden />
              <span className="work-fade" aria-hidden />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
