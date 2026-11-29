import type { RateLimit } from '../../shared/protocol';
import { isAllModelsWeekly, isSessionWindow, windowModel } from '../../shared/limit-windows';
import { WIDGET_SERVER } from './widget-tool';

/**
 * `usage_limits`: the agent reads how full the plan windows of its chat's account are (and the
 * agent's other accounts), with the pace that would use a window up exactly at its reset. Without it
 * an agent asked to "use the 5-hour window evenly" has nothing to go by. Read-only: Sable answers
 * from the reading it already holds, starts no process, reads no sign-in, and the tool changes
 * nothing (it cannot move the chat or spend anything). Claude Code gets it from the in-process MCP
 * server (`claude-widget.ts`), Codex as a client-defined dynamic tool (`codex.ts`); OpenCode gets
 * none of Sable's tools.
 */

export const LIMITS_TOOL = 'usage_limits';
/** The tool's full name inside Claude Code. */
export const LIMITS_TOOL_ID = `mcp__${WIDGET_SERVER}__${LIMITS_TOOL}`;

/** A tool name from either agent that is this tool: its exact names only (another server's tool may end the same). */
export function isLimitsTool(name: string | undefined): boolean {
  return name === LIMITS_TOOL || name === LIMITS_TOOL_ID;
}

/** The agent's only guidance: what it is for, when to use it, what it gets back. */
export const LIMITS_DESCRIPTION = `Read how much of the person's plan limits is used: for the account this chat runs on, every window (the 5-hour window, the week, a model's own week) with the share used, when it resets, and the pace that would use it up exactly at its reset; then the same in short for the agent's other accounts.

Use it when the person asks about usage or limits, or asks you to pace the work ("use the 5-hour window evenly", "about 20% an hour", "do not run out before the reset"): read it before you plan a long or parallel job and again between its stages, then do more or less at once (more or fewer sub-agents, a lighter model for bulk work) to stay near the pace it names. Not on every turn.

It only reads what Sable already knows and costs nothing; the figures can be a few minutes old (it says how old). You cannot switch account or model with it: Sable moves a chat to another account by itself when a window is full, and the person switches by hand.`;

/** JSON Schema of the input (Codex dynamic tool; the Claude server takes no arguments either). */
export const LIMITS_INPUT_SCHEMA = { type: 'object', properties: {}, additionalProperties: false } as const;

/** One account as the tool tells it. */
export interface LimitsToolAccount {
  /** The account's own name in Sable ("Work"), or the plan when the agent has one account. */
  name: string;
  plan?: string;
  /** The chat runs on it. */
  inUse?: boolean;
  signedIn: boolean;
  /** When its limits were read (ms); absent when never. */
  readAt?: number;
  limits: RateLimit[];
}

const HOUR = 3_600_000;

/** "2h 14m", "38m", "3d 4h". */
function span(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

/** "Fri 07:00", local time. */
function at(ts: number): string {
  const d = new Date(ts);
  return `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

/** A window's length in ms: what the agent said, else what its id implies. */
export function windowMs(l: RateLimit): number | undefined {
  if (l.windowMins) return l.windowMins * 60_000;
  if (isSessionWindow(l)) return 5 * HOUR;
  if (isAllModelsWeekly(l) || /^model_|^seven_day_/.test(l.id)) return 7 * 24 * HOUR;
  return undefined;
}

/** "5-hour window", "Week", "Fable week": the window in plain words. */
function windowName(l: RateLimit): string {
  if (isSessionWindow(l)) return '5-hour window';
  if (isAllModelsWeekly(l)) return 'Week (all models)';
  const model = windowModel(l);
  if (model) return l.label?.trim() || `${model} window`;
  return l.label?.trim() || l.id;
}

/**
 * One window as a line. A window whose reset has passed is empty until it is used again. With a
 * reset ahead and a known length: where an even pace would stand now, and the points an hour that
 * would end it exactly full at its reset.
 */
export function windowLine(l: RateLimit, now: number, detail: boolean): string {
  const name = windowName(l);
  if (l.resetsAt !== undefined && l.resetsAt <= now) return `${name}: 0% used (it has reset since the last reading)`;
  const used = Math.max(0, Math.min(100, Math.round(l.percent)));
  if (l.resetsAt === undefined) return `${name}: ${used}% used${used === 0 ? ' (not started: it begins with the next use)' : ''}`;
  const left = l.resetsAt - now;
  const head = `${name}: ${used}% used, resets in ${span(left)} (${at(l.resetsAt)})`;
  const length = windowMs(l);
  if (!detail || !length || left > length) return head;
  const even = Math.round(((length - left) / length) * 100);
  const diff = used - even;
  const stand = Math.abs(diff) < 3 ? 'on an even pace' : diff > 0 ? `${diff} points ahead of an even pace (${even}% by now)` : `${-diff} points behind an even pace (${even}% by now)`;
  if (used >= 100) return `${head}. Full: nothing more until the reset`;
  const hours = left / HOUR;
  const rate = (100 - used) / Math.max(hours, 1 / 60);
  const perHour = hours < 1 ? `the remaining ${100 - used} points fit before the reset` : `about ${rate >= 10 ? Math.round(rate) : Math.round(rate * 10) / 10} points an hour from here ends it exactly full at the reset`;
  return `${head}. ${stand.charAt(0).toUpperCase()}${stand.slice(1)}; ${perHour}`;
}

const age = (readAt: number | undefined, now: number) => (readAt === undefined ? 'never read' : now - readAt < 90_000 ? 'read just now' : `read ${span(now - readAt)} ago`);

/** The tool's answer: the account in use in full, the others in short. */
export function limitsText(agent: string, accounts: LimitsToolAccount[], now: number): string {
  const own = accounts.find((a) => a.inUse);
  const others = accounts.filter((a) => a !== own);
  const lines: string[] = [`Now: ${new Date(now).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, ${new Date(now).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} local time. A percent is the share of a window already used.`];
  const title = (a: LimitsToolAccount) => `"${a.name}"${a.plan && a.plan !== a.name ? ` (${a.plan})` : ''}`;
  if (own) {
    lines.push('', `This chat runs on ${title(own)}, ${agent}; ${age(own.readAt, now)}.`);
    if (!own.limits.length) lines.push('- No plan windows are known for it (an API key or a provider without plan limits, or not read yet).');
    for (const l of own.limits) lines.push(`- ${windowLine(l, now, true)}.`);
  }
  if (others.length) {
    lines.push('', `Other ${agent} accounts (Sable moves a chat to one by itself when this one is full, if the person allows it):`);
    for (const a of others) {
      if (!a.signedIn) { lines.push(`- ${title(a)}: not signed in.`); continue; }
      const rows = a.limits.map((l) => windowLine(l, now, false));
      lines.push(`- ${title(a)}: ${rows.length ? rows.join('; ') : 'no plan windows known'} (${age(a.readAt, now)}).`);
    }
  }
  return lines.join('\n');
}

/** The timeline line for a call. */
export function describeLimitsCall(): { kind: 'other'; title: string; detail: Record<string, never> } {
  return { kind: 'other', title: 'Read the plan limits', detail: {} };
}

/** Codex's `item/tool/call` answer for the tool. */
export function limitsDynamicAnswer(r: { ok: boolean; text: string }): { contentItems: { type: 'inputText'; text: string }[]; success: boolean } {
  return { contentItems: [{ type: 'inputText', text: r.text }], success: r.ok };
}
