import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { FileDiff, PermissionOption, PermissionRequest } from '@shared/protocol';
import { CodeBlock } from '@/components/CodeBlock';
import { DiffView } from '@/components/DiffView';
import { Markdown } from '@/components/Markdown';
import { Icon, TOOL_ICON } from '@/icons';
import { langFromPath, relPath } from '@/lib/format';
import { respondPermission } from '@/state/actions';
import { leaveCard } from './leave';
import { focusComposer } from '@/state/hooks';
import { useStore } from '@/state/store';
import { PathLabel } from '@/ui';
import { usePromptKeys } from './keys';
import { answerOrder, optionKeys } from '@/features/triage/deck';
import { selfIcon } from '@/features/self/icons';
import { selfAskShown } from '@shared/self-ask';
import { rowCut, ROW_MIN } from './row-cut';


/** One labelled value. Code (commands, patterns) is set in the code font; a path is a label in the UI font. */
function Field({ label, value, mono, path }: { label: string; value?: string; mono?: boolean; path?: boolean }) {
  if (!value) return null;
  return (
    <div className="pc-field">
      <span className="pc-field-label">{label}</span>
      {path ? <PathLabel path={value} className="pc-field-value" /> : <span className={mono ? 'pc-field-value mono' : 'pc-field-value'}>{value}</span>}
    </div>
  );
}

/**
 * A scroller whose lower edge fades into the well while more is below (as the composer field does),
 * so no line is cut hard at the bottom; the fade goes once the end is in view.
 */
/** Past this many characters an option's own words take the whole button (its hint goes to the tooltip). */
const HINT_ROOM = 64;

export function FadeScroll({ className, children, expand, onEnd }: { className: string; children: ReactNode; expand?: boolean; onEnd?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  // `expand`: while more is below, "Show all" on the fade lets the well take the card's own height.
  const [whole, setWhole] = useState(false);
  // The row of ink "Show all" stands in begins between two lines, never through one (row-cut.ts).
  const [row, setRow] = useState(ROW_MIN);
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const end = el.scrollHeight - el.clientHeight - el.scrollTop <= 2;
    setMore(!end);
    // Read at the well's top (as it opens): the lines are read where the row would cut. Scrolled, the row keeps its height.
    if (expand && !end && el.scrollTop < 1) setRow(rowCut(el));
    // Read to its end (or short enough to stand whole): the card may let its allow go.
    if (end) onEnd?.();
  }, [onEnd, expand]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    // The scroller's own height (the card is capped by the window) and its content's.
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const c of Array.from(el.children)) ro.observe(c);
    return () => ro.disconnect();
  }, [measure]);
  return (
    // tabIndex -1: when "Show all" goes, the focus it held moves to the plan it opened, never to the document.
    <div ref={ref} className={className} onScroll={measure} data-whole={whole || undefined} tabIndex={expand ? -1 : undefined}>
      {children}
      {/* With "Show all" the fade ends in a row of the well's own ink the button stands in: no line stands under it. */}
      <div className="pc-fade" data-on={more || undefined} data-row={(expand && more && !whole) || undefined} style={expand ? ({ '--pc-row': `${row}px` } as CSSProperties) : undefined} aria-hidden />
      {expand && more && !whole && (
        <button
          type="button"
          className="pc-expand"
          onClick={() => {
            setWhole(true);
            ref.current?.focus({ preventScroll: true });
            onEnd?.();
          }}
        >
          Show all
          <Icon name="caret-down" size={11} />
        </button>
      )}
    </div>
  );
}

const WARM_DIFF: FileDiff = {
  path: 'warm.ts',
  status: 'modified',
  additions: 2,
  deletions: 1,
  hunks: [{ oldStart: 1, oldLines: 3, newStart: 1, newLines: 4, lines: [" import { a } from './a';", '-export const b = a(1);', '+export const b = a(2);', '+export const c = b + 1;', ' '] }],
};

let warmed = false;

/**
 * The first card of a run used to take several times longer than later ones (code paths and style
 * rules met for the first time, the highlighter's grammar loading). Once per run, when a turn
 * starts, a card with a small diff is laid out unseen during idle time and dropped, so the first
 * real card costs what later ones do. No handlers, no keys, nothing painted.
 */
export function CardWarmup({ active }: { active: boolean }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!active || warmed) return;
    warmed = true;
    const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 200));
    const id = idle(() => setOn(true), { timeout: 2000 });
    return () => (window.cancelIdleCallback ?? window.clearTimeout)(id);
  }, [active]);
  useEffect(() => {
    if (!on) return;
    const t = window.setTimeout(() => setOn(false), 1500);
    return () => window.clearTimeout(t);
  }, [on]);
  if (!on) return null;
  return (
    <div className="pc-warm" aria-hidden>
      <section className="pc glass-card" data-kind="edit">
        <header className="pc-head">
          <div className="pc-titles">
            <h3 className="pc-title pc-title-marked">
              <Icon name={TOOL_ICON.edit.icon} size={16} className="pc-mark" />
              <span>Edit warm.ts</span>
            </h3>
          </div>
        </header>
        <div className="pc-body">
          <FadeScroll className="pc-scroll pc-diffs scroll">
            <DiffView diff={WARM_DIFF} />
          </FadeScroll>
        </div>
        <div className="pc-foot">
          <button type="button" tabIndex={-1} className="btn btn-primary">
            <span>Allow</span>
          </button>
        </div>
      </section>
    </div>
  );
}

/** What the request is about, in full: the command, the diff, the plan, the address, the tool's input. */
export function PermissionSubject({ req, input, onSeen }: { req: PermissionRequest; input: unknown; onSeen?: () => void }) {
  const d = req.detail;
  // Paths inside the session's folder read from there ("table.js"), as the step rows do.
  const cwd = useStore((s) => s.sessions[req.sessionId]?.cwd);
  const home = useStore((s) => s.home);
  const rel = (p?: string) => (p ? relPath(p, cwd, home) : p);
  // A request of Sable's own tools (starting chats, a message to one, a move): each part whole, the message as written.
  if (d.selfAsk?.lines.length) {
    // Sable's facts that every part shares are said once, at the top; each chat keeps only its own.
    const shown = selfAskShown(d.selfAsk);
    return (
      <FadeScroll className="pc-scroll pc-self scroll" expand onEnd={onSeen}>
        {shown.shared && <div className="pc-self-facts pc-self-shared">{shown.shared}</div>}
        {shown.lines.map((l, i) => (
          <div key={i} className="pc-self-item">
            <div className="pc-self-head">{l.head}</div>
            {l.facts && <div className="pc-self-facts">{l.facts}</div>}
            {l.text && <div className="pc-cmd pc-self-text well">{l.text}</div>}
          </div>
        ))}
      </FadeScroll>
    );
  }
  switch (req.kind) {
    case 'bash':
      return d.command ? (
        <pre className="pc-cmd well scroll">
          <span className="pc-cmd-prompt">$ </span>
          {d.command}
        </pre>
      ) : null;
    case 'edit':
    case 'write':
      if (req.diff?.length)
        return (
          <FadeScroll className="pc-scroll pc-diffs scroll">
            {req.diff.map((f) => (
              <DiffView key={f.path} diff={{ ...f, path: rel(f.path)! }} />
            ))}
          </FadeScroll>
        );
      if (d.content ?? d.newText) return <CodeBlock code={(d.content ?? d.newText)!} lang={langFromPath(d.path)} title={rel(d.path)} maxHeight={260} />;
      return <Field label="File" value={rel(d.path)} path />;
    case 'plan':
      return d.plan ? (
        <FadeScroll className="pc-plan scroll" expand>
          <Markdown text={d.plan} />
        </FadeScroll>
      ) : null;
    case 'fetch':
    case 'websearch': {
      const v = d.url ?? d.query;
      return v ? (
        <div className="pc-target well">
          <Icon name={d.url ? 'link' : 'search'} size={14} />
          <span className="pc-target-text">{v}</span>
        </div>
      ) : null;
    }
    case 'mcp': {
      const json = input && typeof input === 'object' && Object.keys(input).length ? JSON.stringify(input, null, 2) : null;
      return (
        <div className="pc-stack">
          {(d.server || d.tool) && (
            <div className="pc-mcp">
              <span>{d.server}</span>
              {d.server && d.tool && <span className="pc-mcp-sep">·</span>}
              <span>{d.tool}</span>
            </div>
          )}
          {json && <CodeBlock code={json} lang="json" maxHeight={220} />}
        </div>
      );
    }
    default:
      return (
        <div className="pc-fields">
          <Field label="Command" value={d.command} mono />
          <Field label="Path" value={d.path} path />
          <Field label="Pattern" value={d.pattern} mono />
          <Field label="Files" value={d.glob} mono />
          <Field label="Address" value={d.url} mono />
          <Field label="Query" value={d.query} />
          <Field label="Agent" value={d.subagent} />
          <Field label="Skill" value={d.skill} />
          <Field label="Task" value={d.prompt} />
        </div>
      );
  }
}

/** The description only repeats the title ("Write table.js" / "table.js") or the command shown below it. */
export function restates(req: PermissionRequest): boolean {
  const d = (req.description ?? '').trim().toLowerCase();
  return req.title.toLowerCase().includes(d) || d === (req.detail.command ?? '').trim().toLowerCase();
}

/** A tool waiting for approval: what it wants to do, and one key per answer. */
export function PermissionCard({ sessionId, req, more }: { sessionId: string; req: PermissionRequest; more: number }) {
  const [feedback, setFeedback] = useState(false);
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState(false);
  // A request of Sable's own tools is allowed only once it was read to its end or opened whole.
  const [seen, setSeen] = useState(!req.detail.selfAsk);
  const onSeen = useCallback(() => setSeen(true), []);
  const held = (o: PermissionOption) => !seen && o.tone !== 'deny';
  const input = useStore((s) => (req.itemId ? (s.data[sessionId]?.items[req.itemId] as { input?: unknown } | undefined)?.input : undefined));
  const deny = req.options.find((o) => o.tone === 'deny');
  // Enter takes the lit (allow) answer, the deck's own; without one, the first.
  const primary = optionKeys(req.options).allow ?? req.options[0];
  // The deck's order: no apart on the left, the plain allow last on the right.
  const { no, yes } = answerOrder(req.options);
  // A request of Sable's own tools wears the mark of what it asks (start chats, send, move, spare).
  const mark = req.detail.selfAsk ? selfIcon(req.detail.selfAsk.icon) : (TOOL_ICON[req.kind] ?? TOOL_ICON.other).icon;

  const respond = (o: PermissionOption, msg?: string) => {
    if (sent) return;
    setSent(true);
    leaveCard(req.id, () => setSent(false));
    void respondPermission(sessionId, req.id, o.id, msg);
    focusComposer();
  };

  const choose = (o: PermissionOption) => {
    if (held(o)) return;
    if (o.tone === 'deny' && req.allowFeedback) setFeedback(true);
    else respond(o);
  };

  usePromptKeys(!feedback && !sent, (e) => {
    if (/^[1-9]$/.test(e.key)) {
      const o = req.options[Number(e.key) - 1];
      if (o) {
        e.preventDefault();
        choose(o);
      }
    } else if (e.key === 'Enter' && !e.shiftKey && primary) {
      e.preventDefault();
      choose(primary);
    } else if (e.key === 'Escape' && deny) {
      e.preventDefault();
      choose(deny);
    }
  });


  const button = (o: PermissionOption) => (
    <button
      key={o.id}
      type="button"
      disabled={sent || held(o)}
      className={o === primary ? 'btn btn-primary' : o.tone === 'deny' ? 'btn btn-ghost' : 'btn'}
      data-tone={o.tone}
      // A deny's hint names the field Deny opens, which says it itself: no tooltip only a pointer could reach.
      title={held(o) ? 'Read the whole request first' : o.hint && o.tone !== 'deny' ? `${o.label}. ${o.hint}` : o.label}
      onClick={() => choose(o)}
    >
      <span>{o.label}</span>
      {/* A long option (a whole command) keeps its own words; its hint is in the tooltip. */}
      {/* A deny's hint ("Tell the agent what to do instead") is the field it opens: a tooltip, never words fused to the key. */}
      {o.hint && o.tone !== 'deny' && o.label.length <= HINT_ROOM && <span className="pc-hint">{o.hint}</span>}
    </button>
  );

  return (
    <section className="pc glass-card" data-spot data-kind={req.kind} aria-label={req.title} aria-live="polite">
      {/* One inset: the amber mark leads the title's line, and everything else (the description,
          the subject, the answers) starts where the mark does. */}
      <header className="pc-head">
        <div className="pc-titles">
          <h3 className="pc-title pc-title-marked">
            <Icon name={mark} size={16} className="pc-mark" />
            <span>{req.title}</span>
          </h3>
          {req.description && !restates(req) && !req.detail.selfAsk && <p className="pc-desc">{req.description}</p>}
        </div>
        {more > 0 && <span className="pc-more">{more} more waiting</span>}
      </header>

      <div className="pc-body">
        <PermissionSubject req={req} input={input} onSeen={onSeen} />
        {req.reason && (
          <p className="pc-reason">
            <Icon name="shield-warning" size={14} />
            {req.reason}
          </p>
        )}
      </div>

      {feedback && deny ? (
        <div className="pc-foot pc-feedback">
          <input
            className="field pc-feedback-field"
            autoFocus
            placeholder="Tell the agent what to do instead"
            aria-label="Tell the agent what to do instead"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                respond(deny, message.trim() || undefined);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setFeedback(false);
                focusComposer();
              }
            }}
          />
          <button type="button" className="btn btn-ghost" onClick={() => (setFeedback(false), focusComposer())}>
            Back
          </button>
          <button type="button" className="btn" onClick={() => respond(deny, message.trim() || undefined)}>
            {deny.label}
          </button>
        </div>
      ) : (
        <div className="pc-foot">
          {no.length > 0 && <div className="pc-foot-no">{no.map(button)}</div>}
          <div className="pc-foot-yes">{yes.map(button)}</div>
        </div>
      )}
    </section>
  );
}
