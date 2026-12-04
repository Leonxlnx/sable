import { memo, useEffect, useState } from 'react';
import { AWAY_ROWS, awayFor, awayLine, awayWords, type AwayRow } from '@shared/away';
import { labelWord } from '@shared/account-word';
import { ProviderMark } from '@/art/Logo';
import { cueOpen } from '@/app/open-cue';
import { openSession, prefetchSession } from '@/state/actions';
import { useStore } from '@/state/store';
import { IconButton } from '@/ui';
import { dismissAway, startAway, useAwayRows } from './away-store';
import './away.css';

// The ledger runs from the window's start, whichever view it starts on (Home is part of the shell).
startAway();

/**
 * "While you were away": one calm card under home's composer when the person comes back after half
 * an hour or more, a line per chat that did something meanwhile. Chats that wait on them first
 * (amber), then those that failed (red), then the rest; a row opens its chat and is gone from the
 * card, which goes with its last row or when dismissed. It hangs under the composer without taking
 * part in home's centring, so nothing on home moves when it comes or goes.
 */
export const AwayCard = memo(function AwayCard() {
  const { report, rows } = useAwayRows();
  const [all, setAll] = useState(false);
  // A new report starts folded.
  useEffect(() => setAll(false), [report?.to]);
  if (!report || !rows.length) return null;
  const shown = all ? rows : rows.slice(0, AWAY_ROWS);
  const more = rows.length - shown.length;
  return (
    <div className="away-slot">
      <section className="away" data-spot aria-label="While you were away">
        <header className="away-head">
          <h2 className="away-title">While you were away</h2>
          <span className="away-for num">{awayFor(report.to - report.from)}</span>
          <IconButton icon="x" size={13} label="Dismiss" className="icon-btn-sm away-x" onClick={dismissAway} />
        </header>
        <ul className="away-list scroll" data-all={all || undefined}>
          {shown.map((row) => (
            <Row key={row.chat} row={row} />
          ))}
        </ul>
        {more > 0 && (
          <button type="button" className="away-more" onClick={() => setAll(true)}>
            Show all {rows.length}
          </button>
        )}
      </section>
    </div>
  );
});

const Row = memo(function Row({ row }: { row: AwayRow }) {
  const provider = useStore((s) => s.sessions[row.chat]?.provider);
  const title = useStore((s) => s.sessions[row.chat]?.title ?? '');
  // The account it moved to, by its own label and never an email (shared/account-word.ts).
  const account = useStore((s) => (row.movedTo && provider ? labelWord(s.providers[provider]?.accounts?.find((a) => a.id === row.movedTo)?.label) : null));
  if (!provider) return null;
  const words = awayWords(row, account);
  return (
    <li>
      <button
        type="button"
        className="away-row"
        data-tone={row.tone}
        aria-label={`${title}, ${awayLine(row, account)}`}
        onPointerEnter={() => prefetchSession(row.chat)}
        onClick={() => {
          cueOpen(row.chat);
          openSession(row.chat);
        }}
      >
        <ProviderMark provider={provider} size={12} className="away-mark" />
        <span className="away-name truncate">{title}</span>
        <span className="away-words truncate num">
          {words.lead && <span className="away-lead">{words.lead}</span>}
          {words.parts.map((p, i) => (
            <span key={p} className="away-part" data-first={(!words.lead && i === 0) || undefined}>
              {p}
            </span>
          ))}
        </span>
      </button>
    </li>
  );
});
