/**
 * Messages an agent's own harness writes in the person's place. Claude Code puts some of its own
 * doings into the conversation as user messages: a background task or a sub-agent that finished
 * (`<task-notification>`), a slash command (`<command-name>/model</command-name>…`) and what it
 * printed (`<local-command-stdout>`), a `!` shell command and its output, a message from another
 * session or a teammate, the summary that continues a compacted conversation, and wrappers the
 * person never needs to read (`<system-reminder>`, `<local-command-caveat>`, interrupt markers).
 *
 * One parser for all of them, so the bridge, the desktop and the phone read them alike (the phone
 * imports this file through its `@shared` alias). It knows the shapes, tolerates odd whitespace,
 * attributes, a missing closing tag (a message cut short) and text around the blocks; anything it
 * does not recognise is a person's message and stays one (`parseSynthetic` gives null).
 * Pure: no imports, no node or DOM.
 */

import { STEER_FIRST_BLOCK } from './protocol';

export type TaskKind = 'command' | 'agent' | 'monitor' | 'task';
/** How a task ended, read from its status, its exit code and its summary. */
export type TaskOutcome = 'done' | 'failed' | 'stopped' | 'running' | 'unknown';

/** A background task's notification: a shell command, a sub-agent, a monitor. */
export interface TaskNote {
  id?: string;
  toolUseId?: string;
  kind: TaskKind;
  /** The status as written (`completed`, `failed`, `killed`, ...), lower case; '' when absent. */
  status: string;
  outcome: TaskOutcome;
  /** The harness's own line: `Background command "Build the installer" completed (exit code 0)`. */
  summary: string;
  /** The task's name: the quoted part of the summary (`Build the installer`), else ''. */
  name: string;
  exitCode?: number;
  /** What a sub-agent reported (markdown). */
  result?: string;
  outputFile?: string;
  usage?: { tokens?: number; toolUses?: number; durationMs?: number };
}

export type SyntheticPart =
  | { kind: 'task'; task: TaskNote }
  /** A slash command: `name` with its slash (`/model`), `args` as typed (`opus`). */
  | { kind: 'command'; name: string; args: string }
  /** A `!` shell command typed in the agent's own terminal. */
  | { kind: 'bash'; command: string }
  /** What a local command or a `!` command printed. */
  | { kind: 'output'; text: string; error: boolean; source: 'command' | 'bash'; exitCode?: number }
  /** A message from elsewhere: another session, a teammate, a channel. */
  | { kind: 'message'; from: string; text: string }
  /** The summary a compacted conversation continues from. */
  | { kind: 'summary'; text: string }
  /** Nothing the person needs to read (reminders, caveats, interrupt markers, hook output). */
  | { kind: 'hidden'; tag: string; text: string };

/**
 * What the message is in the conversation:
 * - `notification`: something happened outside the turn (a task finished, a message came in); the
 *   agent takes it up, so it opens a turn (or a segment of the running one);
 * - `command`: a slash or `!` command the person ran; it opens a turn like a message does;
 * - `output`: what a command printed; part of the command's turn;
 * - `summary`: a compacted conversation's summary; part of the turn it came in;
 * - `hidden`: nothing to show.
 */
export type SyntheticRole = 'notification' | 'command' | 'output' | 'summary' | 'hidden';

export interface Synthetic {
  role: SyntheticRole;
  parts: SyntheticPart[];
  /** Text outside the recognised blocks (a model-directed trailer such as "Read the output file..."). */
  extra?: string;
}

// ───────────────────────────────── the tags ─────────────────────────────────

export const UNTIL_INPUT_END = '\n\n<system-reminder>This is a Sable /until check result.</system-reminder>';
export const DELEGATE_REPORT = 'A background sub-agent reported.';
/** Collect receipts only from the provider's stored user inputs. */
export function readDelegateIds(text: string, into: Set<string>, wanted?: ReadonlySet<string>) {
  const blocks = /<system-reminder>A background sub-agent reported\.\n[^<]*?\nDelivery ID: ([\da-f-]{36})\n[^<]*<\/system-reminder>/g;
  for (const match of text.matchAll(blocks)) if (!wanted || wanted.has(match[1])) into.add(match[1]);
}
/** After the Delivery ID: a report can reach the agent twice (a receipt Sable could not read sends it again once). */
export const DELEGATE_REPORT_COPY = 'If you already have the report with this Delivery ID, ignore this copy.';
export function delegateReport(title: string, outcome: string, report: string, deliveryId?: string) {
  // A report can quote markup, including the reminder's own closing tag.
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const body = escape(report.slice(0, 40_000));
  const bounded = report.length > 40_000 || body.length > 40_000 ? body.slice(0, 40_000) + '\n\n(cut off)' : body;
  return `<system-reminder>${DELEGATE_REPORT}\n${escape(title.slice(0, 160))} (${outcome})\n${deliveryId ? 'Delivery ID: ' + deliveryId + '\n' + DELEGATE_REPORT_COPY + '\n' : ''}${bounded}</system-reminder>`;
}

/**
 * The end of work the agent asked Sable to watch (`track_work`, server/core/track.ts): the body of
 * a `delegateReport`, the one wrapper a report travels in, so every reader already knows the whole
 * as Sable's. `ran`: how long Sable saw it run, in words ("41m"); absent when the end's time is
 * not known (`closed`: it went while Sable was closed; `reused`: its id belongs to another process
 * now). `lines`: the end of its log, untrusted (the wrapper escapes markup).
 */
export function trackedEndReport(o: { pid: number; ran?: string; why?: 'closed' | 'reused'; lines?: string[]; log?: boolean }): string {
  const end = o.why === 'closed' ? 'Its process ended while Sable was closed; when is not known.'
    : o.why === 'reused' ? 'Its process ended (the id now belongs to another process); when is not known.'
    : `Its process is gone${o.ran ? ` after ${o.ran}` : ''}.`;
  const log = o.lines?.length ? `The last lines of its log:\n${o.lines.join('\n')}` : o.log ? 'Its log could not be read.' : 'It named no log.';
  return `This is no sub-agent: it is the work you asked Sable to track (process ${o.pid}). ${end} Sable only watched it and does not know its exit code.\n${log}\nCheck what it left, then carry on with the task.`;
}

/**
 * After a message whose delivery Sable could not confirm (`QueuedMessage.resend`): Sable sends it
 * again by itself, and this note, appended at the provider write (never on the card), lets the agent
 * tell a second copy from a new message. Read back from a transcript it is Sable's (`importedSteerText`).
 */
export const RESENT_HEAD = 'Sable sent this message again: it could not confirm that the earlier copy reached you.';
export const RESENT_COPY = 'If you already have the message with this Delivery ID, ignore this copy.';
export const resentNote = (deliveryId: string) =>
  `<system-reminder>${RESENT_HEAD}\nDelivery ID: ${deliveryId.replace(/[^\w-]/g, '').slice(0, 64)}\n${RESENT_COPY} The earlier copy may carry no ID: if the same words already stand just before, it is that message.</system-reminder>`;
const RESENT_BLOCK = /(?:\n\n<system-reminder>Sable sent this message again: it could not confirm that the earlier copy reached you\.\nDelivery ID: [\w-]{1,64}\n[^<]*<\/system-reminder>)+(?=$|\n\n(?:\[Attached file: |<attachment name="|<system-reminder>))/;

export const STEER_NOW_BLOCK ='<system-reminder>Work was interrupted because the person asked for an answer now. Answer their message first, then continue the interrupted work if it still makes sense. Tell them what was lost, including any unfinished foreground sub-agent progress.</system-reminder>';

const COMMAND_TAGS = new Set(['command-name', 'command-message', 'command-args', 'command-contents']);
const OUTPUT_TAGS = new Set(['local-command-stdout', 'local-command-stderr', 'bash-stdout', 'bash-stderr']);
const HIDDEN_TAGS = new Set(['local-command-caveat', 'system-reminder', 'system_reminder', 'user-prompt-submit-hook', 'tick', 'total_tokens', 'bash-exit-code']);
const MESSAGE_TAGS = new Set(['teammate-message', 'cross-session-message', 'channel', 'agent-message', 'coordinator-relay', 'slack-ping', 'slack-tag-message']);
const KNOWN = new Set(['task-notification', 'bash-input', ...COMMAND_TAGS, ...OUTPUT_TAGS, ...HIDDEN_TAGS, ...MESSAGE_TAGS]);
/** Every tag Sable or an agent's harness wraps its own texts in (and `synthetic`, the CLI's own mark): a message an agent writes for another never holds one. */
export const SYNTHETIC_TAGS: ReadonlySet<string> = new Set([...KNOWN, 'synthetic']);
/** Wrappers that can sit inside a person's own message: stripped from what is shown of it. */
const STRIP_TAGS = ['system-reminder', 'system_reminder', 'local-command-caveat', 'user-prompt-submit-hook'];

/** The harness's bracketed markers (an interrupt, a call cut short). */
const MARKER = /^\[(?:Request interrupted|Agent call interrupted|Tool call did not complete)[^\]\n]*\]?/;
const CAVEAT = /^Caveat: The messages below were generated by the user while running local commands\b[^\n]*/;
const CONTINUED = /^This session is being continued from a previous conversation\b/;
const OPEN_TAG = /<([a-zA-Z][\w-]*)((?:\s[^<>]*?)?)(\/?)>/y;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const OUTPUT_TRAILER = /^Read the output file to retrieve the result:\s*(\S[^\n]*)$/i;

interface Block {
  tag: string;
  attrs: Record<string, string>;
  body: string;
}

function attrsOf(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  for (let m = re.exec(raw); m; m = re.exec(raw)) out[m[1]] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}

/** Whether a known block opens at `i`: its tag, attributes and where its body starts. */
function openAt(text: string, i: number): { tag: string; attrs: Record<string, string>; start: number; self: boolean } | null {
  if (text.charCodeAt(i) !== 60 /* < */) return null;
  OPEN_TAG.lastIndex = i;
  const m = OPEN_TAG.exec(text);
  if (!m || !KNOWN.has(m[1])) return null;
  return { tag: m[1], attrs: attrsOf(m[2] ?? ''), start: i + m[0].length, self: m[3] === '/' };
}

/** The message's known blocks in order, and the text around them. Null when it holds none. */
function scan(text: string): { blocks: Block[]; free: string } | null {
  const blocks: Block[] = [];
  let free = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const open = openAt(text, i);
    if (open) {
      if (open.self) {
        blocks.push({ tag: open.tag, attrs: open.attrs, body: '' });
        i = open.start;
        continue;
      }
      const end = `</${open.tag}>`;
      // A sub-agent's result is free text and may mention the closing tag: the block runs to its last one.
      const close = open.tag === 'task-notification' ? lastClose(text, end, open.start) : text.indexOf(end, open.start);
      // No closing tag: the message was cut short and the block runs to its end, when what follows
      // reads like its inside (else it is the person's own words that start with a tag).
      if (close >= 0 || cutBlock(open.tag, text.slice(open.start))) {
        blocks.push({ tag: open.tag, attrs: open.attrs, body: close < 0 ? text.slice(open.start) : text.slice(open.start, close) });
        i = close < 0 ? n : close + end.length;
        continue;
      }
    }
    const rest = i === 0 || /\s/.test(text[i - 1] ?? '') ? text.slice(i, i + 200) : '';
    const marker = rest && (MARKER.exec(rest) ?? CAVEAT.exec(rest));
    if (marker) {
      blocks.push({ tag: marker[0].startsWith('[') ? 'marker' : 'caveat', attrs: {}, body: marker[0] });
      i += marker[0].length;
      continue;
    }
    // Free text up to the next known block.
    let j = text.indexOf('<', i + 1);
    while (j >= 0 && !openAt(text, j)) j = text.indexOf('<', j + 1);
    if (j < 0) j = n;
    free += text.slice(i, j);
    i = j;
  }
  return blocks.length ? { blocks, free } : null;
}

const TASK_CHILD = /<(task-id|task_id|tool-use-id|output-file|status|summary|task-type|result|usage)\b/;

/** Whether an unclosed block is one cut short: nothing after it, or (a notification, a command) its inside. */
function cutBlock(tag: string, rest: string): boolean {
  if (STRIP_TAGS.includes(tag)) return false;
  if (!rest.trim()) return true;
  if (tag === 'task-notification') return TASK_CHILD.test(rest);
  return COMMAND_TAGS.has(tag) || OUTPUT_TAGS.has(tag) || tag === 'bash-input';
}

/** The last `end` after `from` that is followed only by whitespace or free text (not inside the result). */
function lastClose(text: string, end: string, from: number): number {
  const first = text.indexOf(end, from);
  if (first < 0) return -1;
  // Several notifications in one message: each closes at its own first closing tag when another opens after it.
  const next = text.indexOf('<task-notification', first);
  const last = text.lastIndexOf(end, next < 0 ? text.length : next);
  return last >= first ? last : first;
}

const clean = (s: string) => s.replace(/\r\n?/g, '\n').replace(ANSI, '');

/** Claude's local /compact stdout, when a compact boundary already represents it. */
export function isCompactOutput(text: string, bare = false): boolean {
  const trimmed = clean(text).trim();
  const stdout = /^<local-command-stdout>([^<>]*)<\/local-command-stdout>$/.exec(trimmed);
  const value = stdout ? stdout[1].trim() : bare ? trimmed : '';
  return /^Compacted(?:\s*\([\w+ -]+ to see full summary\))?(?:\s+Tip: [^\n<>]+)?$/.test(value);
}

/** A child element's text (`<status>completed</status>`): to its closing tag, or to the end when it is cut. */
function child(body: string, name: string, last = false): string | undefined {
  const open = new RegExp(`<${name}(?:\\s[^<>]*)?>`, 'i');
  const m = open.exec(body);
  if (!m) return undefined;
  const start = m.index + m[0].length;
  const end = `</${name}>`;
  const close = last ? body.toLowerCase().lastIndexOf(end) : body.toLowerCase().indexOf(end, start);
  return (close >= start ? body.slice(start, close) : body.slice(start)).trim();
}

const num = (s: string | undefined) => {
  if (s == null || !/^-?\d+$/.test(s.trim())) return undefined;
  return Number(s.trim());
};

function outcomeOf(status: string, exitCode: number | undefined, summary: string): TaskOutcome {
  if (status === 'failed' || status === 'error' || (exitCode != null && exitCode !== 0)) return 'failed';
  if (status === 'killed' || status === 'stopped' || status === 'cancelled' || status === 'canceled') return 'stopped';
  if (status === 'running' || status === 'pending' || status === 'progress') return 'running';
  if (status === 'completed' || status === 'complete' || status === 'done' || status === 'success' || status === 'succeeded' || status === 'finished') return 'done';
  if (/\bfailed\b/i.test(summary)) return 'failed';
  if (/\b(was stopped|stopped|killed|cancell?ed)\b/i.test(summary)) return 'stopped';
  if (/\b(completed?|finished|done)\b/i.test(summary)) return 'done';
  return 'unknown';
}

function kindOf(type: string, summary: string, agentish: boolean): TaskKind {
  const t = type.toLowerCase();
  if (/agent/.test(t)) return 'agent';
  if (/monitor/.test(t)) return 'monitor';
  if (/bash|shell|command/.test(t)) return 'command';
  if (/^\s*background command\b/i.test(summary)) return 'command';
  if (/^\s*(sub-?)?agent\b/i.test(summary) || agentish) return 'agent';
  if (/^\s*monitor\b/i.test(summary)) return 'monitor';
  return 'task';
}

function usageOf(body: string | undefined): TaskNote['usage'] {
  if (!body) return undefined;
  const out: NonNullable<TaskNote['usage']> = {};
  const re = /(total[_-]?tokens|tool[_-]?uses|duration[_-]?ms)\s*(?::|=|>)\s*(\d+)/gi;
  for (let m = re.exec(body); m; m = re.exec(body)) {
    const key = m[1].toLowerCase().replace(/[_-]/g, '');
    const v = Number(m[2]);
    if (key === 'totaltokens') out.tokens = v;
    else if (key === 'tooluses') out.toolUses = v;
    else out.durationMs = v;
  }
  return Object.keys(out).length ? out : undefined;
}

function taskOf(body: string): TaskNote {
  const summary = clean(child(body, 'summary') ?? '').replace(/\s+/g, ' ').trim();
  const status = (child(body, 'status') ?? '').toLowerCase().trim();
  const result = child(body, 'result', true);
  const usage = usageOf(child(body, 'usage'));
  const exitCode = num(child(body, 'exit-code') ?? child(body, 'exit_code')) ?? num(/exit code (-?\d+)/i.exec(summary)?.[1]);
  const name = /["“]([^"”]+)["”]/.exec(summary)?.[1].trim() ?? '';
  const task: TaskNote = {
    kind: kindOf(child(body, 'task-type') ?? child(body, 'task_type') ?? '', summary, result != null || !!usage),
    status,
    outcome: outcomeOf(status, exitCode, summary),
    summary,
    name,
  };
  const id = child(body, 'task-id') ?? child(body, 'task_id');
  const toolUseId = child(body, 'tool-use-id') ?? child(body, 'tool_use_id');
  const outputFile = child(body, 'output-file') ?? child(body, 'output_file');
  if (id) task.id = id;
  if (toolUseId) task.toolUseId = toolUseId;
  if (exitCode != null) task.exitCode = exitCode;
  if (result) task.result = clean(result).trim();
  if (outputFile) task.outputFile = outputFile.trim();
  if (usage) task.usage = usage;
  return task;
}

function slashName(name: string): string {
  const n = name.trim().split(/\s+/)[0] ?? '';
  return !n ? '' : n.startsWith('/') ? n : `/${n}`;
}

/** The message's parts, or null when it is a person's message (nothing recognised, or their own words around a wrapper). */
export function parseSynthetic(text: string): Synthetic | null {
  if (typeof text !== 'string' || !maybeSynthetic(text)) return null;
  const src = text.replace(/\r\n?/g, '\n');
  const lead = src.trimStart();
  if (CONTINUED.test(lead)) return { role: 'summary', parts: [{ kind: 'summary', text: lead.trim() }] };
  // Sable's own words sent in the person's place (a turn carried on after a limit, an /until round),
  // read back from an agent's transcript: nothing of the person's to show.
  const own = sableMessage(lead);
  if (own) return { role: 'hidden', parts: [{ kind: 'hidden', tag: 'sable', text: own }] };
  const found = scan(src);
  if (!found) return null;
  const parts: SyntheticPart[] = [];
  let command: { name: string; args: string; message: string } | null = null;
  let lastBash: Extract<SyntheticPart, { kind: 'output' }> | null = null;
  for (const b of found.blocks) {
    if (b.tag === 'task-notification') parts.push({ kind: 'task', task: taskOf(b.body) });
    else if (COMMAND_TAGS.has(b.tag)) {
      if (!command) {
        command = { name: '', args: '', message: '' };
        parts.push({ kind: 'command', name: '', args: '' });
      }
      const v = clean(b.body).trim();
      if (b.tag === 'command-name') command.name = v;
      else if (b.tag === 'command-args') command.args = v;
      else if (b.tag === 'command-message') command.message = v;
    } else if (b.tag === 'bash-input') parts.push({ kind: 'bash', command: clean(b.body).trim() });
    else if (OUTPUT_TAGS.has(b.tag)) {
      const out = clean(b.body).replace(/^\n+|\s+$/g, '');
      if (!out.trim()) {
        parts.push({ kind: 'hidden', tag: b.tag, text: '' });
        continue;
      }
      const part = { kind: 'output' as const, text: out, error: b.tag.endsWith('stderr'), source: b.tag.startsWith('bash') ? ('bash' as const) : ('command' as const) };
      parts.push(part);
      if (part.source === 'bash') lastBash = part;
    } else if (MESSAGE_TAGS.has(b.tag)) {
      const a = b.attrs;
      const from = (a.teammate_id ?? a.from ?? a.name ?? a.source ?? a.sender ?? '').trim();
      parts.push({ kind: 'message', from, text: clean(b.body).trim() });
    } else {
      if (b.tag === 'bash-exit-code' && lastBash) {
        const code = num(clean(b.body));
        if (code != null) lastBash.exitCode = code;
      }
      parts.push({ kind: 'hidden', tag: b.tag, text: clean(b.body).trim() });
    }
  }
  if (command) {
    const at = parts.findIndex((p) => p.kind === 'command');
    const c = command;
    // The name as typed (`/model`); older lines carry only the message ("model", "review is running…").
    const name = slashName(c.name) || slashName(c.message.replace(/\s+is running.*$/i, ''));
    if (name) parts[at] = { kind: 'command', name, args: c.args };
    else parts.splice(at, 1, { kind: 'hidden', tag: 'command', text: c.message });
  }
  const free = clean(found.free).trim();
  const has = (k: SyntheticPart['kind']) => parts.some((p) => p.kind === k);
  const role: SyntheticRole = has('task') || has('message') ? 'notification' : has('command') || has('bash') ? 'command' : has('output') ? 'output' : 'hidden';
  // Only wrappers around words of the person's own: their message, shown without the wrappers (`userText`).
  if (free && !(has('task') && OUTPUT_TRAILER.test(free))) return null;
  const out: Synthetic = { role, parts };
  if (free) {
    out.extra = free;
    const file = OUTPUT_TRAILER.exec(free)?.[1]?.trim();
    if (file) for (const p of parts) if (p.kind === 'task' && !p.task.outputFile) p.task.outputFile = file;
  }
  return out;
}

/** A cheap first look: could this text be one of these messages at all? */
export function maybeSynthetic(text: string): boolean {
  let i = 0;
  while (i < text.length && (text.charCodeAt(i) <= 32 || text.charCodeAt(i) === 0xfeff)) i++;
  const c = text[i];
  if (c === '<' || c === '[') return true;
  return text.startsWith('Caveat:', i) || text.startsWith('This session is being continued', i) || SABLE_OPENERS.some((o) => text.startsWith(o, i));
}

const cache = new WeakMap<object, Synthetic | null>();

type UserWords = { type: string; text?: string; authored?: boolean; submitPrint?: string; steered?: boolean; remote?: boolean; until?: { check?: unknown } };
export const personalOrigin = (item: UserWords) => item.authored || item.submitPrint || item.steered || item.remote;

/** Classify imported text only when the card carries no personal origin. */
export function syntheticOf(item: UserWords | undefined | null): Synthetic | null {
  if (!item || item.type !== 'user' || typeof item.text !== 'string') return null;
  if (item.until?.check) return { role: 'hidden', parts: [{ kind: 'hidden', tag: 'until', text: '' }] };
  if (personalOrigin(item) || literalSteer(item.text)) return null;
  if (!maybeSynthetic(item.text)) return null;
  let s = cache.get(item);
  if (s === undefined) {
    s = parseSynthetic(item.text);
    cache.set(item, s);
  }
  return s;
}

/**
 * Whether the message only belongs to the turn around it (what a command printed, a summary, a
 * reminder) and never opens one of its own: no person's words, nothing that starts work.
 */
export function partOfTurn(s: Synthetic | null | undefined): boolean {
  return !!s && (s.role === 'output' || s.role === 'summary' || s.role === 'hidden');
}

// ───────────────────────────────── words ─────────────────────────────────

/** "Background task finished", "Agent failed", "Background task stopped". */
export function taskLabel(t: TaskNote): string {
  const who = t.kind === 'agent' ? 'Agent' : t.kind === 'monitor' ? 'Monitor' : 'Background task';
  switch (t.outcome) {
    case 'done':
      return `${who} finished`;
    case 'failed':
      return `${who} failed`;
    case 'stopped':
      return `${who} stopped`;
    case 'running':
      return t.kind === 'monitor' ? 'Monitor event' : `${who} running`;
    default:
      return who;
  }
}

/** What the task was: its quoted name, else its summary, else ''. */
export function taskName(t: TaskNote): string {
  return t.name || t.summary;
}

const firstLine = (s: string) =>
  s
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean) ?? '';

/** One part as a plain line: "Background task finished: Build the installer", "/model opus". */
export function partLine(p: SyntheticPart): string {
  switch (p.kind) {
    case 'task': {
      const name = taskName(p.task);
      return name ? `${taskLabel(p.task)}: ${name}` : taskLabel(p.task);
    }
    case 'command':
      return p.args ? `${p.name} ${p.args}` : p.name;
    case 'bash':
      return `! ${p.command}`;
    case 'output':
      return firstLine(p.text);
    case 'message': {
      const said = firstLine(p.text);
      return `Message from ${p.from || 'another session'}${said ? `: ${said}` : ''}`;
    }
    case 'summary':
      return 'Conversation summary';
    default:
      return '';
  }
}

/** The whole message as one plain line ('' for one with nothing to show). */
export function syntheticLine(s: Synthetic): string {
  const shown = s.parts.filter((p) => p.kind !== 'hidden');
  if (!shown.length) return '';
  const tasks = shown.filter((p) => p.kind === 'task');
  if (tasks.length > 1) return `${partLine(tasks[0])} and ${tasks.length - 1} more`;
  return partLine(tasks[0] ?? shown[0]);
}

// ───────────────────────── what Sable itself writes ─────────────────────────
//
// Every text Sable gives an agent with or as a message, known here so no reader shows it as the
// person's: the agents keep it in their transcripts, and a conversation read back from there (after
// a restart, a move, a switch) would otherwise show it in the person's bubble.
// - `STEER_FIRST_BLOCK`, the note after a move (`moveNote`), the compaction opener: `<system-reminder>`
//   blocks, stripped above.
// - The handover before the person's words after a switch of agent or a move without the
//   conversation (`handoverText`): a head, the exchanges, `HANDOVER_TAIL`, then `HANDOVER_JOIN`.
// - A turn carried on after a limit (`RESUME_*`): the whole message, or a trailer after the
//   person's words.
// - An `/until` round's failure (`server/core/until.ts` `failureMessage`): the whole message.
// - The Browser tab's line after the person's words (`server/providers/browser-tool.ts`).

/** Claude Code's own stand-in for an answer: written when a conversation is resumed after a turn was cut, and as a refused request's words at some limits. Never the agent's answer. */
export const STAND_IN_ANSWER = 'No response requested.';

/** Whether a text is only Claude Code's stand-in answer (`STAND_IN_ANSWER`). */
export const isStandIn = (text: string | undefined | null): boolean => typeof text === 'string' && text.trim() === STAND_IN_ANSWER;

/**
 * Claude Code's own words for a request refused for the sign-in, which it writes as a synthetic
 * assistant message ("Failed to authenticate: OAuth session expired and could not be refreshed",
 * "Failed to refresh OAuth token: another Claude Code process is refreshing it…"). Never the agent's
 * answer: the chat says it once in its own notice (server/core/auth-gate.ts). Only ever applied to
 * messages the CLI marks as its own (`<synthetic>`), so an answer that quotes it stays.
 */
export const AUTH_FAILURE_TEXT = 'Failed to authenticate: OAuth session expired and could not be refreshed';
const AUTH_FAILURE = /^(?:Failed to authenticate\b|Failed to refresh OAuth token\b|OAuth (?:session|token) (?:has )?expired\b|Invalid API key\b|Not logged in\b|API Error: 401\b)/i;

/** Whether a text is Claude Code's own words for a request refused for the sign-in (`AUTH_FAILURE_TEXT` and its kin). */
export const isAuthFailure = (text: string | undefined | null): boolean => typeof text === 'string' && text.length < 1200 && AUTH_FAILURE.test(text.trim());

/**
 * A saved text that is only one of Claude Code's own sign-in failure lines, the whole of it and a
 * single short line: what chats saved before 0.2.20 hold as a text of the agent (since then the
 * provider never stores it). Far stricter than `isAuthFailure`, which is only asked about messages
 * the CLI marks as its own: here nothing says who wrote the text, so only the CLI's lines as it
 * writes them count (the expired session; a refresh that failed, said in one clause, or the line
 * about another process whatever follows on it; the 401 with the service's answer), each with or
 * without its "Please run /login". An answer that begins like one and then says more ("Failed to
 * refresh OAuth token: the staging client used the wrong credentials. I fixed its configuration.")
 * stays the agent's.
 */
const AUTH_FAILURE_LINE =
  /^(?:Failed to authenticate: OAuth session expired and could not be refreshed\.?|Failed to refresh OAuth token: another Claude Code process is refreshing it[^\n]{0,160}|Failed to refresh OAuth token: (?:[^.!?\n]|[.!?](?=\S)){1,200}[.!?…]?|Failed to authenticate\. API Error: 401(?: \{.*\})?)(?: · Please run \/login\.?)?$/;
export const isAuthFailureLine = (text: string | undefined | null): boolean => {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  return t.length < 400 && !t.includes('\n') && AUTH_FAILURE_LINE.test(t);
};

/** A text nobody wrote: Claude Code's stand-in answer or its own sign-in failure line. Never shown as the agent's words. */
export const isNobodysWords = (text: string | undefined | null): boolean => isStandIn(text) || isAuthFailureLine(text);

/** The handover's heads: after a move to another account, a switch of agent, a return to an agent. */
export const HANDOVER_HEAD_ACCOUNT = 'This continues a conversation that started under another account. Here is what happened so far, oldest first:';
export const handoverHeadAgent = (from: string) => `This continues a conversation the user had with ${from} in this folder. Here is what happened so far, oldest first:`;
export const handoverHeadSince = (from: string) => `Since your last reply here, the user went on with ${from} in this conversation. Here is what happened since, oldest first:`;
export const HANDOVER_TAIL = 'Carry on from there. The next message is the one to answer now.';
/** Between the handover and the person's words. */
export const HANDOVER_JOIN = '\n\n---\n\n';

/** A turn cut by a usage limit carries on (server/app.ts `resumeMessage`, `resumeRefused`). */
export const RESUME_AFTER_RESET = 'The last turn was cut off by a usage limit, which has reset now. Carry on with the task from where it stopped. Do not repeat steps that are already done.';
export const RESUME_UNDER_ANOTHER = 'The last turn was cut off by a usage limit; the conversation now continues under another account. Carry on with the task from where it stopped. Do not repeat steps that are already done.';
export const RESUME_LIMIT_RESET = 'The usage limit has reset. Carry on with the task from where it stopped.';
/** Sable opens a turn with this line and the reserved lostTasksNote. It has no user card. */
export const RESUME_LOST = 'Check what the lost background work finished, then carry on with the task.';
/** After the person's words, when the turn carries on from a summary. */
export const RESUME_SUMMARY_TRAILER = '\n\n(Part of this was already done before a usage limit cut the turn off: the summary above shows how far it got. Carry on from there.)';
/** After a carry-on (`RESUME_*`, or the summary trailer) when the same limit stopped background agents: which ones (`resumeBackgroundNote`). */
const RESUME_BACKGROUND_HEAD = '\n\nThe same limit stopped these background agents before they finished: ';
const RESUME_BACKGROUND_TAIL = '. Start again those whose work is still needed, and do not redo what they already finished.';
const RESUME_BACKGROUND = /\n\nThe same limit stopped these background agents before they finished: [^\n]{1,2000}\. Start again those whose work is still needed, and do not redo what they already finished\./;
export const resumeBackgroundNote = (names: string[]) => (names.length ? `${RESUME_BACKGROUND_HEAD}${names.join('; ')}${RESUME_BACKGROUND_TAIL}` : '');

/** A turn cut by a failed sign-in carries on once the account is signed in (server/app.ts `retryAuth`). */
export const RESUME_AFTER_SIGN_IN = 'The last turn was cut off because the sign-in failed; it works again now. Carry on with the task from where it stopped. Do not repeat steps that are already done.';
const SIGN_IN_BACKGROUND_HEAD = '\n\nThe failed sign-in also stopped these background agents: ';
const SIGN_IN_BACKGROUND = /\n\nThe failed sign-in also stopped these background agents: [^\n]{1,2000}\. Start again those whose work is still needed, and do not redo what they already finished\.$/;
/** After a carry-on at a sign-in, which background agents the same failure stopped. */
export const signInBackgroundNote = (names: string[]) => (names.length ? `${SIGN_IN_BACKGROUND_HEAD}${names.join('; ')}${RESUME_BACKGROUND_TAIL}` : '');

/**
 * After the person's words (or a carry-on), when background commands or monitors were lost with the
 * agent process that ran them (server/core/runtime.ts `takeLost`): which ones, and that no word of
 * their end will come. Never that they ended: a child of the shell can outlive it, so the agent looks
 * before it starts one again.
 */
const LOST_TASKS_HEAD = '\n\nSable lost track of these background tasks when the agent process that ran them went away: ';
const LOST_TASKS_TAIL = '. They may have ended with it or may still be running, and no notification will come for them. Check what they left (their output, ports, files) before you start any of them again.';
// After the harness wrappers and Browser line come off, only the provider's file attachments may follow.
const LOST_TASKS = /(?:^|\n\n)Sable lost track of these background tasks when the agent process that ran them went away: [^\n]{1,4000}\. They may have ended with it or may still be running, and no notification will come for them\. Check what they left \(their output, ports, files\) before you start any of them again\.\s*(?=$|\n\n(?:@\S|\[Attached file: |<attachment[\s>]))/;
export const lostTasksNote = (names: string[]) => (names.length ? `${LOST_TASKS_HEAD}${names.join('; ')}${LOST_TASKS_TAIL}` : '');

/**
 * After the lost tasks (or the person's words), when sub-agents or workflows died with the agent
 * process that ran them (a restart of Sable, the process ending): which ones, that they are not
 * running, and that they must be started again (or resumed) if their work is still needed.
 */
const LOST_AGENTS_HEAD = '\n\nThese sub-agents stopped when the agent process that ran them went away and are not running now: ';
const LOST_AGENTS_TAIL = '. No report will come from them. Start again, or resume, those whose work is still needed, and do not redo what they already finished.';
const LOST_AGENTS = /(?:^|\n\n)These sub-agents stopped when the agent process that ran them went away and are not running now: [^\n]{1,4000}\. No report will come from them\. Start again, or resume, those whose work is still needed, and do not redo what they already finished\.\s*(?=$|\n\n(?:@\S|\[Attached file: |<attachment[\s>]))/;
export const lostAgentsNote = (names: string[]) => (names.length ? `${LOST_AGENTS_HEAD}${names.join('; ')}${LOST_AGENTS_TAIL}` : '');

/**
 * After the person's words, when they stopped background work themselves from the Agents tab
 * (`session.stopAgent`; server/core/runtime.ts `personStopped`): which, so the agent does not take the
 * stop for a failure and start it again.
 */
const PERSON_STOPPED_HEAD = '\n\nThe user stopped these background tasks in Sable: ';
const PERSON_STOPPED_TAIL = '. They ended on purpose. Do not start them again unless the user asks.';
const PERSON_STOPPED = /(?:^|\n\n)The user stopped these background tasks in Sable: [^\n]{1,4000}\. They ended on purpose\. Do not start them again unless the user asks\.\s*(?=$|\n\n(?:@\S|\[Attached file: |<attachment[\s>]|<system-reminder>))/;
export const personStoppedNote = (names: string[]) => (names.length ? `${PERSON_STOPPED_HEAD}${boundedNames(names)}${PERSON_STOPPED_TAIL}` : '');

/**
 * Names in one line of at most `max` characters, the rest counted ("3 more"): the note is known when read
 * back only while its names fit the pattern above (4,000), and two dozen long ones did not.
 */
function boundedNames(names: string[], max = 3_800): string {
  const flat = names.map((n) => n.replace(/\s+/g, ' '));
  let out = '';
  for (let i = 0; i < flat.length; i++) {
    const next = out ? `${out}; ${flat[i]}` : flat[i];
    if (next.length > max) return out ? `${out}; ${flat.length - i} more` : flat[i].slice(0, max);
    out = next;
  }
  return out;
}

const SABLE_OPENERS = [DELEGATE_REPORT, 'This continues a conversation ', 'Since your last reply here, the user went on with ', 'The last turn was cut off by a usage limit', 'The last turn was cut off because the sign-in failed', RESUME_LIMIT_RESET, RESUME_LOST, 'The check `'];
const HANDOVER_HEAD = /^(?:This continues a conversation (?:that started under another account|the user had with [^\n]{1,200} in this folder)|Since your last reply here, the user went on with [^\n]{1,200} in this conversation)\. Here is what happened (?:so far|since), oldest first:\n/;
/** The whole of an `/until` round's failure (server/core/until.ts `failureMessage`): its head, then the output fenced or "It printed nothing.", and nothing after: the output ends at the first line that is the closing fence, so words and a fenced block of the person's own after a pasted failure stay theirs. */
const UNTIL_FAILURE = /^The check `[^\n]*` failed[^\n]*\. Fix the cause, not the check\. When your turn ends, Sable runs it again \(round \d+ of \d+\)\.\n\n(?:It printed nothing\.|(`{3,})text\n(?:(?!\1[ \t]*(?:\n|$))[^\n]*\n)*\1)$/;
const BROWSER_LINE = /\n\n\[Sable: the user's Browser tab shows \S+?(?: titled "[^"\n]*")?\. browser_read reads it\.\]\s*(?=$|\n\n(?:@\S|\[Attached file: |<attachment[\s>]))/;

export function isUntilFailure(text: string): boolean {
  return UNTIL_FAILURE.test(text.replace(/\r\n/g, '\n'));
}

/** A whole message of Sable's own (a turn carried on, an /until round): the message, else ''. */
function sableMessage(lead: string): string {
  if (lead.endsWith(UNTIL_INPUT_END)) return lead;
  // Known outer wrappers come off first: a continuation after a move carries its note (a trailing
  // `<system-reminder>`), and read back from a transcript it must still be known as Sable's.
  const payload = withoutHandover(lead);
  if (payload !== lead) return !payload.trim() || sableMessage(payload) ? lead : '';
  let bare = lead;
  for (const tag of STRIP_TAGS) bare = bare.replace(new RegExp(`\\s*<${tag}(?:\\s[^<>]*)?>[\\s\\S]*?</${tag}>`, 'g'), '');
  const t = bare.replace(BROWSER_LINE, '').trimEnd().replace(PERSON_STOPPED, '').replace(LOST_AGENTS, '').replace(LOST_TASKS, '').replace(RESUME_BACKGROUND, '').replace(SIGN_IN_BACKGROUND, '').trim();
  if (t === RESUME_AFTER_RESET || t === RESUME_UNDER_ANOTHER || t === RESUME_LIMIT_RESET || t === RESUME_AFTER_SIGN_IN || t === RESUME_LOST) return t;
  if (lead.startsWith(DELEGATE_REPORT)) {
    const heading = '\n\n<system-reminder>' + DELEGATE_REPORT + '\n';
    const at = lead.lastIndexOf(heading);
    if (at >= 0) {
      if (importedSteerText(lead) === DELEGATE_REPORT) return DELEGATE_REPORT;
      // A phone preview can end inside a report. Require its outcome and the composed opener.
      const body = lead.slice(at + heading.length);
      if (/^[^<>\n]+ \((?:done|failed|stopped|cancelled|error)\)\n[^<]*$/.test(body) &&
        importedSteerText(lead.slice(0, at)) === DELEGATE_REPORT) return DELEGATE_REPORT;
    }
  }
  if (UNTIL_FAILURE.test(t)) return t;
  return '';
}

/** The person's words without a handover Sable put before them. */
export function withoutHandover(text: string): string {
  if (!HANDOVER_HEAD.test(text)) return text;
  const tail = text.indexOf(`${HANDOVER_TAIL}${HANDOVER_JOIN}`);
  if (tail >= 0) return text.slice(tail + HANDOVER_TAIL.length + HANDOVER_JOIN.length);
  // A handover alone (nothing after it).
  if (text.trimEnd().endsWith(HANDOVER_TAIL)) return '';
  if (text.includes(HANDOVER_JOIN)) return text.slice(text.lastIndexOf(HANDOVER_JOIN) + HANDOVER_JOIN.length);
  // Cut short (a phone's page): only when what follows the head reads as its exchanges. A head with
  // words of the person's own under it (pasted) stays theirs.
  return /^[^\n]*\n(?:User|Agent): /.test(text) ? '' : text;
}

/** A person's message without the wrappers the harness may have added to it, nor the words Sable added. */
export function stripWrappers(text: string): string {
  const src = text.replace(/\r\n?/g, '\n');
  let out = HANDOVER_HEAD.test(src.trimStart()) ? withoutHandover(src.trimStart()) : src;
  if (out.includes('<')) {
    for (const tag of STRIP_TAGS) {
      const block = new RegExp(`<${tag}(?:\\s[^<>]*)?>[\\s\\S]*?</${tag}>`, 'g');
      out = out.replace(block, (match, offset: number, source: string) =>
        source.slice(0, offset).trim() && !/^\s*(?:$|@|\[Attached file: |<attachment[\s>]|<(?:system-reminder|user-prompt-submit-hook)>)/.test(source.slice(offset + match.length)) ? match : '');
    }
  }
  out = out.replace(BROWSER_LINE, '').replace(PERSON_STOPPED, '').replace(LOST_AGENTS, '').replace(LOST_TASKS, '').replace(RESUME_BACKGROUND, '').replace(RESUME_SUMMARY_TRAILER, '');
  return out === src ? text : out.trim();
}

/** The words of a user message for lists, titles, search and summaries: plain, whatever wrote it. */
export function userText(text: string): string {
  return userItemText({ type: 'user', text });
}

/** A lone unmarked steer note has no block boundary to identify who wrote it. Preserve it. */
function literalSteer(text: string) {
  const trimmed = text.trim();
  return trimmed === STEER_FIRST_BLOCK || trimmed === STEER_NOW_BLOCK;
}

/** In a native user block the bridge's own steer reminder would have had a separate boundary. */
export function endsWithSteerNote(text: string) {
  const trimmed = text.trimEnd();
  return trimmed.endsWith(STEER_FIRST_BLOCK) || trimmed.endsWith(STEER_NOW_BLOCK);
}

/** Native transcripts have no Sable card. Record the exact span when a prompt needs unwrapping.
 * Offsets count UTF-16 units in the stored text, including file references added by the adapter. */
const SOURCE_SPAN = /\n\n<system-reminder>Sable transcript boundary: (\d+),(\d+),(\d+)<\/system-reminder>$/;

type PromptRange = [start: number, end: number, files: number, until: number];
const BATCH_SPAN = /\n\n<system-reminder>Sable transcript ranges: (\[[\d,\[\]]+\])<\/system-reminder>$/;

/** ACP flattens adjacent prompts. Keep each personal span and its file suffix in that same coordinate space. */
export function nativeBatchPrompt(body: string, ranges: PromptRange[]): string {
  if (!ranges.length) return body;
  if (ranges.length === 1 && ranges[0][3] === body.length) {
    const [start, end, files] = ranges[0];
    return nativePersonalPrompt(body, body.slice(start, end), start, files);
  }
  const plain = ranges.map(([start, end, files, until]) => body.slice(start, end) + body.slice(files, until)).join('\n\n');
  if (plain === body && nativePersonalPrompt(plain, plain, 0) === plain) return body;
  return body + '\n\n<system-reminder>Sable transcript ranges: ' + JSON.stringify(ranges) + '</system-reminder>';
}

export function nativePersonalPrompt(body: string, words: string, start: number, filesAt = body.length): string {
  if (!body.startsWith(words, start)) return body;
  if (body === words && !SOURCE_SPAN.test(body) && !BATCH_SPAN.test(body) && importedSteerText(words) === words && userText(words) === words && !maybeSynthetic(words)) return body;
  return body + '\n\n<system-reminder>Sable transcript boundary: ' + [start, start + words.length, filesAt].join(',') + '</system-reminder>';
}

export function nativePersonalWords(text: string): string | undefined {
  const batch = BATCH_SPAN.exec(text);
  if (batch) {
    try {
      const ranges: PromptRange[] = JSON.parse(batch[1]);
      if (ranges.every((r, i) => Array.isArray(r) && r.length === 4 && r.every(Number.isSafeInteger) &&
          (i ? ranges[i - 1][3] : 0) <= r[0] && r[0] <= r[1] && r[1] <= r[2] && r[2] <= r[3] && r[3] <= batch.index)) {
        return ranges.map(([start, end, files, until]) => text.slice(start, end) + text.slice(files, until)).join('\n\n');
      }
    } catch { /* An unmarked quotation can contain invalid offsets. */ }
  }
  const span = SOURCE_SPAN.exec(text);
  if (!span) return;
  const [start, end, files] = span.slice(1).map(Number);
  if (start <= end && end <= files && files <= span.index) return text.slice(start, end) + text.slice(files, span.index);
}

/** Recover the legacy single SDK block. Unwrap only the suffixes the bridge appends, in reverse order. */
export function importedSteerText(text: string): string {
  let out = withoutHandover(text).replace(BROWSER_LINE, '').replace(RESENT_BLOCK, '');
  // Codex buildInput can append inline files after all the bridge's decorations.
  out = out.replace(/(?:\n\n<system-reminder>A background sub-agent reported\.\n[^<]*<\/system-reminder>)+(?=$|\n\n(?:\[Attached file: |<attachment name="))/, '');
  out = out.replace(/\n\n<system-reminder>\nThis conversation moved to another account of the same person[.,][\s\S]*?\n<\/system-reminder>(?=$|\n\n(?:\[Attached file: |<attachment name="))/, '');
  const told = out.lastIndexOf(PERSON_STOPPED_HEAD);
  if (told >= 0 && out.endsWith(PERSON_STOPPED_TAIL)) out = out.slice(0, told);
  else out = out.replace(PERSON_STOPPED, '');
  const agents = out.lastIndexOf(LOST_AGENTS_HEAD);
  if (agents >= 0 && out.endsWith(LOST_AGENTS_TAIL)) out = out.slice(0, agents);
  else out = out.replace(LOST_AGENTS, '');
  const lost = out.lastIndexOf(LOST_TASKS_HEAD);
  return lost >= 0 && out.endsWith(LOST_TASKS_TAIL) ? out.slice(0, lost) : out.replace(LOST_TASKS, '');
}

/** The common projection for display, copy, reuse, export, search and handover. */
export function userItemText(item: UserWords): string {
  if (item.until?.check) return '';
  if (personalOrigin(item)) return item.text ?? '';
  const s = syntheticOf(item);
  const text = item.text ?? '';
  return s ? syntheticLine(s) : literalSteer(text) ? text : stripWrappers(text);
}

/**
 * A session title that may have been made from one of these messages (an old chat titled
 * `<task-notification>`): its plain words, '' when nothing readable is left.
 */
export function readableTitle(title: string): string {
  if (/^<local-command-caveat>Caveat: The messages below were generated[^<]*…$/.test(title)) return '';
  const line = userText(title);
  if (line === title) return title;
  const one = line.replace(/\s+/g, ' ').trim();
  return one.length > 56 ? `${one.slice(0, 54).trimEnd()}…` : one;
}
