import { memo, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AWAY_ROWS, awayFor, awayLine, awayWords, type AwayReport, type AwayRow } from '@shared/away';
import { labelWord } from '@shared/account-word';
import { dismissAway, startAway, useAway } from '@m/lib/away';
import { haptic } from '@m/lib/native';
import { nav } from '@m/lib/nav';
import { openFrom } from '@m/lib/open';
import { useStore } from '@m/lib/store';
import { Icon } from '@m/ui/icons';
import { ProviderMark } from '@m/ui/marks';
import { REVEAL } from '@m/ui/motion';
import { veilFirst } from '@m/ui/screen-veil';

// The ledger runs from the app's start (home is always mounted under the other screens).
startAway();

/**
 * "While you were away" on the phone's home: one card over the list when the person comes back after
 * half an hour or more with neither the phone nor the desktop in their hands, a line per chat that
 * did something meanwhile (the desktop's rule and words, `shared/away.ts`). Chats that wait first,
 * then those that failed; a row opens its chat and is gone, the card with its last row or Dismiss.
 */
export function AwaySlot() {
  const { report, rows } = useAway();
  // The card folds away by its height when it goes: the list under it never steps.
  return <AnimatePresence initial={false}>{report && rows.length > 0 && <AwayCard key="away" report={report} rows={rows} />}</AnimatePresence>;
}

const AwayCard = memo(function AwayCard({ report, rows }: { report: AwayReport; rows: AwayRow[] }) {
  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), [report.to]);
  const shown = all ? rows : rows.slice(0, AWAY_ROWS);
  const more = rows.length - shown.length;
  return (
    <motion.section className="away-wrap" aria-label="While you were away" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={REVEAL}>
      <div className="away">
        <header className="away-head">
          <h2 className="away-title">While you were away</h2>
          <span className="away-for num">{awayFor(report.to - report.from)}</span>
          <button type="button" className="icon-btn sm away-x" aria-label="Dismiss" onClick={() => (haptic('tap'), dismissAway())}>
            <Icon name="x" size={16} weight="bold" />
          </button>
        </header>
        <ul className="away-list">
          {shown.map((row) => (
            <Row key={row.chat} row={row} />
          ))}
        </ul>
        {more > 0 && (
          <button type="button" className="away-more" onClick={() => (haptic('tap'), setAll(true))}>
            Show all {rows.length}
          </button>
        )}
      </div>
    </motion.section>
  );
});

const Row = memo(function Row({ row }: { row: AwayRow }) {
  const provider = useStore((s) => s.sessions[row.chat]?.provider);
  const title = useStore((s) => s.sessions[row.chat]?.title ?? '');
  // The account it moved to, by its own label, never an email.
  const account = useStore((s) => (row.movedTo && provider ? labelWord(s.providers[provider]?.accounts?.find((a) => a.id === row.movedTo)?.label) : null));
  if (!provider) return null;
  const words = awayWords(row, account);
  return (
    <li>
      <button
        type="button"
        className="away-row"
        data-tone={row.tone}
        data-chat={row.chat}
        aria-label={`${title}. ${awayLine(row, account)}`}
        onClick={(e) => {
          haptic('tap');
          openFrom(row.chat, e.currentTarget, 14);
          veilFirst(() => nav.chat(row.chat));
        }}
      >
        <span className="away-mark">
          <ProviderMark provider={provider} size={15} />
        </span>
        <span className="away-main">
          <span className="away-name">{title}</span>
          <span className="away-words num">
            {words.lead && <span className="away-lead">{words.lead}</span>}
            {words.parts.map((p, i) => (
              <span key={p} className="away-part" data-first={(!words.lead && i === 0) || undefined}>
                {p}
              </span>
            ))}
          </span>
        </span>
      </button>
    </li>
  );
});
