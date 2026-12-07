import { memo, useMemo, useState, type ReactNode } from 'react';
import type { ToolItem } from '@shared/protocol';
import { Collapse } from '@/components/Collapse';
import { Markdown } from '@/components/Markdown';
import { Sweep } from '@/components/Sweep';
import { Icon, TOOL_ICON } from '@/icons';
import { lastDevUrl } from '@/lib/dev-url';
import { formatDuration, plural } from '@/lib/format';
import { PathLabel } from '@/ui';
import { DevUrlChip } from '@/features/rail/DevUrlChip';
import { stepOf, useJumpOpen } from '@/features/review/jump';
import { AgentBlock } from './Agent';
import { SelfStep } from '@/features/self/SelfStep';
import { planTitle } from './plan-title';
import { useTimeline, useWholeAhead, useWholeOpen } from './ctx';
import { ToolDetails } from './ToolDetails';
import { errorText, hasDetails, rowText } from './step-row';
import { widgetFailed, widgetRedrawn } from '@shared/widget';
import { useStore } from '@/state/store';
import { isActive, partialJsonString, shortDuration, useTick } from './util';

/** Live seconds for a running call. Hidden for the first two seconds: most calls are done by then. */
export function Elapsed({ since }: { since: number }) {
  const now = useTick();
  const ms = now - since;
  if (ms < 2000) return null;
  return <span className="num">{shortDuration(ms)}</span>;
}

/** A finished call's own running time: time it spent waiting for the user (approvals) does not count. */
export const ownMs = (item: ToolItem): number => (item.endedAt ? Math.max(0, item.endedAt - item.ts - (item.waitedMs ?? 0)) : 0);

function duration(item: ToolItem, min = 1000): string | null {
  if (!item.endedAt) return null;
  const ms = ownMs(item);
  return ms >= min ? formatDuration(ms) : null;
}

/** The result at the right edge of a row, in tabular figures. Only the two marks carry colour. */
function ToolMeta({ item }: { item: ToolItem }) {
  const s = item.status;
  // Said once, in amber, by the turn's live line; the row only names what it waits for.
  if (s === 'awaiting') return <span>{item.kind === 'question' ? 'Waiting for your answer' : 'Needs your approval'}</span>;
  if (s === 'pending' || s === 'running') return <Elapsed since={item.ts} />;
  if (s === 'denied') return <span>Denied</span>;
  if (s === 'cancelled') return item.result?.interrupted ? <span>Interrupted</span> : <span>Cancelled</span>;
  const r = item.result;
  const parts: ReactNode[] = [];
  switch (item.kind) {
    case 'edit':
    case 'write': {
      const add = r?.diff?.reduce((n, d) => n + d.additions, 0) ?? 0;
      const del = r?.diff?.reduce((n, d) => n + d.deletions, 0) ?? 0;
      if (add) parts.push(<span className="t-add">+{add}</span>);
      if (del) parts.push(<span className="t-del">−{del}</span>);
      break;
    }
    case 'read':
      if (r?.file?.numLines) parts.push(plural(r.file.numLines, 'line'));
      break;
    case 'search':
      if (r?.count != null) parts.push(r.count ? plural(r.count, 'match', 'matches') : 'No matches');
      break;
    case 'glob':
      if (r?.count != null) parts.push(r.count ? plural(r.count, 'file') : 'No files');
      break;
    case 'websearch':
      if (r?.links) parts.push(plural(r.links.length, 'result'));
      break;
    case 'todo': {
      const todos = item.detail.todos;
      if (todos?.length) parts.push(`${todos.filter((t) => t.status === 'completed').length} of ${todos.length}`);
      break;
    }
    // A command's failure stands right after the command (ToolRow), not at the row's far end.
  }
  // A widget that showed nothing says so in its own words, quietly: no red mark.
  if (s === 'error' && item.kind !== 'bash' && item.kind !== 'widget') parts.unshift(<span className="tool-fail">Failed</span>);
  const d = duration(item, item.kind === 'bash' ? 100 : 1000);
  if (d && item.kind !== 'todo' && item.kind !== 'question') parts.push(d);
  if (!parts.length) return null;
  return (
    <>
      {parts.map((p, i) => (
        <span key={i} className="num">
          {p}
        </span>
      ))}
    </>
  );
}

/** Rows start folded; an answered question shows its answers, since that is the whole point of it. */
function autoOpen(item: ToolItem): boolean {
  return item.kind === 'question' && item.status === 'done';
}

/** The last lines a running command printed, in a window of fixed height: the trail never jumps. */
function Peek({ text }: { text: string }) {
  const end = text.replace(/\s+$/, '');
  const lines = end.slice(Math.max(0, end.length - 600)).split('\n').slice(-3);
  return (
    <div className="peek" aria-hidden>
      <pre>{lines.join('\n')}</pre>
    </div>
  );
}

/** A running command shows its last lines once it has run this long (ms), as its seconds do. */
const PEEK_AFTER_MS = 2000;

/**
 * The dev server a command step announced (lib/dev-url.ts): in what it printed so far, or in its
 * result. Read again only when that text changes, and only text naming a loopback address is scanned.
 */
function useDevServer(item: ToolItem) {
  const bash = item.kind === 'bash';
  const output = bash ? item.output : undefined;
  const result = bash ? item.result?.text : undefined;
  const command = bash ? item.detail.command : undefined;
  return useMemo(() => (bash ? (lastDevUrl(output, command) ?? lastDevUrl(result, command)) : null), [bash, output, result, command]);
}

function ToolRow({ item }: { item: ToolItem }) {
  const { cwd, home, sessionId } = useTimeline();
  // A widget call that showed nothing, drawn again by a later call of the same title in its turn: its step
  // says so (one scan of the turn after it, and only for such a rare row; every other row reads false). Read
  // again only when the chat's items change (`rev`), never on every store commit.
  const failedWidget = item.kind === 'widget' && widgetFailed(item);
  const rev = useStore((s) => (failedWidget ? s.data[sessionId]?.rev : undefined));
  const redrawn = useMemo(() => {
    if (!failedWidget) return false;
    const d = useStore.getState().data[sessionId];
    const list = d && (item.parentId ? d.children[item.parentId] : d.roots);
    return !!list && widgetRedrawn(list, d.items, item.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failedWidget, rev, sessionId, item.id, item.parentId]);
  const [choice, setChoice] = useState<boolean | null>(null);
  const expandable = hasDetails(item);
  const open = expandable && (choice ?? autoOpen(item));
  // A cut step (an old turn's) opens its details once it is whole: never on the cut row first (ctx.ts).
  const drawn = useWholeOpen(item, open);
  const ahead = useWholeAhead(item);
  // The review bar's list jumps to a comment on this edit: the step opens to show it.
  useJumpOpen((r) => stepOf(r.scope) === item.id, () => setChoice(true), item.kind === 'edit' || item.kind === 'write');
  const active = isActive(item);
  const icon = TOOL_ICON[item.kind] ?? TOOL_ICON.other;
  const t = rowText(item, cwd, home, redrawn);
  const error = errorText(item);
  // Only a command that runs a while opens its window (with the seconds, after 2 s): a quick one
  // never flashes it open and shut under the reader.
  const now = useTick(item.kind === 'bash' && active);
  const peek = item.kind === 'bash' && active && !open && !!item.output?.trim() && now - item.ts >= PEEK_AFTER_MS;
  const server = useDevServer(item);
  const exit = item.kind === 'bash' && item.status !== 'pending' && item.status !== 'running' && item.status !== 'awaiting' && item.status !== 'denied' && item.status !== 'cancelled' ? item.result?.exitCode : 0;

  return (
    // A widget call that showed nothing is a quiet step (shared/widget.ts): never the red mark of a failure.
    <div className="tool" data-status={failedWidget ? 'done' : item.status} data-open={open || undefined} data-server={server ? '' : undefined}>
      <button type="button" className="row-btn tool-row" aria-expanded={expandable ? open : undefined} data-static={!expandable || undefined} tabIndex={expandable ? undefined : -1} onPointerDown={expandable && !open ? ahead : undefined} onClick={() => expandable && setChoice(!open)}>
        <span className="tool-icon">
          <Icon name={icon.icon} size={14} />
        </span>
        <span className={active ? 'tool-title shimmer' : 'tool-title'}>{t.verb}{active && <Sweep text={t.verb} />}</span>
        {t.path && <PathLabel path={t.path} className="tool-target truncate" />}
        {t.sub && <span className="tool-sub truncate">{t.sub}</span>}
        {/* A failed command says so right after its words: at the row's far end, 650 px away, the one
            fact that matters read as a figure in the time column. */}
        {exit ? <span className="tool-fail tool-exit num">exit {exit}</span> : null}
        <span className="tool-meta">
          <ToolMeta item={item} />
        </span>
        {expandable && <Icon name="caret-right" size={10} className="row-caret" />}
      </button>
      {/* A command that started a dev server: its address and "Open" answer on hover or focus, over the row's end. */}
      {server && <DevUrlChip url={server.url} label={server.label} cwd={cwd} from={item.detail.command?.split('\n')[0]} className="tool-server" />}
      {error && !open && <pre className="tool-error">{error}</pre>}
      {item.kind === 'bash' && (
        <Collapse open={peek}>
          <Peek text={item.output ?? ''} />
        </Collapse>
      )}
      {expandable && (
        <Collapse open={drawn}>
          <div className="tool-details" inert={item.more} aria-busy={item.more}>
            <ToolDetails item={item} />
          </div>
        </Collapse>
      )}
    </div>
  );
}

function SelfChange({ item }: { item: ToolItem & { self: NonNullable<ToolItem['self']> } }) {
  const { sessionId } = useTimeline();
  return <SelfStep item={item} sessionId={sessionId} />;
}

// ─────────────────────────────────── plan ───────────────────────────────────

function PlanCard({ item }: { item: ToolItem }) {
  // While its approval waits in the dock (the prompt card shows the whole plan there), the
  // conversation's copy is its title line: the plan stood twice on screen. Answered, it opens again.
  const [choice, setChoice] = useState<boolean | null>(null);
  const open = choice ?? item.status !== 'awaiting';
  const typing = !item.detail.plan && item.input === undefined;
  const plan = item.detail.plan ?? partialJsonString(item.inputText, 'plan') ?? '';
  // Folded, the row says what the plan is about, also while its approval waits in the dock: a bare
  // "Plan ›" said nothing, and the conversation reads on its own when the card is answered or scrolled past.
  const waiting = item.status === 'awaiting';
  const about = useMemo(() => (open ? '' : planTitle(plan)), [open, plan]);
  const state =
    // Waiting is said once, by the line under it and the card in the dock: no label here.
    item.status === 'awaiting'
      ? null
      : item.status === 'done'
        ? 'Approved'
        : item.status === 'denied'
          ? 'Kept planning'
          : item.status === 'cancelled'
            ? 'Cancelled'
            : item.status === 'error'
              ? 'Failed'
              : null;

  return (
    <div className="plan" data-status={item.status} data-quiet={(waiting && !open) || undefined} data-spot>
      <button type="button" className="plan-head" aria-expanded={open} onClick={() => setChoice(!open)}>
        <span className="agent-icon">
          <Icon name="compass" size={15} />
        </span>
        <span className={typing ? 'plan-title shimmer' : 'plan-title'}>{typing ? 'Writing the plan' : 'Plan'}{typing && <Sweep text="Writing the plan" />}</span>
        {/* Folded, the row says what the plan is about: a bare "Plan" was an empty bar. */}
        {!open && !typing && about && <span className="plan-about truncate">{about}</span>}
        <span className="tool-meta">{state && <span className={item.status === 'error' ? 'tool-fail' : undefined}>{state}</span>}</span>
        <Icon name="caret-right" size={11} className="row-caret" />
      </button>
      <Collapse open={open && !!plan}>
        <div className="plan-body">
          <Markdown text={plan} streaming={typing} />
        </div>
      </Collapse>
    </div>
  );
}

/** Any tool call. Plans are cards; everything else, sub-agents included, is one compact row. */
export const ToolView = memo(function ToolView({ item }: { item: ToolItem }) {
  if (item.kind === 'agent') return <AgentBlock item={item} />;
  // A change the agent made to Sable with its own tools: what changed, with Undo where it can be undone.
  if (item.self) return <SelfChange item={item as ToolItem & { self: NonNullable<ToolItem['self']> }} />;
  if (item.kind === 'plan') return <PlanCard item={item} />;
  return <ToolRow item={item} />;
});
