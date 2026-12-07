import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  DEFAULT_ACCOUNT,
  PHONE_METHODS,
  SELF_UNDO_METHODS,
  SELF_UNDO_MS,
  WEB_METHODS,
  agentMessage,
  agentOrigin,
  selfToolsFor,
  type AppSettings,
  type AppShow,
  type BridgeEvent,
  type Capabilities,
  type Effort,
  type FolderGroup,
  type HeldMove,
  type ModelInfo,
  type NoticeItem,
  type Project,
  type ProviderId,
  type RateLimit,
  type RpcMethods,
  type RpcName,
  type SelfAsk,
  type SelfCall,
  type SelfExpect,
  type SelfIcon,
  type SelfMark,
  type SessionMeta,
  type SessionOptions,
  type ToolItem,
  type UserItem,
} from '../../shared/protocol';
import { BACKDROP_PATTERNS, BACKDROP_PRESETS, normalizeBackdrop, settingsSpot } from '../../shared/backdrop';
import { labelWord } from '../../shared/account-word';
import { SYNTHETIC_TAGS, syntheticOf } from '../../shared/synthetic';
import { workLabel } from '../../shared/work-label';
import { selfAskShown } from '../../shared/self-ask';
import { useFirst } from '../../shared/use-first';
import { isSessionWindow, isAllModelsWeekly } from '../../shared/limit-windows';
import { windowLine } from '../providers/limits-tool';
import { allowsEverything } from '../providers/browser-tool';
import { ALLOW_ALL_MODE } from '../providers/opencode-map';
import { cleanText, holdsHidden, oneLine } from '../providers/track-tool';
import { AGENT_NAMES, PANEL_TABS, SETTINGS_PAGES, type SelfTool, selfToolOf } from '../providers/self-tool';
import { creditsKey, heldClock, heldWhen } from './limit-policy';
import type { SessionRuntime } from './runtime';

/**
 * Sable's own tools, run in the bridge (`server/providers/self-tool.ts` names and describes them): the
 * chat's agent sees and operates the app by the same bridge methods the window calls, never a second
 * way to do a thing. The rules, decided with the owner (cook/briefs/self-r01.md) and closed after the
 * review of round 1 (cook/compare/self-r01-review.md):
 * - Reading (`sable_read`) always runs; it tells titles and states, never another chat's words or what
 *   its running step is, an email, a sign-in, or a path the sidebar does not show.
 * - Acting needs `AppSettings.selfControl` (absent means on), a chat's own agent (never a delegated child
 *   or a check), a step it names by id (a sub-agent's call, nested under a step, only reads), a mode that
 *   is not Plan, and for a turn asked from a phone or the browser only what that device may call itself.
 *   A turn begun by another chat's agent's message may do no more than a phone (or the browser, when
 *   that message came from a browser's turn): an agent's message never carries the desktop's rights.
 * - Starting a chat with a message, sending to another chat, moving a chat to another account, holding a
 *   Spare message and a speed above standard ask the person on Sable's own card (in a mode that never asks
 *   it is answered as every other ask is). The card shows the request whole: agent text cleaned
 *   (`cleanText`), a message at most 24 lines and 2,000 characters, Sable's own facts on a line of their own.
 * - Counts per message of the person's (`MESSAGE_CAPS`; a turn the agent begins by itself keeps them), and
 *   at most `HOUR_STARTS` chats started per chat in an hour where no person answered a card.
 * - A message goes only into a chat whose mode asks (tone ask or plan), never into one renamed since the
 *   person's message, and begins with Sable's line naming the chat it came from (`agentMessage`).
 * - Never: a mode that does not ask, deleting, accounts added or removed, sign-ins, credits, an API key or
 *   a signed-out account as a chat's or new chats' account, pushes, custom styles, another agent's model.
 * - Every change stands in the conversation as its step's words (`ToolItem.self`), with the calls that put
 *   back exactly what it changed (`self.undo`), refused once any of it changed since or after a day.
 */

export interface SelfAccount {
  id: string;
  /** The stored label (never told when it is an email). */
  label: string;
  plan?: string;
  signedIn: boolean;
  /** Known to be signed out (an answer said so; not merely unread). */
  signedOut?: boolean;
  /** Billed per token (an API key, or an account with no plan limits): never a place Sable moves a chat. */
  perToken?: boolean;
  planLimits?: boolean;
  readAt?: number;
  limits: RateLimit[];
}

export interface SelfHost {
  call<M extends RpcName>(method: M, params: RpcMethods[M]['params']): Promise<RpcMethods[M]['result']>;
  emit(e: BridgeEvent): void;
  settings(): AppSettings;
  projects(): Project[];
  groups(): FolderGroup[];
  chatsOrder(): number | undefined;
  sessions(): SessionMeta[];
  runtime(id: string): SessionRuntime | undefined;
  /** The agents Sable runs here, with their names. */
  agents(): { id: ProviderId; name: string; installed: boolean; reset?: 'console' | 'terminal' }[];
  /** An agent's accounts with what Sable last read of them (in the person's order). */
  accounts(provider: ProviderId): Promise<SelfAccount[]>;
  /** The account new chats of an agent start on. */
  defaultAccount(provider: ProviderId): string;
  /** The account a new chat of an agent really starts on (its default, or the next one when a usage cap moves the start). */
  startAccount(provider: ProviderId, model: string | undefined, cwd: string): Promise<string>;
  /** The capabilities a new chat of an agent starts with (the person's defaults, Remote Control's own default). */
  startOptions(provider: ProviderId): SessionOptions;
  /**
   * The model and effort a new chat starts with on `accountId`, as `session.create` fills them: the ones named, else
   * the person's defaults, else (effort) the model's default level on that account; model '' is the agent's own.
   * `cwd` undefined: a chat with a folder of its own.
   */
  startChoice(provider: ProviderId, accountId: string, cwd: string | undefined, model?: string, effort?: Effort): { model: string; effort?: Effort };
  /** Whether a Codex chat would run the Codex app's browser and computer use (its plugin is installed). */
  codexComputer(): boolean;
  /** Whether an account bills per token, from its sign-in as Sable holds it now (an API key). */
  perTokenNow(provider: ProviderId, accountId: string): boolean;
  caps(provider: ProviderId, cwd: string): Promise<Capabilities | undefined>;
  /** What a desktop window shows now (the newest report), if any. */
  view(): { chats: string[]; panel?: string | null; settings?: string | null } | undefined;
  /** The folder chats without one go into. */
  chatsRoot(): string;
  log(...args: unknown[]): void;
}

type Result = { ok: boolean; text: string };
/** One chat to start, read and checked. */
interface StartPlan { provider: ProviderId; cwd?: string; chat: boolean; model?: string; mode: string; effort?: Effort; title?: string; message?: string; where: string; caps?: Capabilities; account?: string; options?: SessionOptions }
type Act = Result & { mark?: SelfMark };
/** Whom a call acts for: the person's message it answers (`key`, '' for none), the device it was asked from, and whether another chat's agent began the turn. */
interface Who { key: string; device?: 'phone' | 'web' | 'remote'; agent: boolean; outside?: boolean }

const no = (text: string): Act => ({ ok: false, text });
const MAX_LIST = 50;
const PAGE = 40;
/** A message Sable carries for an agent, so the person reads it whole on the card (and the phone shows it whole). */
export const MESSAGE_MAX = 2_000;
export const MESSAGE_LINES = 24;
/** A card's request in words, whole: a phone shows 4,000 characters of it. */
const CARD_MAX = 3_800;
const TITLE_MAX = 80;
/** Per message of the person's: chats started, messages sent, chats changed by the bulk flags. */
export const MESSAGE_CAPS = { started: 3, sent: 5, changed: 100 } as const;
/** Chats one chat starts in an hour where no person answered a card (no message, or a mode that never asks). */
export const HOUR_STARTS = 6;
/** Text an agent gives Sable that holds what a card cannot show (`holdsHidden`): refused, never stripped. */
const HIDDEN_TEXT = 'It holds characters a card cannot show (format, private-use, unassigned, tag or blank-drawing characters): nothing was done. Write it in plain visible text.';
export const SELF_OFF = 'Changes by agents are off in Settings › General (Let agents use Sable): nothing was changed. Tell the person what to change by hand.';

/** The waiting-message choices as Settings offers them (`STEER_AFTER` in src/features/timeline/steer-wait.ts). */
export const INTERRUPT_CHOICES: Record<string, number> = { now: 1, '10s': 10_000, '30s': 30_000, '2m': 120_000, never: 0 };

/** The settings an agent may change, by its name for them: what each is and the values it takes. */
const SETTINGS: Record<string, { key: keyof AppSettings; what: string; values: readonly (string | boolean)[]; read: (s: AppSettings) => string | boolean; write: (v: string | boolean) => Partial<AppSettings> }> = {
  notifications: { key: 'notifyOnDone', what: 'Notifications', values: [true, false], read: (s) => s.notifyOnDone !== false, write: (v) => ({ notifyOnDone: v === true }) },
  chat_titles: { key: 'chatTitles', what: 'Name chats with a small model', values: [true, false], read: (s) => s.chatTitles !== false, write: (v) => ({ chatTitles: v === true }) },
  reply_first: { key: 'replyFirst', what: 'Reply before working', values: [true, false], read: (s) => s.replyFirst !== false, write: (v) => ({ replyFirst: v === true }) },
  interrupt_waiting: { key: 'steerAfterMs', what: 'Interrupt for a waiting message', values: Object.keys(INTERRUPT_CHOICES), read: (s) => Object.entries(INTERRUPT_CHOICES).find(([, ms]) => ms === (s.steerAfterMs ?? 10_000))?.[0] ?? '10s', write: (v) => ({ steerAfterMs: INTERRUPT_CHOICES[String(v)] }) },
  account_order: { key: 'accountsBy', what: "Order of an agent's accounts (and where a chat moves at a limit)", values: ['useFirst', 'manual'], read: (s) => s.accountsBy ?? 'useFirst', write: (v) => ({ accountsBy: v === 'manual' ? 'manual' : 'useFirst' }) },
  lanes: { key: 'autoLanes', what: 'Lanes (a chat in a busy git folder gets a worktree)', values: [true, false], read: (s) => s.autoLanes === true, write: (v) => ({ autoLanes: v === true }) },
  folder_order: { key: 'folderOrder', what: 'Folder order in the sidebar', values: ['manual', 'recent', 'name'], read: (s) => s.folderOrder ?? 'manual', write: (v) => ({ folderOrder: v as AppSettings['folderOrder'] }) },
};
/** Capability defaults per agent (Settings › Agents): the setting's name for the agent, the option it sets. */
const CAPABILITIES: Record<string, { key: keyof SessionOptions; what: string }> = {
  browser_tab: { key: 'browserTab', what: 'Browser tab' },
  device: { key: 'device', what: 'Android device' },
  remote_control: { key: 'remoteControl', what: 'Remote Control' },
  chrome: { key: 'browser', what: 'Claude in Chrome' },
  computer_use: { key: 'computerUse', what: 'Computer use' },
};
/** The settings an undo may write back (its first key). */
const UNDO_KEYS = new Set<string>(['defaultAccounts', 'sessionOptions', 'backdropConfig', ...Object.values(SETTINGS).map((d) => d.key as string)]);
/** The backdrop's words an agent may name, each checked against its list. */
const BACKDROP_WORDS: Record<'pattern' | 'style' | 'colour', readonly string[]> = { pattern: BACKDROP_PATTERNS, style: ['dither', 'ascii', 'halftone', 'soft'], colour: ['agent', 'mono', 'custom'] };

/**
 * The methods each action calls: a turn asked from a phone or a browser may only do what that device may
 * call. `desktop`: what only the desktop does for the person (the window's own view, muting a chat).
 */
const DESKTOP = 'desktop';
const METHODS: Record<string, readonly string[]> = {
  new: ['session.create', 'session.send'], send: ['session.send'], pin: ['session.update'], unpin: ['session.update'], archive: ['session.update'], unarchive: ['session.update'],
  read: ['session.update'], unread: ['session.update'], mute: ['session.update', DESKTOP], unmute: ['session.update', DESKTOP], rename: ['session.rename'],
  new_project: ['group.create'], rename_project: ['group.rename'], move_folder: ['project.arrange'], order: ['project.arrange'],
  // A chat at work moves "after this turn" (`session.setSwitchDue`), a pick of the same move for later: a
  // device that may move a chat may ask for that too.
  move: ['session.switchAccount'], default: ['app.setSettings'], reset: ['limit.resetInAgent'], continue_at_reset: ['spare.atReset'], spare: ['spare.send'],
  backdrop: ['app.setSettings'], setting: ['app.setSettings'], model: ['session.setModel', 'session.setEffort', 'session.setSpeed'], customize: [DESKTOP],
  open: [DESKTOP], show: [DESKTOP],
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const quote = (t: string) => `"${oneLine(t, 60)}"`;
/** A chat's or project's name as the person reads it (a card, a step's line, a notice): in typographic quotes. */
const named = (t: string) => `“${oneLine(t, 60)}”`;
const norm = (p: string) => path.resolve(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const strs = (v: unknown, max = MAX_LIST): string[] | string => {
  const list = Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? [v] : [];
  if (list.length > max) return `At most ${max} at once.`;
  return [...new Set(list.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean))];
};
const ago = (ms: number) => {
  const m = Math.round(Math.max(0, ms) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
};
const same = (x: unknown, y: unknown) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
const getIn = (o: unknown, at: readonly string[]): unknown => at.reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), o);
/** `o` with the value at `at` set (or removed when `has` is false), as a new object. */
function setIn(o: unknown, at: readonly string[], has: boolean, value: unknown): unknown {
  const base: Record<string, unknown> = o && typeof o === 'object' && !Array.isArray(o) ? { ...(o as Record<string, unknown>) } : {};
  const [k, ...rest] = at;
  if (!rest.length) {
    if (has) base[k] = value;
    else delete base[k];
    return base;
  }
  base[k] = setIn(base[k], rest, has, value);
  return base;
}
/** An undo call that writes one setting back as it was (removed when it was not set). */
const settingBack = (at: string[], prev: unknown): SelfCall => ({ method: 'app.setSettings', params: prev === undefined ? { path: at } : { path: at, value: prev } });

/** A mode that never asks (Bypass, Full access, Allow all). */
export function neverAsks(mode: string | undefined, caps?: Capabilities): boolean {
  return caps?.modes.find((m) => m.id === mode)?.tone === 'danger' || allowsEverything(mode) || mode === ALLOW_ALL_MODE;
}

/**
 * A mode that asks before it acts (tone `ask`, or `plan`, which changes nothing): the only modes Sable
 * starts a chat in or carries an agent's message into. Auto modes (Claude Code's classifier, Codex's
 * Auto, which runs commands in the project unasked) and edit modes mostly do not ask; unknown caps tell
 * nothing, so they count as not asking.
 */
export function asksFirst(mode: string | undefined, caps?: Capabilities, provider?: ProviderId): boolean {
  if (!mode || neverAsks(mode, caps)) return false;
  // OpenCode's Build asks only where the person's own OpenCode settings say so (its defaults ask for
  // nothing): only its Plan counts.
  if (provider === 'opencode') return mode === 'plan';
  const tone = caps?.modes.find((m) => m.id === mode)?.tone;
  return tone === 'ask' || tone === 'plan';
}

/**
 * `asksFirst` where the chat's modes may not be read yet (a message that waited in a queue, delivered
 * after a restart): the modes that are known not to ask are refused by their ids.
 */
export function asksFirstKnown(mode: string | undefined, caps: Capabilities | undefined, provider: ProviderId): boolean {
  if (caps?.modes.length) return asksFirst(mode, caps, provider);
  return !!mode && !neverAsks(mode) && !['auto', 'acceptEdits'].includes(mode) && (provider !== 'opencode' || mode === 'plan');
}

/** A chat's state in the sidebar's words: what it does, else waiting, failed or at rest. `own`: the caller's chat, whose running step it may hear; another chat's never. */
export function chatState(s: SessionMeta, own = false): string {
  const work = workLabel(own ? s : { ...s, trackedTitle: undefined });
  if (s.status === 'running' || s.status === 'starting') return `working${own && s.activity ? `: ${oneLine(s.activity, 60)}` : ''}${work ? ` (${work})` : ''}`;
  if (s.status === 'awaiting') return 'waiting for the person';
  if (work) return work;
  if (s.limitWait) return 'waiting on a limit';
  if (s.status === 'error') return 'failed';
  return 'at rest';
}

/** A chat's state as a card says it to the person: plain words ("idle", never Sable's own "at rest"). */
export function cardState(s: SessionMeta): string {
  const said = chatState(s);
  return said === 'at rest' ? 'idle' : said;
}

export class SelfControl {
  /** What has been done for the newest message of the person's in each chat (`MESSAGE_CAPS`), by chat id. */
  private counts = new Map<string, { started: number; sent: number; changed: number; renamed: Set<string> }>();
  /** When each chat started a chat no person answered a card for (`HOUR_STARTS`). */
  private free = new Map<string, number[]>();

  constructor(private host: SelfHost) {}

  /** One call of a tool. `stepId`: the call's own step, as the agent's own runtime names it. */
  async run(rt: SessionRuntime, tool: SelfTool, args: unknown, stepId?: string, signal?: AbortSignal): Promise<Result> {
    try {
      if (rt.meta.custom) return no('The Customize chat has none of these tools.');
      const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
      if (tool === 'sable_read') return { ok: true, text: await this.read(rt, a) };
      // A delegated child or a check only reads, whatever reached the tool.
      if (!selfToolsFor(rt.meta)) return no('A sub-agent or a check only reads Sable (sable_read). Nothing was changed.');
      if (this.host.settings().selfControl === false) return no(SELF_OFF);
      // A call that names no step of its own could be anyone's: it changes nothing.
      const step = stepId ? await this.findStep(rt, stepId) : undefined;
      if (!step) return no('Sable could not tell which step asked: nothing was changed.');
      // A sub-agent's call stands under its parent's step: it only reads.
      if (step.parentId) return no('A sub-agent only reads Sable (sable_read). Nothing was changed: leave the change to the main agent.');
      const action = str(a.action);
      if (!(action in METHODS)) return no(`Unknown action${action ? ` "${oneLine(action, 30)}"` : ''}: see the tool's description.`);
      // Plan mode changes nothing: only what the window shows may change.
      const planning = rt.caps?.modes.find((m) => m.id === rt.workMode)?.tone === 'plan' || rt.workMode === 'plan';
      if (planning && action !== 'open' && action !== 'show') return no(`This chat runs in ${this.modeName(rt.workMode, rt.caps)}, where Sable changes nothing. Ask again once the person leaves that mode.`);
      const who = this.who(rt, step);
      if (who.outside) return no('This turn was not begun by a message sent in Sable (Remote Control, the agent\'s own wake-up, or a start Sable cannot name): it only reads for it. The person asks again in Sable.');
      // A message from outside Sable (Remote Control in the Claude app or on claude.ai) is not known to be the person's: it only reads.
      if (who.device === 'remote') return no('This turn began with a message that came from outside Sable (Remote Control), which Sable cannot tell is the person\'s: it only reads for it. The person does it in Sable.');
      if (who.device) {
        const allowed: readonly string[] = who.device === 'web' ? WEB_METHODS : PHONE_METHODS;
        if (!METHODS[action].every((m) => allowed.includes(m)))
          return no(who.agent
            ? "This turn began with another chat's agent's message, which never carries the desktop's rights: Sable does not do that for it. The person does it at the desktop."
            : `This turn was asked from the ${who.device === 'web' ? 'browser' : 'phone'}, where Sable does not do that: the person does it at the desktop.`);
      }
      const r = await this.act(rt, tool, action, a, step, who, signal);
      if (r.mark) rt.patch<ToolItem>(step.id, { self: { ...r.mark, at: Date.now(), madeIn: rt.id } });
      return { ok: r.ok, text: r.text };
    } catch (err) {
      this.host.log('self tool failed', err);
      return no(`It failed: ${(err as Error)?.message ?? String(err)}`);
    }
  }

  /**
   * Puts back what a step changed (`ToolItem.self.undo`), once, from the bridge's own copy of the step:
   * only in the chat that made it, within a day, and only while everything it changed still stands as
   * it left it (`expect`); else nothing is put back.
   */
  async undo(rt: SessionRuntime, itemId: string): Promise<{ ok: boolean; error?: string }> {
    const step = rt.get<ToolItem>(itemId);
    const mark = step?.type === 'tool' && selfToolOf(step.name) ? step.self : undefined;
    if (!mark?.undo?.length) return { ok: false, error: 'There is nothing to undo here.' };
    if (mark.undone) return { ok: false, error: 'It was undone already.' };
    if (mark.madeIn && mark.madeIn !== rt.id) return { ok: false, error: 'This step came from another chat: nothing is undone from a copy.' };
    if (mark.at && Date.now() - mark.at >= SELF_UNDO_MS) return { ok: false, error: 'Undo is kept for a day: change it back by hand.' };
    for (const c of mark.undo) if (!(SELF_UNDO_METHODS as readonly string[]).includes(c.method)) return { ok: false, error: 'There is nothing to undo here.' };
    for (const e of mark.expect ?? []) if (!same(this.current(e), e.kind === 'group' ? e.name : e.value)) return { ok: false, error: 'It changed since: nothing was undone. Change it back by hand.' };
    rt.patch<ToolItem>(itemId, { self: { ...mark, undone: true } });
    try {
      const settings = mark.undo.filter((c) => c.method === 'app.setSettings');
      let wrote = false;
      for (const c of mark.undo) {
        if (c.method === 'app.setSettings') {
          // Every setting the step changed goes back in one write, field by field over what holds now.
          if (!wrote) await this.settingsBack(settings);
          wrote = true;
          continue;
        }
        if (c.method === 'session.rename') {
          const { sessionId, title, titleSource } = c.params as { sessionId: string; title: string; titleSource?: 'auto' | 'user' };
          await this.host.call('session.rename', { sessionId, title });
          // A title Sable named is named again by Sable later (`session.rename` makes it the person's).
          if (titleSource !== 'user') this.host.runtime(sessionId)?.update({ titleSource: titleSource ?? 'auto' });
          continue;
        }
        if (c.method === 'project.arrange') {
          await this.arrangeBack(c.params);
          continue;
        }
        await this.host.call(c.method, c.params as never);
      }
      return { ok: true };
    } catch (err) {
      rt.patch<ToolItem>(itemId, { self: { ...mark, undone: false } });
      return { ok: false, error: `It could not be undone: ${(err as Error)?.message ?? err}` };
    }
  }

  private async settingsBack(calls: SelfCall[]) {
    const st = this.host.settings() as unknown as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    for (const c of calls) {
      const p = c.params as { path?: unknown; value?: unknown };
      const at = Array.isArray(p.path) && p.path.every((k) => typeof k === 'string') ? (p.path as string[]) : undefined;
      if (!at?.length || !UNDO_KEYS.has(at[0])) throw new Error('That setting is not one Sable changes.');
      const top = at[0];
      const cur = top in patch ? patch[top] : st[top];
      patch[top] = at.length === 1 ? ('value' in p ? p.value : undefined) : setIn(cur, at.slice(1), 'value' in p, p.value);
    }
    await this.host.call('app.setSettings', { patch: patch as Partial<AppSettings> });
  }

  /** The undo call that puts a folder back where it stood in `before`: into its project at its place, or loose after the entry it followed. */
  private placeIn(before: { top: string[]; inside: Record<string, string[]> }, folder: string): SelfCall {
    for (const [group, list] of Object.entries(before.inside)) {
      const at = list.findIndex((x) => norm(x) === norm(folder));
      if (at >= 0) return { method: 'project.arrange', params: { into: { path: folder, group, at } } };
    }
    const at = before.top.findIndex((x) => norm(x) === norm(folder));
    return { method: 'project.arrange', params: { loose: { path: folder, after: at > 0 ? before.top[at - 1] : null } } };
  }

  /** An arrangement's undo, worked out over the sidebar as it is now (nothing the person added since is moved or brought back). */
  private async arrangeBack(params: Record<string, unknown>) {
    const now = this.arrangement();
    const known = (k: string) => now.top.includes(k) || Object.values(now.inside).some((l) => l.includes(k));
    if (Array.isArray(params.reorder)) {
      const top = (params.reorder as unknown[]).filter((k): k is string => typeof k === 'string' && now.top.includes(k));
      return void (await this.host.call('project.arrange', { top }));
    }
    const into = params.into as { path?: string; group?: string; at?: number } | undefined;
    if (into?.path && into.group) {
      if (!known(into.path) || !this.host.groups().some((g) => g.id === into.group)) return;
      const list = (now.inside[into.group] ?? []).filter((x) => norm(x) !== norm(into.path!));
      list.splice(Math.min(Math.max(0, into.at ?? list.length), list.length), 0, into.path);
      return void (await this.host.call('project.arrange', { inside: { [into.group]: list } }));
    }
    const loose = params.loose as { path?: string; after?: string | null } | undefined;
    if (loose?.path) {
      if (!known(loose.path)) return;
      const top = now.top.filter((x) => norm(x) !== norm(loose.path!));
      const at = loose.after ? top.indexOf(loose.after) + 1 : 0;
      top.splice(at, 0, loose.path);
      return void (await this.host.call('project.arrange', { top }));
    }
    await this.host.call('project.arrange', params as RpcMethods['project.arrange']['params']);
  }

  /** What one thing a change left reads now. */
  private current(e: SelfExpect): unknown {
    if (e.kind === 'meta') {
      const s = this.host.sessions().find((x) => x.id === e.sessionId);
      const v = s?.[e.field];
      return e.field === 'pinned' || e.field === 'archived' || e.field === 'unread' || e.field === 'muted' ? !!v : v;
    }
    if (e.kind === 'setting') return getIn(this.host.settings(), e.path);
    if (e.kind === 'arrange') return this.arrangement();
    if (e.kind === 'folders') return this.arrangement().inside[e.id] ?? null;
    if (e.kind === 'folder') return this.host.projects().find((x) => !x.hidden && norm(x.path) === norm(e.path))?.group ?? null;
    if (e.kind === 'top') {
      const named = new Set(e.value);
      return this.arrangement().top.filter((k) => named.has(k));
    }
    return this.host.groups().find((g) => g.id === e.id)?.name ?? null;
  }

  private metaExpect(id: string, field: Extract<SelfExpect, { kind: 'meta' }>['field']): SelfExpect {
    return { kind: 'meta', sessionId: id, field, value: this.current({ kind: 'meta', sessionId: id, field, value: null }) };
  }

  private settingExpect(at: string[]): SelfExpect {
    return { kind: 'setting', path: at, value: getIn(this.host.settings(), at) };
  }

  // ── who asked ──

  /** The call's step by its id, waiting a moment for the stream to bring it. */
  private async findStep(rt: SessionRuntime, stepId: string): Promise<ToolItem | undefined> {
    for (let i = 0; i < 30; i++) {
      const it = rt.get<ToolItem>(stepId);
      if (it?.type === 'tool') return it;
      await new Promise((r) => setTimeout(r, 50));
    }
    return undefined;
  }

  /**
   * Whom the call acts for: the newest root message before its step that someone sent (Sable's own texts,
   * the agent's own notifications and an `/until` check pass over), from which device, and whether another
   * chat's agent sent it. A message still on its way (a steer the agent may have read before its receipt)
   * can only narrow that; Remote Control (outside Sable) narrows to reading. The caps count per the newest
   * message the person sent from Sable itself (`key`): never one of an agent's or from outside.
   */
  private who(rt: SessionRuntime, step: ToolItem): Who {
    const at = rt.items.indexOf(step);
    const RANK = { phone: 1, web: 2, remote: 3 } as const;
    let device: Who['device'];
    let agent = false;
    let decided = false;
    const narrow = (d: Who['device']) => {
      if (d && (!device || RANK[d] > RANK[device])) device = d;
    };
    // A turn the agent began by itself (a wake-up after a Stop, a task notification, a scheduled wake, a
    // turn from elsewhere), marked when it began (`SessionRuntime.turnFor`): it acts never.
    if (rt.turnActive && rt.turnFor === 'agent') return { key: '', agent, outside: true };
    // A carry-on Sable began for a person's message (after a limit) acts for that message.
    const owner = rt.turnActive && rt.turnFor && rt.turnFor !== 'agent' ? rt.get<UserItem>(rt.turnFor) : undefined;
    let untilRound = false;
    let ownerUsed = false;
    for (let i = (at < 0 ? rt.items.length : at) - 1; i >= 0; i--) {
      const it = rt.items[i];
      // A turn's end (a cut, a Stop) before any message sent in Sable: this turn was not begun from Sable
      // (Remote Control, the agent's own wake-up, a start nobody can name), and it only reads. Two
      // exceptions: an `/until` round (the check's message began it) acts for the person's message the loop
      // serves, before the rounds; and a carry-on acts for the message whose turn it carries on.
      if (!decided && !it.parentId && (it.type === 'turn' || (it.type === 'notice' && (it.early || it.variant === 'interrupted')))) {
        if (untilRound) {
          untilRound = false;
          continue;
        }
        if (owner?.type === 'user' && !ownerUsed) {
          const o = rt.items.indexOf(owner);
          if (o >= 0 && o < i) {
            ownerUsed = true;
            i = o + 1;
            continue;
          }
        }
        return { key: '', ...(device ? { device } : {}), agent, outside: true };
      }
      if (it.type !== 'user' || it.parentId) continue;
      const u = it as UserItem;
      if (u.until) {
        if (!decided) untilRound = true;
        continue;
      }
      if (!u.phoneSender && syntheticOf(u)) continue;
      const from = u.phoneSender ? undefined : agentOrigin(u.text);
      const d: Who['device'] = u.phoneSender ? (u.phoneSender.kind === 'web' ? 'web' : 'phone') : u.remote ? 'remote' : from ? (from.device === 'web' ? 'web' : 'phone') : undefined;
      if (u.state === 'queued') {
        if (!decided) {
          narrow(d);
          agent ||= !!from;
        }
        continue;
      }
      if (!decided) {
        decided = true;
        narrow(d);
        agent ||= !!from;
      }
      if (!from && !u.remote) return { key: u.id, ...(device ? { device } : {}), agent };
    }
    return { key: '', ...(device ? { device } : {}), agent, ...(decided ? {} : { outside: true }) };
  }

  /** The device a message an agent sends says its turn was asked from. */
  private relay(who: Who): 'phone' | 'web' | undefined {
    return who.device === 'remote' ? 'phone' : who.device;
  }

  private tally(rt: SessionRuntime, who: Who) {
    const key = `${rt.id}:${who.key}`;
    let c = this.counts.get(key);
    if (!c) {
      this.counts.set(key, (c = { started: 0, sent: 0, changed: 0, renamed: new Set() }));
      if (this.counts.size > 2000) this.counts.delete(this.counts.keys().next().value!);
    }
    return c;
  }

  /** Counts starts, sends or changes for the person's message; false past the cap. */
  private take(rt: SessionRuntime, who: Who, what: 'started' | 'sent' | 'changed', n = 1): boolean {
    const c = this.tally(rt, who);
    if (c[what] + n > MESSAGE_CAPS[what]) return false;
    c[what] += n;
    return true;
  }

  private giveBack(rt: SessionRuntime, who: Who, what: 'started' | 'sent' | 'changed', n = 1) {
    const c = this.tally(rt, who);
    c[what] = Math.max(0, c[what] - n);
  }

  /** Counts chats started with no person's answer on a card; false past `HOUR_STARTS` in the last hour. */
  private takeFree(rt: SessionRuntime, n: number): boolean {
    const now = Date.now();
    const list = (this.free.get(rt.id) ?? []).filter((t) => now - t < 3_600_000);
    if (list.length + n > HOUR_STARTS) {
      this.free.set(rt.id, list);
      return false;
    }
    for (let i = 0; i < n; i++) list.push(now);
    this.free.set(rt.id, list);
    return true;
  }

  private giveFree(rt: SessionRuntime, n: number) {
    this.free.get(rt.id)?.splice(-n, n);
  }

  private atOnce(rt: SessionRuntime): boolean {
    return rt.answersAtOnce(neverAsks(rt.workMode, rt.caps));
  }

  /** Sable's own card for a request that needs the person; in a mode that never asks, answered as every ask is. */
  private async ask(rt: SessionRuntime, step: ToolItem, title: string, allow: string, ask: SelfAsk, signal?: AbortSignal): Promise<{ yes: boolean; said?: string }> {
    if (this.atOnce(rt)) return { yes: true };
    rt.patch<ToolItem>(step.id, { status: 'awaiting' });
    const answer = await rt.requestPermission(
      { itemId: step.id, toolName: step.name, kind: 'other', title, description: cardWords(ask), detail: { selfAsk: ask }, options: [{ id: 'allow', label: allow, tone: 'allow' }, { id: 'deny', label: 'Deny', hint: 'Tell the agent what to do instead', tone: 'deny' }], allowFeedback: true },
      signal,
    );
    if (rt.get<ToolItem>(step.id)?.status === 'awaiting') rt.patch<ToolItem>(step.id, { status: 'running' });
    if (!answer || answer.optionId !== 'allow') return { yes: false, said: answer?.message ? oneLine(answer.message, 300) : undefined };
    return { yes: true };
  }

  /** The sending chat's title as its message's origin line names it: one plain line, or why not (a title that holds what a card cannot show). */
  private sender(rt: SessionRuntime): { title: string } | string {
    if (holdsHidden(rt.meta.title)) return "This chat's own title holds characters a card cannot show, and it would name this chat to the other agent: nothing was sent. Ask the person to rename this chat.";
    return { title: oneLine(rt.meta.title, 60) };
  }

  /** A message the agent gives Sable to carry: cleaned, never a command, short enough to read whole. */
  private message(v: unknown): { text: string } | string {
    if (typeof v === 'string' && holdsHidden(v)) return HIDDEN_TEXT;
    const text = typeof v === 'string' ? cleanText(v) : '';
    if (!text) return 'The message is empty.';
    if (/^[/!]/.test(text)) return 'A message from an agent never starts with / or ! (the agent there would take it as a command): reword it.';
    // The tags Sable and the agents' harnesses wrap their own texts in (a system reminder, a task notification): the agent there would read them as the harness's words.
    for (const m of text.matchAll(/<\s*\/?\s*([a-z][\w-]*)/gi)) if (SYNTHETIC_TAGS.has(m[1].toLowerCase())) return `A message from an agent never holds the tag <${m[1].toLowerCase()}> (the agent there would read it as its harness's words): reword it.`;
    if (text.length > MESSAGE_MAX || text.split('\n').length > MESSAGE_LINES) return `A message Sable carries for an agent is at most ${MESSAGE_LINES} lines and ${MESSAGE_MAX} characters, so the person reads it whole: shorten it, or leave it for the person to send.`;
    return { text };
  }

  // ── names ──

  private agentName(id: ProviderId): string {
    return this.host.agents().find((a) => a.id === id)?.name ?? id;
  }

  /** An account as the agent is told it: its label, or "Account 2" for a label that is an email. */
  private accountName(list: SelfAccount[], id: string | undefined): string {
    const i = list.findIndex((a) => a.id === (id ?? DEFAULT_ACCOUNT));
    if (i < 0) return 'another account';
    return labelWord(list[i].label) ?? `Account ${i + 1}`;
  }

  private findAccount(list: SelfAccount[], want: string): SelfAccount | undefined {
    const w = want.trim().toLowerCase();
    if (!w) return undefined;
    return list.find((a) => a.id === want.trim()) ?? list.find((a, i) => (labelWord(a.label) ?? `Account ${i + 1}`).toLowerCase() === w);
  }

  private chat(id: unknown): SessionMeta | undefined {
    const want = str(id);
    return want ? this.host.sessions().find((s) => s.id === want) : undefined;
  }

  private folderOf(s: SessionMeta): string {
    if (s.chat) return 'Chats';
    if (s.lane) return `${this.folderName(s.lane.folder)} (lane ${oneLine(s.lane.branch, 40)})`;
    return this.folderName(s.cwd);
  }

  private folderName(dir: string): string {
    const p = this.host.projects().find((x) => !x.hidden && norm(x.path) === norm(dir));
    return p ? `${oneLine(p.name, 60)} (${p.path})` : 'a folder not in the sidebar';
  }

  /** Where a chat is, as a card names it to the person: the folder's name, with its path only when another folder has the same name. */
  private cardFolder(s: SessionMeta): string {
    if (s.chat) return 'Chats';
    const dir = s.lane ? s.lane.folder : s.cwd;
    const p = this.host.projects().find((x) => norm(x.path) === norm(dir));
    const twin = p && this.host.projects().some((x) => x !== p && !x.hidden && x.name.toLowerCase() === p.name.toLowerCase());
    const name = p ? (twin ? `${oneLine(p.name, 60)} (${p.path})` : oneLine(p.name, 60)) : dir;
    return s.lane ? `${name}, lane ${oneLine(s.lane.branch, 40)}` : name;
  }

  private modeName(mode: string | undefined, caps?: Capabilities): string {
    return caps?.modes.find((m) => m.id === mode)?.name ?? oneLine(mode ?? 'its mode', 30);
  }

  /** A folder the sidebar shows, by its path: a project's folder or the folder of a chat that is not archived. */
  private knownFolder(want: string): string | undefined {
    if (!want) return undefined;
    const n = norm(want);
    const p = this.host.projects().find((x) => !x.hidden && norm(x.path) === n);
    if (p) return p.path;
    return this.host.sessions().find((s) => !s.chat && !s.lane && !s.custom && !s.archived && norm(s.cwd) === n)?.cwd;
  }

  private group(want: string): FolderGroup | undefined {
    const id = want.startsWith('group:') ? want.slice(6) : want;
    return this.host.groups().find((g) => g.id === id) ?? this.host.groups().find((g) => g.name.toLowerCase() === want.toLowerCase());
  }

  /** The sidebar's top entries in order and each project's folders in order: what `project.arrange` takes, to put it back. */
  private arrangement(): { top: string[]; inside: Record<string, string[]> } {
    const projects = this.host.projects().filter((p) => !p.hidden);
    const groups = this.host.groups();
    const order = this.host.chatsOrder();
    const top = [
      ...projects.filter((p) => !p.group || !groups.some((g) => g.id === p.group)).map((p) => ({ key: p.path, order: p.order })),
      ...groups.map((g) => ({ key: `group:${g.id}`, order: g.order })),
      ...(typeof order === 'number' ? [{ key: 'chats', order }] : []),
    ].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
    const inside: Record<string, string[]> = {};
    for (const g of groups) inside[g.id] = projects.filter((p) => p.group === g.id).sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity)).map((p) => p.path);
    return { top: top.map((e) => e.key), inside };
  }

  // ── reading ──

  private async read(rt: SessionRuntime, a: Record<string, unknown>): Promise<string> {
    const about = str(a.about) || 'chat';
    if (about === 'chats') return await this.readChats(rt, a);
    if (about === 'accounts') return this.readAccounts(rt);
    if (about === 'settings') return this.readSettings(rt);
    const other = a.chat !== undefined ? this.chat(a.chat) : undefined;
    if (a.chat !== undefined && (!other || other.custom)) return 'No chat has that id: read about "chats" for the ids.';
    return this.readChat(rt, other && other.id !== rt.id ? other : undefined);
  }

  private async readChat(rt: SessionRuntime, other?: SessionMeta): Promise<string> {
    const s = other ?? rt.meta;
    const accounts = await this.host.accounts(s.provider);
    const caps = other ? this.host.runtime(s.id)?.caps : rt.caps;
    const model = caps?.models.find((m) => m.id === s.model || m.resolved === s.model);
    const mode = caps?.modes.find((m) => m.id === s.mode);
    const o = s.options ?? {};
    const lines = [
      `${other ? 'Chat' : 'This chat'}: ${quote(s.title)} (id ${s.id})`,
      `Agent: ${this.agentName(s.provider)}. Model: ${model ? `${model.name} (${model.id})` : s.model || 'the default'}. Effort: ${s.effort ?? 'default'}. Speed: ${s.speed ?? 'standard'}. Mode: ${mode ? `${mode.name} (${mode.id})` : s.mode}.`,
      `Account: ${this.accountName(accounts, s.accountId)}${accounts.length > 1 ? ` (of ${accounts.length})` : ''}.${s.switchDue?.kind === 'account' ? ` Moves to ${this.accountName(accounts, s.switchDue.accountId)} ${s.switchDue.held ? `${heldWhen(s.switchDue.held, Date.now())} (held by Sable, no wake-up needed)` : 'after this turn'}.` : ''}`,
      `Folder: ${this.folderOf(s)}.`,
      `Status: ${chatState(s, !other)}.${s.pinned ? ' Pinned.' : ''}${s.archived ? ' Archived.' : ''}${s.unread ? ' Unread.' : ''}${s.muted ? ' Muted.' : ''}`,
      `Capabilities: Browser tab ${o.browserTab === false ? 'off' : 'on'}, Android device ${o.device ? 'on' : o.device === false ? 'off' : 'when found'}, Remote Control ${o.remoteControl === false ? 'off' : 'on'}${s.provider === 'claude' ? `, Claude in Chrome ${o.browser ? 'on' : 'off'}` : ''}.`,
    ];
    if (!other) {
      const v = this.host.view();
      if (!v) lines.push('The window: no desktop window is open.');
      else {
        const shown = v.chats.includes(rt.id) ? 'on screen' : 'not on screen';
        lines.push(`The window: this chat is ${shown}; side panel ${v.chats.includes(rt.id) && v.panel ? `open on ${v.panel}` : 'closed'}; Settings ${v.settings ? `open on ${v.settings}` : 'closed'}.`);
      }
      if (this.host.settings().selfControl === false) lines.push('Changes by agents are off (Settings › General › Let agents use Sable): only sable_read works.');
    }
    return lines.join('\n');
  }

  private async readChats(rt: SessionRuntime, a: Record<string, unknown>): Promise<string> {
    const archived = a.archived === true;
    const q = str(a.query).toLowerCase().slice(0, 80);
    const offset = Math.max(0, Math.min(100_000, Math.floor(Number(a.offset) || 0)));
    const all = this.host.sessions().filter((s) => !s.custom && !s.race && !!s.archived === archived && (!q || s.title.toLowerCase().includes(q)));
    all.sort((x, y) => Number(!!y.pinned) - Number(!!x.pinned) || y.updatedAt - x.updatedAt);
    const page = all.slice(offset, offset + PAGE);
    const now = Date.now();
    const lines: string[] = [];
    if (offset === 0 && !q) {
      const { top, inside } = this.arrangement();
      const groups = this.host.groups();
      lines.push(`Sidebar, top entries in order (folder order: ${this.host.settings().folderOrder ?? 'manual'}):`);
      for (const key of top) {
        if (key === 'chats') lines.push('- chats: the chats without a folder');
        else if (key.startsWith('group:')) {
          const g = groups.find((x) => x.id === key.slice(6));
          if (g) lines.push(`- project ${quote(g.name)} (id ${g.id}): ${inside[g.id]?.length ? inside[g.id].map((p) => this.folderName(p)).join('; ') : 'no folders'}`);
        } else lines.push(`- folder ${this.folderName(key)}${this.host.projects().find((p) => p.path === key)?.pinned ? ', pinned' : ''}`);
      }
      lines.push('');
    }
    if (!all.length) {
      lines.push(archived ? 'No archived chats.' : q ? 'No chat title holds those words.' : 'No chats.');
      return lines.join('\n');
    }
    lines.push(`${archived ? 'Archived chats' : 'Chats'} ${offset + 1} to ${offset + page.length} of ${all.length}, pinned first, then the newest${q ? `, titles with "${q}"` : ''}:`);
    const names = new Map<ProviderId, SelfAccount[]>();
    for (const p of new Set(page.filter((s) => s.accountId && s.accountId !== DEFAULT_ACCOUNT).map((s) => s.provider))) names.set(p, await this.host.accounts(p));
    for (const s of page) {
      const flags = [s.pinned && 'pinned', s.unread && 'unread', s.muted && 'muted', s.archived && 'archived'].filter(Boolean).join(', ');
      lines.push(`- ${s.id} ${quote(s.title)} · ${this.agentName(s.provider)} · ${this.folderOf(s)} · ${chatState(s, s.id === rt.id)}${flags ? ` · ${flags}` : ''}${s.accountId && s.accountId !== DEFAULT_ACCOUNT ? ` · account ${names.get(s.provider) ? this.accountName(names.get(s.provider)!, s.accountId) : s.accountId}` : ''} · ${ago(now - s.updatedAt)}`);
    }
    if (offset + page.length < all.length) lines.push(`More: offset ${offset + page.length}.`);
    return lines.join('\n');
  }

  /** Every agent's accounts in the order Sable uses them, with plan and each window. */
  private async readAccounts(rt: SessionRuntime): Promise<string> {
    const now = Date.now();
    const lines = [`Now: ${new Date(now).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })} local time. A percent is the share of a window already used. Accounts are listed in the order Sable uses them (${this.host.settings().accountsBy === 'manual' ? "the person's own order" : 'use first: the one whose unused week ends soonest first'}).`];
    for (const agent of this.host.agents().filter((x) => x.installed)) {
      const list = await this.host.accounts(agent.id);
      const ordered = this.host.settings().accountsBy === 'manual' ? list : useFirst(list.map((x) => ({ id: x.id, signedIn: x.signedIn, planLimits: x.planLimits, limits: x.limits })), now).map((r) => list.find((x) => x.id === r.id)!);
      const def = this.host.defaultAccount(agent.id);
      lines.push('', `${agent.name}${agent.reset ? ` (a limit reset opens in its own dialog: sable_accounts reset)` : ''}:`);
      for (const acc of ordered) {
        const marks = [rt.meta.provider === agent.id && (rt.meta.accountId ?? DEFAULT_ACCOUNT) === acc.id && 'this chat', def === acc.id && 'new chats start here'].filter(Boolean).join(', ');
        const rank = (l: RateLimit) => (isSessionWindow(l) ? 0 : isAllModelsWeekly(l) ? 1 : 2);
        const windows = acc.signedIn ? [...acc.limits].sort((x, y) => rank(x) - rank(y)).map((l) => windowLine(l, now, false)).join('; ') : '';
        const state = !acc.signedIn ? 'not signed in' : acc.perToken ? 'an API key, billed per token (chats are not moved there)' : windows || 'no plan windows known';
        lines.push(`- ${this.accountName(list, acc.id)} (id ${acc.id})${acc.plan ? `, ${oneLine(acc.plan, 30)}` : ''}${marks ? ` [${marks}]` : ''}: ${state}`);
      }
    }
    return lines.join('\n');
  }

  private async readSettings(rt: SessionRuntime): Promise<string> {
    const st = this.host.settings();
    const b = st.backdropConfig;
    const lines = [`Changes by agents: ${st.selfControl === false ? 'off (only sable_read works)' : 'on'}.`, '', 'Settings (sable_app setting):'];
    for (const [name, def] of Object.entries(SETTINGS)) lines.push(`- ${name}: ${String(def.read(st))} (${def.values.map(String).join(' or ')}). ${def.what}.`);
    for (const [name, def] of Object.entries(CAPABILITIES)) {
      const per = this.host.agents().filter((x) => x.installed && x.id !== 'opencode').map((x) => `${x.id} ${st.sessionOptions?.[x.id]?.[def.key] === false ? 'off' : st.sessionOptions?.[x.id]?.[def.key] ? 'on' : 'default'}`);
      lines.push(`- ${name} (with agent): ${per.join(', ')}. ${def.what} for new chats of that agent.`);
    }
    lines.push('', `Backdrop (sable_app backdrop): ${b.source === 'off' ? 'off' : `${b.source === 'image' ? 'a picture' : b.pattern}, style ${b.style}, colour ${b.colour}${b.colour === 'custom' ? ` (hue ${b.hue}, saturation ${b.saturation})` : ''}, amount ${b.amount}, chat_amount ${b.sessionAmount}, speed ${b.speed}, detail ${b.detail}, angle ${b.angle}, reach ${b.reach}, focus ${b.focus.x},${b.focus.y}, react ${b.react ? 'on' : 'off'}`}. Presets: ${BACKDROP_PRESETS.map((p) => p.name).join(', ')}.`);
    const caps = rt.caps;
    const models = caps?.models.filter((m) => m.picker !== false).slice(0, 30) ?? [];
    lines.push('', `This chat's model (sable_app model): ${models.length ? models.map((m) => `${m.name} (${m.id})${m.efforts?.length ? ` efforts ${m.efforts.join('/')}` : ''}${m.speeds?.length ? ` speeds standard/${m.speeds.map((x) => x.id).join('/')}` : ''}`).join('; ') : 'the list is not known yet'}. A speed above standard asks the person.`);
    const modes = caps?.modes.filter((m) => asksFirst(m.id, caps, rt.meta.provider)) ?? [];
    if (modes.length) lines.push(`Modes a new ${this.agentName(rt.meta.provider)} chat may start in, and modes a chat must be in for a message from you: ${modes.map((m) => `${m.name} (${m.id})`).join(', ')}.`);
    lines.push('', `Side panel tabs (sable_app show panel): ${PANEL_TABS.join(', ')}. Settings pages (show settings): ${SETTINGS_PAGES.join(', ')}.`);
    return lines.join('\n');
  }

  // ── acting ──

  private act(rt: SessionRuntime, tool: SelfTool, action: string, a: Record<string, unknown>, step: ToolItem, who: Who, signal?: AbortSignal): Promise<Act> {
    const ok = (tool === 'sable_chats' && ['open', 'new', 'send', 'pin', 'unpin', 'rename', 'archive', 'unarchive', 'read', 'unread', 'mute', 'unmute', 'new_project', 'rename_project', 'move_folder', 'order'].includes(action))
      || (tool === 'sable_accounts' && ['move', 'default', 'reset', 'continue_at_reset', 'spare'].includes(action))
      || (tool === 'sable_app' && ['backdrop', 'setting', 'model', 'show', 'customize'].includes(action));
    if (!ok) return Promise.resolve(no(`${tool} has no action "${oneLine(action, 30)}".`));
    switch (action) {
      case 'open': return this.open(a);
      case 'new': return this.start(rt, a, step, who, signal);
      case 'send': return this.send(rt, a, step, who, signal);
      case 'pin': case 'unpin': case 'archive': case 'unarchive': case 'read': case 'unread': case 'mute': case 'unmute': return this.flag(rt, who, action, a);
      case 'rename': return this.rename(rt, who, a);
      case 'new_project': return this.newProject(a);
      case 'rename_project': return this.renameProject(a);
      case 'move_folder': return this.moveFolder(a);
      case 'order': return this.order(a);
      case 'move': return this.move(rt, a, step, signal);
      case 'default': return this.setDefault(rt, a);
      case 'reset': return this.reset(rt, a);
      case 'continue_at_reset': return this.atReset(rt, a);
      case 'spare': return this.spare(rt, a, step, who, signal);
      case 'backdrop': return this.backdrop(a);
      case 'setting': return this.setting(a);
      case 'model': return this.model(rt, a, step, signal);
      case 'show': return this.show(rt, a);
      default: return this.customize();
    }
  }

  private show1(show: AppShow) {
    this.host.emit({ type: 'app.show', show });
  }

  private async open(a: Record<string, unknown>): Promise<Act> {
    const s = this.chat(a.chat);
    if (!s || s.custom) return no('No chat has that id: read about "chats" for the ids.');
    this.show1({ kind: 'chat', sessionId: s.id });
    return { ok: true, text: `Opened ${quote(s.title)} on screen.`, mark: { change: `Opened ${named(s.title)}`, icon: 'chat', chat: s.id } };
  }

  /** One chat to start, read and checked: its agent, folder, model, mode, effort, title and first message. */
  private async plan(a: Record<string, unknown>): Promise<StartPlan | string> {
    const agents = this.host.agents().filter((x) => x.installed);
    const provider = (str(a.agent) || this.host.settings().defaultProvider) as ProviderId;
    if (!AGENT_NAMES.includes(provider as never) || !agents.some((x) => x.id === provider)) return `${oneLine(str(a.agent), 30) || 'That agent'} is not installed here: ${agents.map((x) => x.id).join(', ')}.`;
    const want = str(a.folder);
    const chat = !want || want.toLowerCase() === 'none';
    const cwd = chat ? undefined : this.knownFolder(want);
    if (!chat && !cwd) return `${quote(want)} is not a folder in the sidebar: give its path from sable_read chats, or "none" for a chat of its own.`;
    const caps = await this.host.caps(provider, cwd ?? this.host.chatsRoot()).catch(() => undefined);
    if (!caps?.modes.length) return `Sable cannot read ${this.agentName(provider)}'s modes now, so it cannot start a chat that surely asks first.`;
    let model: string | undefined;
    if (str(a.model)) {
      const m = findModel(caps.models, str(a.model));
      if (!m) return `${this.agentName(provider)} has no model ${quote(str(a.model))}${caps.models.length ? `: ${caps.models.slice(0, 12).map((x) => x.id).join(', ')}` : ''}.`;
      model = m.id;
    }
    const st = this.host.settings();
    const askedMode = str(a.mode);
    if (askedMode && !caps.modes.some((m) => m.id === askedMode)) return `${this.agentName(provider)} has no mode ${quote(askedMode)}.`;
    const asking = caps.modes.filter((m) => asksFirst(m.id, caps, provider));
    if (askedMode && !asksFirst(askedMode, caps, provider)) return `A chat Sable starts for you runs in a mode that asks first (${asking.map((m) => m.id).join(', ') || 'none here'}), never in ${this.modeName(askedMode, caps)}.`;
    // The person's default mode when it asks first, else the agent's first mode that asks (one that works before one that plans).
    const fallback = st.defaultModes[provider];
    const mode = askedMode || (asksFirst(fallback, caps, provider) ? fallback! : (asking.find((m) => m.tone === 'ask') ?? asking[0])?.id);
    if (!mode) return `${this.agentName(provider)} has no mode that asks first here.`;
    let effort: Effort | undefined;
    if (str(a.effort)) {
      const m = findModel(caps.models, model ?? st.defaultModels[provider] ?? '') ?? caps.models.find((x) => x.isDefault);
      const e = str(a.effort).toLowerCase() as Effort;
      if (!m?.efforts?.length || !m.efforts.includes(e)) return `${m?.name ?? 'The model'} has ${m?.efforts?.length ? `the efforts ${m.efforts.join(', ')}` : 'no effort levels'}.`;
      effort = e;
    }
    if (holdsHidden(str(a.title))) return HIDDEN_TEXT;
    const title = str(a.title) ? oneLine(str(a.title), TITLE_MAX) || undefined : undefined;
    let message: string | undefined;
    if (typeof a.message === 'string' && a.message.trim()) {
      const m = this.message(a.message);
      if (typeof m === 'string') return m;
      message = m.text;
    }
    const where = chat ? 'a folder of its own' : this.folderName(cwd!);
    return { provider, cwd, chat, model, mode, effort, title, message, where, caps };
  }

  /** Where and with what a planned chat would really start: its account (with the cap policy), refused when it bills per token, is signed out or spends credits at a limit; its capabilities. */
  private async resolveStart(p: StartPlan): Promise<{ account: string; name: string; options: SessionOptions } | string> {
    const account = await this.host.startAccount(p.provider, p.model, p.cwd ?? this.host.chatsRoot());
    const list = await this.host.accounts(p.provider);
    const acc = list.find((x) => x.id === account);
    const name = this.accountName(list, account);
    if (acc?.perToken) return `a new ${this.agentName(p.provider)} chat would start on ${name}, an API key billed per token: the person starts it by hand.`;
    if (acc?.signedOut) return `a new ${this.agentName(p.provider)} chat would start on ${name}, which is signed out.`;
    if (this.host.settings().creditsAtLimit?.[creditsKey(p.provider, account)]) return `a new ${this.agentName(p.provider)} chat would start on ${name}, which spends credits at a limit: the person starts it by hand.`;
    return { account, name, options: { ...this.host.startOptions(p.provider) } };
  }

  /**
   * The capabilities a new chat starts with that reach beyond Sable and the agent's own app, in words (the
   * computer, a browser of the person's, a device). The card's rule as built: the core facts always (agent,
   * folder, model, effort, mode, account; speed only when it is not standard), plus these. It is not a
   * comparison with the person's defaults. The Browser tab stays inside Sable; Remote Control reaches the
   * Claude app, but it is on for every chat the person starts by hand, so the card leaves both out.
   */
  private canWords(provider: ProviderId, o: SessionOptions): string[] {
    const codexComputer = provider === 'codex' && this.host.codexComputer() && (o.browser !== false || o.computerUse !== false);
    return [
      provider === 'claude' && o.computerUse && 'Computer use',
      provider === 'claude' && o.browser && 'Claude in Chrome',
      codexComputer && "the Codex app's browser and computer use",
      provider !== 'claude' && provider !== 'codex' && o.computerUse && 'Computer use',
      o.device === true && 'the Android device',
    ].filter((x): x is string => !!x);
  }

  private async start(rt: SessionRuntime, a: Record<string, unknown>, step: ToolItem, who: Who, signal?: AbortSignal): Promise<Act> {
    const many = Array.isArray(a.starts) ? a.starts : [a];
    if (!many.length) return no('Nothing to start.');
    if (many.length > MESSAGE_CAPS.started) return no(`At most ${MESSAGE_CAPS.started} chats are started for one message of the person's.`);
    const plans: StartPlan[] = [];
    for (const one of many) {
      const p = await this.plan((one && typeof one === 'object' ? one : {}) as Record<string, unknown>);
      if (typeof p === 'string') return no(`Nothing was started: ${p}`);
      plans.push(p);
    }
    // Sable's own facts for each chat, on a line of their own: the agent, where, the model and effort it starts
    // with (named by the agent or the person's defaults), the mode (always one that asks first) and the account it
    // really starts on, then standard speed where the person's default is another, and what it may use beyond
    // Sable (computer use, a browser of the person's, a device).
    const lines: SelfAsk['lines'] = [];
    for (const p of plans) {
      const resolved = await this.resolveStart(p);
      if (typeof resolved === 'string') return no(`Nothing was started: ${resolved}`);
      p.account = resolved.account;
      p.options = resolved.options;
      // The model and effort it starts with where the agent named none (0.3.3 review #7: the card left out the
      // person's defaults that session.create fills in), resolved as session.create does for the account it starts
      // on: the card says these and the create call passes these same values, so a default changed while the card
      // waits changes nothing it said. No model at all is the agent's own default, which the card does not name.
      const choice = this.host.startChoice(p.provider, resolved.account, p.chat ? undefined : p.cwd, p.model, p.effort);
      p.model = choice.model || undefined;
      p.effort = choice.effort;
      const model = p.model ? findModel(p.caps?.models, p.model)?.name ?? p.model : undefined;
      const can = this.canWords(p.provider, resolved.options);
      const speed = (this.host.settings().defaultSpeeds?.[p.provider] ?? 'standard') !== 'standard';
      // One by one with each fact's field, so the card says what every chat shares once by field
      // (shared/self-ask.ts); a field this chat leaves out is dropped here, after its identity is fixed.
      const fields: [string, string | false | undefined][] = [
        ['agent', this.agentName(p.provider)],
        ['folder', p.where],
        ['model', model],
        ['effort', p.effort && `${p.effort} effort`],
        ['mode', this.modeName(p.mode, p.caps)],
        ['account', `on ${resolved.name}`],
        ['speed', speed && 'standard speed'],
        ['can', can.length > 0 && `with ${can.join(', ')}`],
      ];
      const kept = fields.filter((f): f is [string, string] => !!f[1]);
      const parts = kept.map((f) => f[1]);
      lines.push({ head: p.title ? named(p.title) : 'A new chat', facts: parts.join(' · '), parts, keys: kept.map((f) => f[0]), ...(p.message ? { text: p.message } : {}) });
    }
    const asks = plans.some((p) => p.message);
    if (asks && cardWords({ lines }).length > CARD_MAX) return no(`Nothing was started: the messages together are too long for one card (at most ${CARD_MAX} characters). Start fewer chats at once, or shorten them.`);
    const from = this.sender(rt);
    if (asks && typeof from === 'string') return no(from);
    if (!this.take(rt, who, 'started', plans.length)) return no(`At most ${MESSAGE_CAPS.started} chats are started for one message of the person's: nothing was started.`);
    // Starts no person answered a card for are bounded over time as well.
    const freeTaken = !asks || this.atOnce(rt);
    if (freeTaken && !this.takeFree(rt, plans.length)) {
      this.giveBack(rt, who, 'started', plans.length);
      return no(`At most ${HOUR_STARTS} chats are started in an hour from one chat without the person's answer: nothing was started.`);
    }
    if (asks) {
      const title = plans.length === 1 ? 'Start a chat' : `Start ${plans.length} chats`;
      const answer = await this.ask(rt, step, title, title, { lines, icon: 'start' }, signal);
      if (!answer.yes) {
        this.giveBack(rt, who, 'started', plans.length);
        return no(`The person did not allow it: nothing was started.${answer.said ? ` They said: ${answer.said}` : ''}`);
      }
      // The card may have waited: what each chat would start with is read again, and a change starts nothing.
      for (const p of plans) {
        const now = await this.resolveStart(p);
        if (typeof now === 'string' || now.account !== p.account || !same(now.options, p.options)) {
          this.giveBack(rt, who, 'started', plans.length);
          return no('Nothing was started: the account or the capabilities a new chat starts with changed while the person was asked. Read again and ask once more.');
        }
      }
    }
    const made: { id: string; title: string; sent?: boolean; error?: string; text?: string }[] = [];
    const failed: string[] = [];
    for (const p of plans) {
      let id: string;
      try {
        const snap = await this.host.call('session.create', { provider: p.provider, cwd: p.cwd ?? this.host.chatsRoot(), ...(p.chat ? { chat: { text: p.message ?? p.title } } : {}), ...(p.model ? { model: p.model } : {}), mode: p.mode, ...(p.effort ? { effort: p.effort } : {}), ...(p.title ? { title: p.title } : {}), accountId: p.account, options: { ...p.options }, speed: 'standard', early: true });
        id = snap.session.id;
        // Checked again at creation: on another account than the card said, it stays empty and is archived.
        if ((snap.session.accountId ?? DEFAULT_ACCOUNT) !== p.account) {
          await this.host.call('session.close', { sessionId: id, remove: true }).catch(() => undefined);
          throw new Error('it would have started on another account than the card said; it was removed again');
        }
      } catch (err) {
        failed.push(`${p.title ? quote(p.title) : 'a new chat'} (${oneLine((err as Error)?.message ?? String(err), 160)})`);
        continue;
      }
      const one: (typeof made)[number] = { id, title: p.title ?? 'New chat' };
      made.push(one);
      if (p.message) {
        one.text = p.message;
        try {
          const r = await this.host.call('session.send', { sessionId: id, text: agentMessage(typeof from === 'string' ? '' : from.title, p.message, this.relay(who)), submitId: randomUUID() });
          one.sent = r.ok;
          if (!r.ok) one.error = r.error ?? 'the chat refused it';
        } catch (err) {
          one.sent = false;
          one.error = oneLine((err as Error)?.message ?? String(err), 160);
        }
      }
      one.title = this.host.runtime(id)?.meta.title ?? one.title;
    }
    if (failed.length) {
      this.giveBack(rt, who, 'started', failed.length);
      if (freeTaken) this.giveFree(rt, failed.length);
    }
    if (!made.length) return no(`Nothing was started: ${failed.join('; ')}.`);
    if (a.show === true && !who.device) this.show1({ kind: 'chat', sessionId: made[made.length - 1].id });
    const list = made.map((m) => `${m.id} ${quote(m.title)}${m.sent ? ', its first message sent' : m.error ? `, its first message not sent (${m.error})` : ''}`).join('; ');
    return {
      ok: !failed.length,
      text: `Started ${plural(made.length, 'chat')}: ${list}.${failed.length ? ` Not started: ${failed.join('; ')}.` : ''} To take one back, archive it (sable_chats archive).`,
      mark: {
        change: made.length === 1 ? `Started ${named(made[0].title)}` : `Started ${made.length} chats`,
        icon: 'start',
        chat: made[made.length - 1].id,
        ...(made.some((m) => m.text && m.sent) ? { said: made.filter((m) => m.text && m.sent).map((m) => m.text!) } : {}),
      },
    };
  }

  /** What a message's target is now, as a send checks it: its modes (next and running), its title, and whether each mode asks first. */
  private async targetNow(id: string): Promise<{ s: SessionMeta; caps?: Capabilities; modes: string[]; loose?: string; account: string; accountName: string; bill?: string } | undefined> {
    const s = this.chat(id);
    if (!s || s.custom) return undefined;
    const target = this.host.runtime(s.id);
    const caps = target?.caps ?? (await this.host.caps(s.provider, s.cwd).catch(() => undefined));
    const modes = [...new Set([s.mode, target?.workMode ?? s.mode])];
    const account = s.accountId ?? DEFAULT_ACCOUNT;
    const list = await this.host.accounts(s.provider);
    const acc = list.find((x) => x.id === account);
    const accountName = this.accountName(list, account);
    // What a message there would cost: never per token, on credits at a limit, or at a paid speed.
    const bill = acc?.perToken || this.host.perTokenNow(s.provider, account)
      ? `it runs on ${accountName}, an API key billed per token`
      : acc?.signedOut
        ? `it runs on ${accountName}, which is signed out`
        : this.host.settings().creditsAtLimit?.[creditsKey(s.provider, account)]
          ? `it runs on ${accountName}, which spends credits at a limit`
          : paidSpeed(s, caps)
            ? 'it runs at a speed billed outside the plan'
            : undefined;
    return { s, caps, modes, loose: modes.find((x) => !asksFirst(x, caps, s.provider)), account, accountName, bill };
  }

  private async send(rt: SessionRuntime, a: Record<string, unknown>, step: ToolItem, who: Who, signal?: AbortSignal): Promise<Act> {
    const s = this.chat(a.chat);
    if (!s) return no('No chat has that id: read about "chats" for the ids.');
    if (s.id === rt.id) return no('That is this chat: answer here instead.');
    if (s.custom) return no('The Customize chat takes messages from the person only.');
    const m = this.message(a.message);
    if (typeof m === 'string') return no(`It was not sent: ${m}`);
    // Only into a chat that asks before it acts, in the mode its running work has and in the one its next message gets.
    const before = (await this.targetNow(s.id))!;
    const { caps } = before;
    if (before.bill) return no(`It was not sent: ${quote(s.title)} ${before.bill}, so Sable never carries an agent's message there. The person sends it themselves.`);
    if (before.loose !== undefined) return no(`It was not sent: ${quote(s.title)} runs in ${this.modeName(before.loose, caps)}, which does not ask before it acts${s.provider === 'opencode' ? ' (for OpenCode only Plan counts as asking)' : ''}, so Sable never carries an agent's message there. The person sends it themselves.`);
    const from = this.sender(rt);
    if (typeof from === 'string') return no(from);
    const tally = this.tally(rt, who);
    if (tally.renamed.has(s.id)) return no('It was not sent: that chat was renamed since the person\'s message, so the person sends to it themselves.');
    if (!this.take(rt, who, 'sent')) return no(`At most ${MESSAGE_CAPS.sent} messages are sent to other chats for one message of the person's: this one was not sent.`);
    // An agent's message is never steered into a running turn: it waits behind it, and goes only if the chat still asks first then.
    const busy = this.host.runtime(s.id)?.turnActive || s.status === 'running' || s.status === 'starting';
    const title = s.title;
    const facts = [this.agentName(s.provider), this.cardFolder(s), this.modeName(s.mode, caps), `on ${before.accountName}`, cardState(s), busy ? 'after its running turn' : ''].filter(Boolean).join(' · ');
    const answer = await this.ask(rt, step, 'Send a message', 'Send', { lines: [{ head: `To ${named(title)}`, facts, text: m.text }], icon: 'send' }, signal);
    if (!answer.yes) {
      this.giveBack(rt, who, 'sent');
      return no(`The person did not allow it: nothing was sent.${answer.said ? ` They said: ${answer.said}` : ''}`);
    }
    // The card may have waited: the target is read again, and anything that changed since it was shown sends nothing.
    const now = await this.targetNow(s.id);
    if (!now || now.loose !== undefined || now.bill || now.account !== before.account || now.modes.join() !== before.modes.join() || now.s.title !== title || this.tally(rt, who).renamed.has(s.id)) {
      this.giveBack(rt, who, 'sent');
      return no('It was not sent: that chat changed while the person was asked (its mode, account, speed or title), so nothing went. Read it again and ask once more if it still makes sense.');
    }
    const submitId = randomUUID();
    this.remember(submitId, rt.id);
    const r = await this.host.call('session.send', { sessionId: s.id, text: agentMessage(from.title, m.text, this.relay(who)), submitId });
    if (!r.ok) {
      this.giveBack(rt, who, 'sent');
      return no(`It was not sent: ${r.error ?? 'the chat refused it'}.`);
    }
    const how = r.queued ? 'queued behind its running turn (it goes only if that chat still asks first then)' : 'sent';
    return { ok: true, text: `Message ${how} in ${quote(title)}, under a line saying it came from this chat's agent. Its answer stays in that chat: you do not see it.`, mark: { change: `Sent a message to ${named(title)}`, icon: 'send', chat: s.id, said: [m.text] } };
  }

  /**
   * The agent-origin rule as the provider write checks it (no one is told here): undefined when the text is
   * no agent's message or `rt` asks before it acts in the mode its next message gets and in its running work's.
   */
  refusalAt(rt: SessionRuntime, text: string): string | undefined {
    if (!agentOrigin(text)) return undefined;
    const modes = [...new Set([rt.meta.mode, rt.workMode])];
    const loose = modes.find((x) => !asksFirstKnown(x, rt.caps, rt.meta.provider));
    if (loose !== undefined) return `${quote(rt.meta.title)} runs in ${this.modeName(loose, rt.caps)} now, which does not ask before it acts`;
    const account = rt.meta.accountId ?? DEFAULT_ACCOUNT;
    if (this.host.perTokenNow(rt.meta.provider, account)) return `${quote(rt.meta.title)} runs on an API key now, billed per token`;
    if (this.host.settings().creditsAtLimit?.[creditsKey(rt.meta.provider, account)]) return `${quote(rt.meta.title)} runs on an account that spends credits at a limit now`;
    if (paidSpeed(rt.meta, rt.caps)) return `${quote(rt.meta.title)} runs at a speed billed outside the plan now`;
    return undefined;
  }

  /** Who sent each message Sable carried for an agent, by its submission id (bounded): told when one is not delivered. */
  private carried = new Map<string, string>();

  private remember(submitId: string, from: string) {
    this.carried.set(submitId, from);
    if (this.carried.size > 500) this.carried.delete(this.carried.keys().next().value!);
  }

  /**
   * A message an agent sent that waited in `rt`'s queue, at its delivery: undefined when it may go, else
   * why not. It goes only while the chat still asks before it acts; otherwise the chat gets nothing and
   * the chat that sent it (when known) is told it was refused.
   */
  atDelivery(rt: SessionRuntime, entry: { id: string; submitId?: string; text: string }): string | undefined {
    const why = this.refusalAt(rt, entry.text);
    if (!why) return undefined;
    const from = this.carried.get(entry.submitId ?? entry.id) ?? this.carried.get(entry.id);
    const sender = from && from !== rt.id ? this.host.runtime(from) : undefined;
    sender?.add<NoticeItem>({ type: 'notice', variant: 'error', level: 'warn', text: `A message from this chat's agent to ${named(rt.meta.title)} was not delivered`, detail: `${why}. Nothing was sent there.` });
    return why;
  }

  private async flag(rt: SessionRuntime, who: Who, action: string, a: Record<string, unknown>): Promise<Act> {
    const ids = strs(a.chats ?? a.chat);
    if (typeof ids === 'string') return no(ids);
    if (!ids.length) return no('Name the chats (`chats`: ids from sable_read chats).');
    const metas = ids.map((id) => this.chat(id));
    const missing = ids.filter((_, i) => !metas[i] || metas[i]!.custom);
    if (missing.length) return no(`No chat has the id ${missing.slice(0, 3).map((x) => oneLine(x, 40)).join(', ')}: nothing was changed.`);
    const FIELD: Record<string, ['pinned' | 'archived' | 'unread' | 'muted', boolean]> = { pin: ['pinned', true], unpin: ['pinned', false], archive: ['archived', true], unarchive: ['archived', false], read: ['unread', false], unread: ['unread', true], mute: ['muted', true], unmute: ['muted', false] };
    const [key, value] = FIELD[action];
    const changed = metas.filter((s): s is SessionMeta => !!s && !!s[key] !== value);
    const VERB: Record<string, string> = { pin: 'Pinned', unpin: 'Unpinned', archive: 'Archived', unarchive: 'Unarchived', read: 'Marked read', unread: 'Marked unread', mute: 'Muted', unmute: 'Unmuted' };
    const ICON: Record<string, SelfIcon> = { pin: 'pin', unpin: 'pin', archive: 'archive', unarchive: 'archive', read: 'read', unread: 'read', mute: 'mute', unmute: 'mute' };
    if (!changed.length) return { ok: true, text: `Nothing to change: ${ids.length === 1 ? 'it was' : 'they were'} already ${VERB[action].toLowerCase()}.` };
    if (!this.take(rt, who, 'changed', changed.length)) return no(`At most ${MESSAGE_CAPS.changed} chats are changed this way for one message of the person's: nothing was changed.`);
    const undo: SelfCall[] = [];
    const expect: SelfExpect[] = [];
    for (const s of changed) {
      const before = { pinned: !!s.pinned, archived: !!s.archived, unread: !!s.unread, muted: !!s.muted };
      // Pinning an archived chat takes it out of the archive, as the window does.
      const patch = { [key]: value, ...(action === 'pin' && s.archived ? { archived: false } : {}) };
      await this.host.call('session.update', { sessionId: s.id, patch });
      const back = Object.fromEntries(Object.keys(patch).map((k) => [k, before[k as keyof typeof before]]));
      undo.push({ method: 'session.update', params: { sessionId: s.id, patch: back } });
      for (const k of Object.keys(patch)) expect.push(this.metaExpect(s.id, k as 'pinned'));
    }
    const what = changed.length === 1 ? quote(changed[0].title) : plural(changed.length, 'chat');
    const shown = changed.length === 1 ? named(changed[0].title) : what;
    return { ok: true, text: `${VERB[action]} ${what}. The step's Undo puts it back.`, mark: { change: `${VERB[action]} ${shown}`, icon: ICON[action], undo, expect, ...(changed.length === 1 ? { chat: changed[0].id } : {}) } };
  }

  private async rename(rt: SessionRuntime, who: Who, a: Record<string, unknown>): Promise<Act> {
    const s = this.chat(a.chat);
    if (!s || s.custom) return no('No chat has that id: read about "chats" for the ids.');
    if (holdsHidden(str(a.title))) return no(HIDDEN_TEXT);
    const title = oneLine(str(a.title), TITLE_MAX);
    if (!title) return no('Give the new `title`.');
    // The chat's record changes in place: what it was is read first.
    const old = s.title;
    const source = s.titleSource;
    if (title === old) return { ok: true, text: 'It already has that title.' };
    await this.host.call('session.rename', { sessionId: s.id, title });
    // A chat renamed now takes no message from this agent until the person's next message.
    if (s.id !== rt.id) this.tally(rt, who).renamed.add(s.id);
    return { ok: true, text: `Renamed ${quote(old)} to ${quote(title)}. The step's Undo puts the old title back.`, mark: { change: `Renamed ${named(old)} to ${named(title)}`, icon: 'rename', chat: s.id, undo: [{ method: 'session.rename', params: { sessionId: s.id, title: old, titleSource: source } }], expect: [this.metaExpect(s.id, 'title')] } };
  }

  private folders(v: unknown): string[] | string {
    const list = strs(v);
    if (typeof list === 'string') return list;
    const out: string[] = [];
    for (const f of list) {
      const known = this.knownFolder(f);
      if (!known) return `${quote(f)} is not a folder in the sidebar.`;
      out.push(known);
    }
    return out;
  }

  /** Folders a change unpins (projects are not pinned, as the window does it), and the calls that pin them again. */
  private async unpin(paths: string[]): Promise<SelfCall[]> {
    const back: SelfCall[] = [];
    for (const p of this.host.projects().filter((x) => x.pinned && paths.some((f) => norm(f) === norm(x.path)))) {
      await this.host.call('project.pin', { path: p.path, pinned: false });
      back.push({ method: 'project.pin', params: { path: p.path, pinned: true } });
    }
    return back;
  }

  private async newProject(a: Record<string, unknown>): Promise<Act> {
    if (holdsHidden(str(a.name))) return no(HIDDEN_TEXT);
    const name = oneLine(str(a.name), 60);
    if (!name) return no('Give the project a `name`.');
    const paths = this.folders(a.folders);
    if (typeof paths === 'string') return no(`No project was made: ${paths}`);
    const before = this.arrangement();
    const back = paths.map((f) => this.placeIn(before, f)).filter((c) => !!(c.params as { into?: unknown }).into);
    const pins = await this.unpin(paths);
    const g = await this.host.call('group.create', { name, paths });
    return {
      ok: true,
      text: `Made the project ${quote(g.name)} (id ${g.id})${paths.length ? ` with ${plural(paths.length, 'folder')}` : ''}. The step's Undo removes it again (its folders stay).`,
      mark: { change: `Made the project ${named(g.name)}`, icon: 'project', undo: [{ method: 'group.remove', params: { id: g.id } }, ...back, ...pins], expect: [{ kind: 'group', id: g.id, name: g.name }, { kind: 'folders', id: g.id, value: this.arrangement().inside[g.id] ?? [] }] },
    };
  }

  private async renameProject(a: Record<string, unknown>): Promise<Act> {
    const g = this.group(str(a.project));
    if (!g) return no('No project has that id: read about "chats" for the projects.');
    if (holdsHidden(str(a.name))) return no(HIDDEN_TEXT);
    const name = oneLine(str(a.name), 60);
    if (!name) return no('Give the new `name`.');
    const old = g.name;
    await this.host.call('group.rename', { id: g.id, name });
    const now = this.host.groups().find((x) => x.id === g.id)?.name ?? name;
    return { ok: true, text: `Renamed the project ${quote(old)} to ${quote(now)}.`, mark: { change: `Renamed the project ${named(old)} to ${named(now)}`, icon: 'project', undo: [{ method: 'group.rename', params: { id: g.id, name: old } }], expect: [{ kind: 'group', id: g.id, name: now }] } };
  }

  private async moveFolder(a: Record<string, unknown>): Promise<Act> {
    const folder = this.knownFolder(str(a.folder));
    if (!folder) return no('That is not a folder in the sidebar: give its path from sable_read chats.');
    const want = str(a.project);
    const out = !want || want.toLowerCase() === 'none';
    const g = out ? undefined : this.group(want);
    if (!out && !g) return no('No project has that id: read about "chats" for the projects.');
    const before = this.arrangement();
    const current = this.host.projects().find((p) => norm(p.path) === norm(folder));
    let pins: SelfCall[] = [];
    if (out) {
      if (!current?.group) return { ok: true, text: 'The folder is in no project already.' };
      const top = [...before.top];
      const at = top.indexOf(`group:${current.group}`);
      top.splice(at < 0 ? top.length : at + 1, 0, folder);
      await this.host.call('project.arrange', { top });
    } else {
      if (current?.group === g!.id) return { ok: true, text: `It is in ${quote(g!.name)} already.` };
      pins = await this.unpin([folder]);
      await this.host.call('project.arrange', { inside: { [g!.id]: [...(before.inside[g!.id] ?? []).filter((p) => norm(p) !== norm(folder)), folder] } });
    }
    const name = this.host.projects().find((p) => norm(p.path) === norm(folder))?.name ?? path.basename(folder);
    const change = out ? `Took ${quote(name)} out of its project` : `Moved ${quote(name)} into ${quote(g!.name)}`;
    const now = this.host.projects().find((p) => norm(p.path) === norm(folder));
    const shown = out ? `Took ${named(name)} out of its project` : `Moved ${named(name)} into ${named(g!.name)}`;
    return { ok: true, text: `${change}. The step's Undo puts it back.`, mark: { change: shown, icon: 'project', undo: [this.placeIn(before, folder), ...pins], expect: [{ kind: 'folder', path: folder, value: now?.group ?? null }] } };
  }

  private async order(a: Record<string, unknown>): Promise<Act> {
    const list = strs(a.order, 200);
    if (typeof list === 'string') return no(list);
    if (!list.length) return no('Give the top entries in order (`order`).');
    const before = this.arrangement();
    const top: string[] = [];
    for (const e of list) {
      if (e === 'chats') top.push('chats');
      else if (this.group(e)) top.push(`group:${this.group(e)!.id}`);
      else {
        const f = this.knownFolder(e);
        const p = f ? this.host.projects().find((x) => norm(x.path) === norm(f)) : undefined;
        if (!f || (p?.group && this.host.groups().some((g) => g.id === p.group))) return no(`${quote(e)} is not a top entry of the sidebar: folders in a project move with move_folder.`);
        top.push(f);
      }
    }
    const undo: SelfCall[] = [{ method: 'project.arrange', params: { reorder: before.top } }];
    const expect: SelfExpect[] = [];
    const st = this.host.settings();
    if ((st.folderOrder ?? 'manual') !== 'manual') {
      // A manual order shows only in the manual folder order, as a drop in the sidebar switches it.
      await this.host.call('app.setSettings', { patch: { folderOrder: 'manual' } });
      undo.push(settingBack(['folderOrder'], st.folderOrder));
      expect.push(this.settingExpect(['folderOrder']));
    }
    await this.host.call('project.arrange', { top });
    expect.push({ kind: 'top', value: top });
    return { ok: true, text: `Ordered the sidebar: ${plural(top.length, 'entry', 'entries')} first, the rest after them.`, mark: { change: `Ordered the sidebar`, icon: 'project', undo, expect } };
  }

  private async move(rt: SessionRuntime, a: Record<string, unknown>, step: ToolItem, signal?: AbortSignal): Promise<Act> {
    const s = a.chat !== undefined ? this.chat(a.chat) : rt.meta;
    if (!s || s.custom) return no('No chat has that id: read about "chats" for the ids.');
    const list = await this.host.accounts(s.provider);
    const to = this.findAccount(list, str(a.account));
    if (!to) return no(`${this.agentName(s.provider)} has no account ${quote(str(a.account))}: ${list.map((x, i) => labelWord(x.label) ?? `Account ${i + 1}`).join(', ')}.`);
    if (to.id === (s.accountId ?? DEFAULT_ACCOUNT)) return { ok: true, text: `It already runs on ${this.accountName(list, to.id)}.` };
    const name = this.accountName(list, to.id);
    if (!to.signedIn) return no(`${name} is not signed in: the person signs in from the account menu.`);
    if (to.perToken) return no(`${name} is an API key, billed per token: Sable never moves a chat there. The person moves it in the account menu if they want that.`);
    if (this.host.settings().creditsAtLimit?.[creditsKey(s.provider, to.id)]) return no(`${name} spends credits at a limit (its setting in Settings › Accounts): Sable never moves a chat there. The person moves it in the account menu if they want that.`);
    const self = s.id === rt.id;
    const target = self ? 'this chat' : quote(s.title);
    const target2 = self ? 'This chat' : quote(s.title);
    // The card and the step's line name the chat as the person reads it.
    const shown = self ? 'this chat' : named(s.title);
    const shown2 = self ? 'This chat' : named(s.title);
    const busy = this.host.runtime(s.id)?.turnActive || s.status === 'running' || s.status === 'starting' || self;
    // A switch the person picked for after the turn is theirs: Sable never replaces it.
    if (busy && s.switchDue) return no(`${target2} already has a switch picked for after its turn: Sable leaves it. Tell the person.`);
    const facts = [`${this.agentName(s.provider)} · from ${this.accountName(list, s.accountId)} to ${name}`, to.plan ? oneLine(to.plan, 30) : '', busy ? 'once its turn is over' : ''].filter(Boolean).join(' · ');
    const was = { provider: s.provider, account: s.accountId ?? DEFAULT_ACCOUNT, due: JSON.stringify(s.switchDue ?? null) };
    const answer = await this.ask(rt, step, `Move ${shown} to ${name}`, 'Move', { lines: [{ head: `${shown2} moves to another account`, facts }], icon: 'account' }, signal);
    if (!answer.yes) return no(`The person did not allow it: the chat stays where it is.${answer.said ? ` They said: ${answer.said}` : ''}`);
    // The card may have waited: the chat's agent, account and any switch picked meanwhile, and the destination, are read again.
    const fresh = await this.host.accounts(s.provider);
    const dest = fresh.find((x) => x.id === to.id);
    const nowMeta = this.host.sessions().find((x) => x.id === s.id);
    if (!nowMeta || nowMeta.provider !== was.provider || (nowMeta.accountId ?? DEFAULT_ACCOUNT) !== was.account || JSON.stringify(nowMeta.switchDue ?? null) !== was.due) return no('It did not move: the chat changed while the person was asked (its account, or a switch the person picked). Nothing was recorded.');
    if (!dest?.signedIn || dest.perToken || this.host.settings().creditsAtLimit?.[creditsKey(s.provider, to.id)]) return no(`It did not move: ${name} can no longer take the chat (signed out, an API key, or credits at a limit). Nothing was recorded.`);
    // Held until the account has room (its window for the chat's model is full): Sable makes the move by itself then.
    const heldText = (held: HeldMove) => ({
      ok: true,
      text: `${target2} moves to ${name} ${heldWhen(held, Date.now())}: Sable holds the move and makes it by itself then, once a fresh reading shows room and the chat is at rest. No wake-up of yours is needed for it. The person's own move, or Cancel on the chat's account, replaces it.`,
      mark: { change: `${shown2} moves to ${name}${held.until ? ` at ${heldClock(held.until, Date.now())}` : ' once it has room'}`, icon: 'account' as const, chat: s.id },
    });
    if (busy) {
      // A chat at work moves when its turn is over, as a pick in the account menu does ("After this turn").
      const r = await this.host.call('session.setSwitchDue', { sessionId: s.id, due: { kind: 'account', accountId: to.id } });
      const now = this.host.sessions().find((x) => x.id === s.id);
      const due = now?.switchDue?.kind === 'account' && now.switchDue.accountId === to.id;
      if ((now?.accountId ?? DEFAULT_ACCOUNT) === to.id) return { ok: true, text: `Moved ${target} to ${name}.`, mark: { change: `Moved ${shown} to ${name}`, icon: 'account', chat: s.id } };
      if (!r.ok || !due) return no('It will not move: the move was refused.');
      if (now?.switchDue?.kind === 'account' && now.switchDue.held) return heldText(now.switchDue.held);
      return { ok: true, text: `${target2} moves to ${name} once its turn is over (yours ends when you stop). To move it back, ask the person or move it again.`, mark: { change: `${shown2} moves to ${name} after this turn`, icon: 'account', chat: s.id } };
    }
    const r = await this.host.call('session.switchAccount', { sessionId: s.id, accountId: to.id });
    if (!r.ok) return no(`It did not move: ${r.message ?? 'the move was refused'}.`);
    if (r.held) return heldText(r.held);
    return { ok: true, text: `Moved ${target} to ${name}${r.compacting ? ' (it compacts first)' : ''}.`, mark: { change: `Moved ${shown} to ${name}`, icon: 'account', chat: s.id } };
  }

  private agentOf(rt: SessionRuntime, a: Record<string, unknown>): ProviderId | string {
    const agent = (str(a.agent) || rt.meta.provider) as ProviderId;
    if (!this.host.agents().some((x) => x.id === agent && x.installed)) return `${quote(str(a.agent))} is not an agent here.`;
    return agent;
  }

  private async setDefault(rt: SessionRuntime, a: Record<string, unknown>): Promise<Act> {
    const agent = this.agentOf(rt, a);
    if (!AGENT_NAMES.includes(agent as never)) return no(agent);
    const provider = agent as ProviderId;
    const list = await this.host.accounts(provider);
    const to = this.findAccount(list, str(a.account));
    if (!to) return no(`${this.agentName(provider)} has no account ${quote(str(a.account))}.`);
    const name = this.accountName(list, to.id);
    if (!to.signedIn) return no(`${name} is not signed in: new chats do not start there. The person signs in from the account menu.`);
    if (to.perToken) return no(`${name} is an API key, billed per token: Sable never makes it where new chats start. The person chooses that in the account menu if they want it.`);
    if (this.host.settings().creditsAtLimit?.[creditsKey(provider, to.id)]) return no(`${name} spends credits at a limit (its setting in Settings › Accounts): Sable never makes it where new chats start. The person chooses that in the account menu if they want it.`);
    const prev = this.host.settings().defaultAccounts?.[provider];
    if (this.host.defaultAccount(provider) === to.id && prev === to.id) return { ok: true, text: `New ${this.agentName(provider)} chats start on ${name} already.` };
    await this.host.call('app.setSettings', { patch: { defaultAccounts: { ...this.host.settings().defaultAccounts, [provider]: to.id } } });
    const change = `New ${this.agentName(provider)} chats start on ${name}`;
    return { ok: true, text: `${change}. The step's Undo puts it back.`, mark: { change, icon: 'account', undo: [settingBack(['defaultAccounts', provider], prev)], expect: [this.settingExpect(['defaultAccounts', provider])] } };
  }

  private async reset(rt: SessionRuntime, a: Record<string, unknown>): Promise<Act> {
    const agent = this.agentOf(rt, a);
    if (!AGENT_NAMES.includes(agent as never)) return no(agent);
    const provider = agent as ProviderId;
    const info = this.host.agents().find((x) => x.id === provider);
    const list = await this.host.accounts(provider);
    const acc = str(a.account) ? this.findAccount(list, str(a.account)) : list.find((x) => x.id === (rt.meta.provider === provider ? rt.meta.accountId ?? DEFAULT_ACCOUNT : DEFAULT_ACCOUNT));
    if (!acc) return no(`${this.agentName(provider)} has no account ${quote(str(a.account))}.`);
    if (!info?.reset) return no(`${this.agentName(provider)} offers no limit reset of its own here.`);
    if (info.reset === 'terminal') return no(`Sable cannot open it here: the person runs the agent's reset command in a terminal (Settings › Usage shows it).`);
    const r = await this.host.call('limit.resetInAgent', { provider, accountId: acc.id });
    if (!r.ok) return no(r.error ?? 'The reset dialog did not open.');
    const name = this.accountName(list, acc.id);
    return { ok: true, text: `Opened ${this.agentName(provider)}'s own reset dialog for ${name} in a console window. The person reads and confirms there; Sable reads the limits again when it closes.`, mark: { change: `Opened the limit reset for ${name}`, icon: 'reset' } };
  }

  private async atReset(rt: SessionRuntime, a: Record<string, unknown>): Promise<Act> {
    if (a.chat !== undefined && str(a.chat) !== rt.id) return no('continue_at_reset is for this chat only: another chat carries on at its reset when the person says so on its limit card.');
    const s = rt.meta;
    if (!s.limitWait) return no('This chat waits on no limit card.');
    const r = await this.host.call('spare.atReset', { sessionId: s.id });
    if (!r.ok) return no(r.error ?? 'It could not wait for the reset.');
    return { ok: true, text: `${quote(s.title)} carries on by itself when the window resets.`, mark: { change: `${named(s.title)} continues at the reset`, icon: 'reset', chat: s.id } };
  }

  private async spare(rt: SessionRuntime, a: Record<string, unknown>, step: ToolItem, who: Who, signal?: AbortSignal): Promise<Act> {
    const m = this.message(a.message);
    if (typeof m === 'string') return no(`Nothing is held: ${m}`);
    const from = this.sender(rt);
    if (typeof from === 'string') return no(from);
    const answer = await this.ask(rt, step, 'Hold a message for spare quota', 'Hold it', { lines: [{ head: 'Sent to this chat once an account has quota that would expire unused', facts: `${this.agentName(rt.meta.provider)} · from this chat's agent, not from you`, text: m.text }], icon: 'spare' }, signal);
    if (!answer.yes) return no(`The person did not allow it: nothing is held.${answer.said ? ` They said: ${answer.said}` : ''}`);
    const r = await this.host.call('spare.send', { sessionId: rt.id, text: agentMessage(from.title, m.text, this.relay(who)) });
    if (!r.ok) return no(r.error ?? 'It could not be held.');
    return { ok: true, text: 'The message waits in the queue until an account has spare quota; the person can send or cancel it there.', mark: { change: 'Held a message for spare quota', icon: 'spare', said: [m.text] } };
  }

  private async backdrop(a: Record<string, unknown>): Promise<Act> {
    const b = (a.backdrop && typeof a.backdrop === 'object' ? a.backdrop : {}) as Record<string, unknown>;
    const st = this.host.settings();
    const before = st.backdropConfig;
    let base = before;
    const said: string[] = [];
    if (b.preset !== undefined) {
      const p = BACKDROP_PRESETS.find((x) => x.id === str(b.preset).toLowerCase() || x.name.toLowerCase() === str(b.preset).toLowerCase());
      if (!p) return no(`No preset ${quote(str(b.preset))}: ${BACKDROP_PRESETS.map((x) => x.name).join(', ')}.`);
      base = { ...p.config, image: before.image };
      said.push(p.name);
    }
    const next: Record<string, unknown> = { ...base };
    // Every word against its list and every figure a number, before anything changes; figures are said as stored.
    for (const k of ['pattern', 'style', 'colour'] as const) {
      if (b[k] === undefined) continue;
      const w = str(b[k]).toLowerCase();
      if (!BACKDROP_WORDS[k].includes(w)) return no(`The backdrop's ${k} is one of ${BACKDROP_WORDS[k].join(', ')}: nothing was changed.`);
      next[k] = w;
      said.push(`${k} ${w}`);
    }
    const figures: [string, string][] = [];
    const FIGURES: [string, string, string][] = [['hue', 'hue', 'hue'], ['saturation', 'saturation', 'saturation'], ['amount', 'amount', 'amount'], ['chat_amount', 'sessionAmount', 'chat amount'], ['speed', 'speed', 'speed'], ['detail', 'detail', 'detail'], ['angle', 'angle', 'angle']];
    const figure = (k: string): number | undefined | string => {
      if (b[k] === undefined) return undefined;
      const v = typeof b[k] === 'number' ? (b[k] as number) : typeof b[k] === 'string' && (b[k] as string).trim() ? Number(b[k]) : NaN;
      return Number.isFinite(v) ? v : `The backdrop's ${k} is a number: nothing was changed.`;
    };
    for (const [k, field, words] of FIGURES) {
      const v = figure(k);
      if (typeof v === 'string') return no(v);
      if (v === undefined) continue;
      next[field] = v;
      figures.push([field, words]);
    }
    if (b.reach !== undefined || b.focus_x !== undefined || b.focus_y !== undefined) {
      const [fx, fy, reach] = [figure('focus_x'), figure('focus_y'), figure('reach')];
      for (const v of [fx, fy, reach]) if (typeof v === 'string') return no(v);
      // Where home draws its light, as Settings writes it: the first change starts from what home shows.
      const spot = settingsSpot(base);
      next.focus = { x: (fx as number | undefined) ?? spot.focus.x, y: (fy as number | undefined) ?? spot.focus.y };
      next.reach = (reach as number | undefined) ?? spot.reach;
      if (reach !== undefined) figures.push(['reach', 'reach']);
      else said.push('focus moved');
    }
    if (typeof b.react === 'boolean') { next.react = b.react; said.push(`react ${b.react ? 'on' : 'off'}`); }
    if (b.off === true) { next.source = 'off'; said.push('off'); }
    else if (before.source === 'off' && (b.off === false || b.preset !== undefined)) { next.source = 'pattern'; if (b.off === false) said.push('on'); }
    else if (b.off === false) next.source = before.source;
    if (!said.length && !figures.length) return no('Say what to change in `backdrop` (a preset, or fields such as amount or speed).');
    const config = normalizeBackdrop(next, st.backdropImages.map((i) => i.id));
    for (const [field, words] of figures) said.push(`${words} ${(config as unknown as Record<string, unknown>)[field]}`);
    await this.host.call('app.setSettings', { patch: { backdropConfig: config } });
    // The Undo puts back the fields this step changed, each over what holds then.
    const now = this.host.settings().backdropConfig as unknown as Record<string, unknown>;
    const old = before as unknown as Record<string, unknown>;
    const fields = [...new Set([...Object.keys(old), ...Object.keys(now)])].filter((k) => !same(old[k], now[k]));
    const change = `Backdrop: ${said.join(', ')}`;
    return {
      ok: true,
      text: `${change}. Settings › Appearance shows it; the step's Undo puts the old backdrop back.`,
      mark: { change: oneLine(change, 80), icon: 'backdrop', ...(fields.length ? { undo: fields.map((k) => settingBack(['backdropConfig', k], old[k])), expect: fields.map((k) => this.settingExpect(['backdropConfig', k])) } : {}) },
    };
  }

  private async setting(a: Record<string, unknown>): Promise<Act> {
    const name = str(a.setting);
    const raw = a.value;
    const bool = typeof raw === 'boolean' ? raw : /^(on|true|yes|1)$/i.test(String(raw ?? '').trim()) ? true : /^(off|false|no|0)$/i.test(String(raw ?? '').trim()) ? false : undefined;
    const st = this.host.settings();
    const cap = CAPABILITIES[name];
    if (cap) {
      const agent = str(a.agent) as ProviderId;
      if (!this.host.agents().some((x) => x.id === agent && x.installed) || agent === 'opencode') return no('Name the agent (`agent`) the default is for: claude, codex or demo.');
      if (bool === undefined) return no('The value is on or off.');
      const at = ['sessionOptions', agent, cap.key as string];
      const prev = getIn(st, at);
      if (prev === bool) return { ok: true, text: `${cap.what} is ${bool ? 'on' : 'off'} for new ${this.agentName(agent)} chats already.` };
      await this.host.call('app.setSettings', { patch: { sessionOptions: { ...st.sessionOptions, [agent]: { ...st.sessionOptions?.[agent], [cap.key]: bool } } } });
      const change = `${cap.what} ${bool ? 'on' : 'off'} for new ${this.agentName(agent)} chats`;
      return { ok: true, text: `${change}. This chat keeps its own (the person switches it in the top bar).`, mark: { change, icon: 'settings', undo: [settingBack(at, prev)], expect: [this.settingExpect(at)] } };
    }
    const def = SETTINGS[name];
    if (!def) return no(`${quote(name)} is not a setting an agent may change: ${[...Object.keys(SETTINGS), ...Object.keys(CAPABILITIES)].join(', ')}.`);
    const isBool = def.values.length === 2 && typeof def.values[0] === 'boolean';
    const value = isBool ? bool : def.values.find((v) => String(v).toLowerCase() === String(raw ?? '').trim().toLowerCase());
    if (value === undefined) return no(`${def.what} takes ${def.values.map((v) => (typeof v === 'boolean' ? (v ? 'on' : 'off') : v)).join(' or ')}.`);
    const prev = st[def.key];
    if (def.read(st) === value) return { ok: true, text: `${def.what} is ${typeof value === 'boolean' ? (value ? 'on' : 'off') : value} already.` };
    await this.host.call('app.setSettings', { patch: def.write(value) });
    const change = `${def.what}: ${typeof value === 'boolean' ? (value ? 'on' : 'off') : value}`;
    return { ok: true, text: `${change}. The step's Undo puts it back.`, mark: { change: oneLine(change, 80), icon: 'settings', undo: [settingBack([def.key as string], prev)], expect: [this.settingExpect([def.key as string])] } };
  }

  private async model(rt: SessionRuntime, a: Record<string, unknown>, step: ToolItem, signal?: AbortSignal): Promise<Act> {
    // The chat's record changes in place: what it was is read first; everything is checked before anything changes.
    const s = { ...rt.meta };
    const models = rt.caps?.models ?? [];
    let model: ModelInfo | undefined = findModel(models, s.model) ?? models.find((m) => m.isDefault);
    let toModel: ModelInfo | undefined;
    if (str(a.model)) {
      const m = findModel(models, str(a.model));
      if (!m) return no(`${this.agentName(s.provider)} has no model ${quote(str(a.model))} here${models.length ? `: ${models.slice(0, 12).map((x) => `${x.name} (${x.id})`).join(', ')}` : ''}. Another agent's model is the person's choice in the model menu.`);
      if (m.id !== s.model) toModel = m;
      model = m;
    }
    let effort: Effort | undefined;
    if (str(a.effort)) {
      const e = str(a.effort).toLowerCase() as Effort;
      if (!model?.efforts?.length || !model.efforts.includes(e)) return no(`${model?.name ?? 'This model'} has ${model?.efforts?.length ? `the efforts ${model.efforts.join(', ')}` : 'no effort levels'}: nothing was changed.`);
      if (e !== s.effort) effort = e;
    }
    let speed: string | undefined;
    if (str(a.speed)) {
      const want = str(a.speed).toLowerCase();
      const known = want === 'standard' || model?.speeds?.some((x) => x.id === want);
      if (!known) return no(`${model?.name ?? 'This model'} runs at ${['standard', ...(model?.speeds?.map((x) => x.id) ?? [])].join(' or ')}: nothing was changed.`);
      if (want !== (s.speed ?? 'standard')) speed = want;
    }
    if (!toModel && !effort && !speed) return { ok: true, text: 'Nothing to change: it runs so already.' };
    // A speed above standard costs more of the person's quota (or is billed outside the plan): the person says yes.
    if (speed && speed !== 'standard') {
      const info = model?.speeds?.find((x) => x.id === speed);
      if (info?.paid) return no(`${info.name} is billed outside the plan: that speed is the person's own choice in the model menu. Nothing was changed.`);
      const facts = [toModel && `model ${toModel.name}`, effort && `effort ${effort}`, `speed ${info?.name ?? speed}`, info?.note ? oneLine(info.note, 80) : 'costs more than standard', info?.paid ? 'billed outside the plan' : ''].filter(Boolean).join(' · ');
      const answer = await this.ask(rt, step, `Run this chat at ${info?.name ?? speed}`, 'Allow', { lines: [{ head: `This chat runs at ${info?.name ?? speed} from the person's next message`, facts }], icon: 'speed' }, signal);
      if (!answer.yes) return no(`The person did not allow it: nothing was changed.${answer.said ? ` They said: ${answer.said}` : ''}`);
    }
    const undo: SelfCall[] = [];
    const said: string[] = [];
    const back = s.model || models.find((m) => m.isDefault)?.id;
    if (toModel) {
      if (back) undo.push({ method: 'session.setModel', params: { sessionId: s.id, model: back } });
      await this.host.call('session.setModel', { sessionId: s.id, model: toModel.id });
      said.push(`Model: ${toModel.name}`);
    }
    if (effort) {
      undo.push({ method: 'session.setEffort', params: { sessionId: s.id, effort: s.effort } });
      await this.host.call('session.setEffort', { sessionId: s.id, effort });
      said.push(`Effort: ${effort}`);
    }
    if (speed) {
      undo.push({ method: 'session.setSpeed', params: { sessionId: s.id, speed: s.speed ?? 'standard' } });
      await this.host.call('session.setSpeed', { sessionId: s.id, speed });
      said.push(`Speed: ${speed}`);
    }
    const expect = [toModel && back && this.metaExpect(s.id, 'model'), effort && this.metaExpect(s.id, 'effort'), speed && this.metaExpect(s.id, 'speed')].filter((x): x is SelfExpect => !!x);
    const change = said.join(', ');
    return { ok: true, text: `${change}, from the person's next message on (your turn keeps what it started with). The step's Undo puts it back.`, mark: { change, icon: 'model', undo: undo.reverse(), expect } };
  }

  private async show(rt: SessionRuntime, a: Record<string, unknown>): Promise<Act> {
    const panel = str(a.panel);
    const page = str(a.settings);
    if (panel) {
      if (!(PANEL_TABS as readonly string[]).includes(panel)) return no(`The side panel's tabs: ${PANEL_TABS.join(', ')}.`);
      this.show1({ kind: 'panel', sessionId: rt.id, tab: panel as (typeof PANEL_TABS)[number] });
      const name = panel.charAt(0).toUpperCase() + panel.slice(1);
      const browser = panel === 'browser' ? (rt.meta.options?.browserTab === false ? ' This chat has the Browser tab off for you: the person turns it on in the top bar, and you get the browser_ tools with your next start.' : ' Work it with the browser_ tools (browser_open first).') : '';
      return { ok: true, text: `Showed the ${name} tab of this chat's side panel.${browser}`, mark: { change: `Showed the ${name} tab`, icon: 'panel' } };
    }
    if (page) {
      if (!(SETTINGS_PAGES as readonly string[]).includes(page)) return no(`Settings pages: ${SETTINGS_PAGES.join(', ')}.`);
      this.show1({ kind: 'settings', page });
      const name = page.charAt(0).toUpperCase() + page.slice(1);
      return { ok: true, text: `Opened Settings › ${name}.`, mark: { change: `Opened Settings › ${name}`, icon: 'settings' } };
    }
    return no('Say what to show: `panel` or `settings`.');
  }

  private async customize(): Promise<Act> {
    // Navigation only: the Customize chat when it exists, else Settings › Customize (where the person starts it).
    const chat = this.host.sessions().find((x) => x.custom && !x.archived);
    if (chat) this.show1({ kind: 'chat', sessionId: chat.id });
    else this.show1({ kind: 'settings', page: 'customize' });
    return { ok: true, text: `Opened ${chat ? 'the Customize chat' : 'Settings › Customize'}: the person tells that chat's agent how Sable should look. You cannot change custom styles yourself.`, mark: { change: 'Opened Customize Sable', icon: 'settings' } };
  }
}

/** A card's request in words (its description, which a phone shows): each part's head, Sable's facts, then the message. */
export function cardWords(ask: SelfAsk): string {
  // Sable's facts that every part shares are said once, first (shared/self-ask.ts, as the card shows them).
  const { shared, lines } = selfAskShown(ask);
  return [shared, ...lines.map((l) => [l.head, l.facts, l.text && `\n${l.text}`].filter(Boolean).join('\n'))].filter(Boolean).join('\n\n');
}

/** Whether a chat runs at a speed its model bills outside the plan. */
export function paidSpeed(s: Pick<SessionMeta, 'speed' | 'model'>, caps?: Capabilities): boolean {
  if (!s.speed || s.speed === 'standard') return false;
  const m = findModel(caps?.models, s.model) ?? caps?.models.find((x) => x.isDefault);
  return !!m?.speeds?.find((x) => x.id === s.speed)?.paid;
}

/** A model by its id, the CLI's resolved id, or its name. */
export function findModel(models: readonly ModelInfo[] | undefined, want: string): ModelInfo | undefined {
  if (!models?.length || !want) return undefined;
  const w = want.trim().toLowerCase();
  return models.find((m) => m.id.toLowerCase() === w) ?? models.find((m) => m.resolved?.toLowerCase() === w) ?? models.find((m) => m.name.toLowerCase() === w);
}
