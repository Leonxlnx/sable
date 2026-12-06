import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  DEFAULT_ACCOUNT,
  PHONE_METHODS,
  SELF_UNDO_METHODS,
  WEB_METHODS,
  type AppSettings,
  type AppShow,
  type BridgeEvent,
  type Capabilities,
  type Effort,
  type FolderGroup,
  type ModelInfo,
  type Project,
  type ProviderId,
  type RateLimit,
  type RpcMethods,
  type RpcName,
  type SelfAsk,
  type SelfCall,
  type SelfIcon,
  type SelfMark,
  type SessionMeta,
  type SessionOptions,
  type ToolItem,
  type UserItem,
} from '../../shared/protocol';
import { BACKDROP_PRESETS, normalizeBackdrop, settingsSpot } from '../../shared/backdrop';
import { labelWord } from '../../shared/account-word';
import { workLabel } from '../../shared/work-label';
import { useFirst } from '../../shared/use-first';
import { isSessionWindow, isAllModelsWeekly } from '../../shared/limit-windows';
import { windowLine } from '../providers/limits-tool';
import { allowsEverything } from '../providers/browser-tool';
import { ALLOW_ALL_MODE } from '../providers/opencode-map';
import { oneLine } from '../providers/track-tool';
import { AGENT_NAMES, PANEL_TABS, SETTINGS_PAGES, type SelfTool, selfToolOf } from '../providers/self-tool';
import type { SessionRuntime } from './runtime';

/**
 * Sable's own tools, run in the bridge (`server/providers/self-tool.ts` names and describes them): the
 * chat's agent sees and operates the app by the same bridge methods the window calls, never a second
 * way to do a thing. The rules, decided with the owner (cook/briefs/self-r01.md):
 * - Reading (`sable_read`) always runs; it tells titles and states, never another chat's words, an
 *   email, a sign-in, or a path the sidebar does not show.
 * - Acting needs `AppSettings.selfControl` (absent means on), a step of the chat's own agent (a
 *   sub-agent's call, nested under a step, only reads), a mode that is not Plan, and for a turn begun
 *   from a phone or a browser only what that device may call itself.
 * - Starting a chat with a message, sending to another chat, moving a chat to another account and
 *   holding a Spare message ask the person on Sable's own card (in a mode that never asks it is
 *   answered as every other ask is); at most 3 chats started and 5 messages sent per turn.
 * - Never: a mode that never asks, deleting, accounts added or removed, sign-ins, credits, pushes,
 *   custom styles, another agent's model (a switch is the person's).
 * - Every change stands in the conversation as its step's words (`ToolItem.self`), with the calls that
 *   put it back where it can be undone (`self.undo`).
 */

export interface SelfAccount {
  id: string;
  /** The stored label (never told when it is an email). */
  label: string;
  plan?: string;
  signedIn: boolean;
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
  caps(provider: ProviderId, cwd: string): Promise<Capabilities | undefined>;
  /** What a desktop window shows now (the newest report), if any. */
  view(): { chats: string[]; panel?: string | null; settings?: string | null } | undefined;
  /** The folder chats without one go into. */
  chatsRoot(): string;
  log(...args: unknown[]): void;
}

type Result = { ok: boolean; text: string };
/** One chat to start, read and checked. */
interface StartPlan { provider: ProviderId; cwd?: string; chat: boolean; model?: string; mode: string; effort?: Effort; title?: string; message?: string; where: string; caps?: Capabilities }
type Act = Result & { mark?: SelfMark };

const no = (text: string): Act => ({ ok: false, text });
const MAX_LIST = 50;
const PAGE = 40;
const MESSAGE_MAX = 20_000;
const TITLE_MAX = 80;
export const TURN_CAPS = { started: 3, sent: 5 } as const;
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

/** The methods each action calls: a turn begun from a phone or a browser may only do what that device may call. */
const METHODS: Record<string, readonly RpcName[]> = {
  new: ['session.create', 'session.send'], send: ['session.send'], pin: ['session.update'], unpin: ['session.update'], archive: ['session.update'], unarchive: ['session.update'],
  read: ['session.update'], unread: ['session.update'], mute: ['session.update'], unmute: ['session.update'], rename: ['session.rename'],
  new_project: ['group.create'], rename_project: ['group.rename'], move_folder: ['project.arrange'], order: ['project.arrange'],
  move: ['session.switchAccount', 'session.setSwitchDue'], default: ['app.setSettings'], reset: ['limit.resetInAgent'], continue_at_reset: ['spare.atReset'], spare: ['spare.send'],
  backdrop: ['app.setSettings'], setting: ['app.setSettings'], model: ['session.setModel', 'session.setEffort', 'session.setSpeed'], customize: ['custom.open'],
  open: [], show: [],
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const quote = (t: string) => `"${oneLine(t, 60)}"`;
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

/** A mode that never asks (Bypass, Full access, Allow all). */
export function neverAsks(mode: string | undefined, caps?: Capabilities): boolean {
  return caps?.modes.find((m) => m.id === mode)?.tone === 'danger' || allowsEverything(mode) || mode === ALLOW_ALL_MODE;
}

/** A chat's state in the sidebar's words: what it does, else waiting, failed or at rest. */
export function chatState(s: SessionMeta): string {
  const work = workLabel(s);
  if (s.status === 'running' || s.status === 'starting') return `working${s.activity ? `: ${oneLine(s.activity, 60)}` : ''}${work ? ` (${work})` : ''}`;
  if (s.status === 'awaiting') return 'waiting for the person';
  if (work) return work;
  if (s.limitWait) return 'waiting on a limit';
  if (s.status === 'error') return 'failed';
  return 'at rest';
}

export class SelfControl {
  /** What the running turn of each chat has started and sent (`TURN_CAPS`), keyed by the turn's start. */
  private counts = new WeakMap<SessionRuntime, { turn: number; started: number; sent: number }>();

  constructor(private host: SelfHost) {}

  /** One call of a tool. `stepId`: the call's own step, when the agent says it. */
  async run(rt: SessionRuntime, tool: SelfTool, args: unknown, stepId?: string, signal?: AbortSignal): Promise<Result> {
    try {
      if (rt.meta.custom) return no('The Customize chat has none of these tools.');
      const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
      if (tool === 'sable_read') return { ok: true, text: await this.read(rt, a) };
      if (this.host.settings().selfControl === false) return no(SELF_OFF);
      const step = await this.findStep(rt, tool, stepId);
      if (!step) return no('Sable could not tell which step asked: nothing was changed.');
      // A sub-agent's call stands under its parent's step: it only reads.
      if (step.parentId) return no('A sub-agent only reads Sable (sable_read). Nothing was changed: leave the change to the main agent.');
      const action = str(a.action);
      if (!(action in METHODS)) return no(`Unknown action${action ? ` "${oneLine(action, 30)}"` : ''}: see the tool's description.`);
      // Plan mode changes nothing: only what the window shows may change.
      const planning = rt.caps?.modes.find((m) => m.id === rt.workMode)?.tone === 'plan' || rt.workMode === 'plan';
      if (planning && action !== 'open' && action !== 'show') return no('This chat is in Plan mode, where Sable changes nothing. Ask again once the plan is approved.');
      const device = this.sender(rt, step);
      if (device) {
        const allowed: readonly string[] = device === 'web' ? WEB_METHODS : PHONE_METHODS;
        if (!METHODS[action].every((m) => allowed.includes(m))) return no(`This turn was asked from the ${device === 'web' ? 'browser' : 'phone'}, where Sable does not do that: the person does it at the desktop.`);
      }
      const r = await this.act(rt, tool, action, a, step, signal);
      if (r.mark) rt.patch<ToolItem>(step.id, { self: r.mark });
      return { ok: r.ok, text: r.text };
    } catch (err) {
      this.host.log('self tool failed', err);
      return no(`Nothing was changed: ${(err as Error)?.message ?? String(err)}`);
    }
  }

  /** Puts back what a step changed (`ToolItem.self.undo`), once; the calls come from the bridge's own copy of the step. */
  async undo(rt: SessionRuntime, itemId: string): Promise<{ ok: boolean; error?: string }> {
    const step = rt.get<ToolItem>(itemId);
    const mark = step?.type === 'tool' && selfToolOf(step.name) ? step.self : undefined;
    if (!mark?.undo?.length) return { ok: false, error: 'There is nothing to undo here.' };
    if (mark.undone) return { ok: false, error: 'It was undone already.' };
    for (const c of mark.undo) if (!(SELF_UNDO_METHODS as readonly string[]).includes(c.method)) return { ok: false, error: 'There is nothing to undo here.' };
    rt.patch<ToolItem>(itemId, { self: { ...mark, undone: true } });
    try {
      for (const c of mark.undo) await this.host.call(c.method, c.params as never);
      return { ok: true };
    } catch (err) {
      rt.patch<ToolItem>(itemId, { self: { ...mark, undone: false } });
      return { ok: false, error: `It could not be undone: ${(err as Error)?.message ?? err}` };
    }
  }

  // ── who asked ──

  /** The call's step: by its id (waiting a moment for the stream to bring it), else the newest unclaimed call of this tool. */
  private async findStep(rt: SessionRuntime, tool: SelfTool, stepId?: string): Promise<ToolItem | undefined> {
    for (let i = 0; i < 30; i++) {
      if (stepId) {
        const it = rt.get<ToolItem>(stepId);
        if (it?.type === 'tool') return it;
      } else {
        const it = rt.items.findLast((x): x is ToolItem => x.type === 'tool' && selfToolOf(x.name) === tool && !x.self && (x.status === 'running' || x.status === 'pending'));
        if (it) return it;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    return undefined;
  }

  /** The device the person used for the turn's message, when not the desktop. */
  private sender(rt: SessionRuntime, step: ToolItem): 'phone' | 'web' | undefined {
    const at = rt.items.indexOf(step);
    for (let i = (at < 0 ? rt.items.length : at) - 1; i >= 0; i--) {
      const it = rt.items[i];
      if (it.type !== 'user' || it.parentId || it.state === 'queued') continue;
      const ph = (it as UserItem).phoneSender;
      return ph ? (ph.kind === 'web' ? 'web' : 'phone') : undefined;
    }
    return undefined;
  }

  /** Counts a start or a send of the running turn; false past the cap. */
  private take(rt: SessionRuntime, what: 'started' | 'sent', n = 1): boolean {
    let c = this.counts.get(rt);
    if (!c || c.turn !== rt.turnStartedAt) this.counts.set(rt, (c = { turn: rt.turnStartedAt, started: 0, sent: 0 }));
    if (c[what] + n > TURN_CAPS[what]) return false;
    c[what] += n;
    return true;
  }

  /** Sable's own card for a request that needs the person; in a mode that never asks, answered as every ask is. */
  private async ask(rt: SessionRuntime, step: ToolItem, title: string, allow: string, ask: SelfAsk, signal?: AbortSignal): Promise<{ yes: boolean; said?: string }> {
    if (rt.answersAtOnce(neverAsks(rt.workMode, rt.caps))) return { yes: true };
    rt.patch<ToolItem>(step.id, { status: 'awaiting' });
    const description = ask.lines.map((l) => (l.text ? `${l.head}:\n${l.text}` : l.head)).join('\n\n');
    const answer = await rt.requestPermission(
      { itemId: step.id, toolName: step.name, kind: 'other', title, description, detail: { selfAsk: ask }, options: [{ id: 'allow', label: allow, tone: 'allow' }, { id: 'deny', label: 'Deny', hint: 'Tell the agent what to do instead', tone: 'deny' }], allowFeedback: true },
      signal,
    );
    if (rt.get<ToolItem>(step.id)?.status === 'awaiting') rt.patch<ToolItem>(step.id, { status: 'running' });
    if (!answer || answer.optionId === 'deny') return { yes: false, said: answer?.message?.trim() };
    return { yes: true };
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
    const p = this.host.projects().find((x) => norm(x.path) === norm(dir));
    return p ? `${p.name} (${p.path})` : dir;
  }

  /** A folder the sidebar shows: a project's folder or the folder of a chat. */
  private knownFolder(want: string): string | undefined {
    if (!want) return undefined;
    const n = norm(want);
    const p = this.host.projects().find((x) => !x.hidden && (norm(x.path) === n || x.name.toLowerCase() === want.toLowerCase()));
    if (p) return p.path;
    return this.host.sessions().find((s) => !s.chat && !s.lane && !s.custom && norm(s.cwd) === n)?.cwd;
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
    if (about === 'chats') return await this.readChats(a);
    if (about === 'accounts') return this.readAccounts(rt);
    if (about === 'settings') return this.readSettings(rt);
    const other = a.chat !== undefined ? this.chat(a.chat) : undefined;
    if (a.chat !== undefined && !other) return 'No chat has that id: read about "chats" for the ids.';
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
      `Account: ${this.accountName(accounts, s.accountId)}${accounts.length > 1 ? ` (of ${accounts.length})` : ''}.${s.switchDue?.kind === 'account' ? ` Moves to ${this.accountName(accounts, s.switchDue.accountId)} after this turn.` : ''}`,
      `Folder: ${this.folderOf(s)}.`,
      `Status: ${chatState(s)}.${s.pinned ? ' Pinned.' : ''}${s.archived ? ' Archived.' : ''}${s.unread ? ' Unread.' : ''}${s.muted ? ' Muted.' : ''}`,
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

  private async readChats(a: Record<string, unknown>): Promise<string> {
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
      lines.push(`- ${s.id} ${quote(s.title)} · ${this.agentName(s.provider)} · ${this.folderOf(s)} · ${chatState(s)}${flags ? ` · ${flags}` : ''}${s.accountId && s.accountId !== DEFAULT_ACCOUNT ? ` · account ${names.get(s.provider) ? this.accountName(names.get(s.provider)!, s.accountId) : s.accountId}` : ''} · ${ago(now - s.updatedAt)}`);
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
        lines.push(`- ${this.accountName(list, acc.id)} (id ${acc.id})${acc.plan ? `, ${oneLine(acc.plan, 30)}` : ''}${marks ? ` [${marks}]` : ''}: ${acc.signedIn ? windows || 'no plan windows known' : 'not signed in'}`);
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
    lines.push('', `This chat's model (sable_app model): ${models.length ? models.map((m) => `${m.name} (${m.id})${m.efforts?.length ? ` efforts ${m.efforts.join('/')}` : ''}${m.speeds?.length ? ` speeds standard/${m.speeds.map((x) => x.id).join('/')}` : ''}`).join('; ') : 'the list is not known yet'}.`);
    const modes = caps?.modes.filter((m) => !neverAsks(m.id, caps)) ?? [];
    if (modes.length) lines.push(`Modes a new ${this.agentName(rt.meta.provider)} chat may start in: ${modes.map((m) => `${m.name} (${m.id})`).join(', ')}.`);
    lines.push('', `Side panel tabs (sable_app show panel): ${PANEL_TABS.join(', ')}. Settings pages (show settings): ${SETTINGS_PAGES.join(', ')}.`);
    return lines.join('\n');
  }

  // ── acting ──

  private act(rt: SessionRuntime, tool: SelfTool, action: string, a: Record<string, unknown>, step: ToolItem, signal?: AbortSignal): Promise<Act> {
    const ok = (tool === 'sable_chats' && ['open', 'new', 'send', 'pin', 'unpin', 'rename', 'archive', 'unarchive', 'read', 'unread', 'mute', 'unmute', 'new_project', 'rename_project', 'move_folder', 'order'].includes(action))
      || (tool === 'sable_accounts' && ['move', 'default', 'reset', 'continue_at_reset', 'spare'].includes(action))
      || (tool === 'sable_app' && ['backdrop', 'setting', 'model', 'show', 'customize'].includes(action));
    if (!ok) return Promise.resolve(no(`${tool} has no action "${oneLine(action, 30)}".`));
    switch (action) {
      case 'open': return this.open(a);
      case 'new': return this.start(rt, a, step, signal);
      case 'send': return this.send(rt, a, step, signal);
      case 'pin': case 'unpin': case 'archive': case 'unarchive': case 'read': case 'unread': case 'mute': case 'unmute': return this.flag(action, a);
      case 'rename': return this.rename(a);
      case 'new_project': return this.newProject(a);
      case 'rename_project': return this.renameProject(a);
      case 'move_folder': return this.moveFolder(a);
      case 'order': return this.order(a);
      case 'move': return this.move(rt, a, step, signal);
      case 'default': return this.setDefault(rt, a);
      case 'reset': return this.reset(rt, a);
      case 'continue_at_reset': return this.atReset(rt, a);
      case 'spare': return this.spare(rt, a, step, signal);
      case 'backdrop': return this.backdrop(a);
      case 'setting': return this.setting(a);
      case 'model': return this.model(rt, a);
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
    return { ok: true, text: `Opened ${quote(s.title)} on screen.`, mark: { change: `Opened ${quote(s.title)}`, icon: 'chat', chat: s.id } };
  }

  /** One chat to start, read and checked: its agent, folder, model, mode, effort, title and first message. */
  private async plan(rt: SessionRuntime, a: Record<string, unknown>): Promise<StartPlan | string> {
    const agents = this.host.agents().filter((x) => x.installed);
    const provider = (str(a.agent) || this.host.settings().defaultProvider) as ProviderId;
    if (!AGENT_NAMES.includes(provider as never) || !agents.some((x) => x.id === provider)) return `${str(a.agent) || 'That agent'} is not installed here: ${agents.map((x) => x.id).join(', ')}.`;
    const want = str(a.folder);
    const chat = !want || want.toLowerCase() === 'none';
    const cwd = chat ? undefined : this.knownFolder(want);
    if (!chat && !cwd) return `${quote(want)} is not a folder in the sidebar: give one from sable_read chats, or "none" for a chat of its own.`;
    const caps = await this.host.caps(provider, cwd ?? this.host.chatsRoot()).catch(() => undefined);
    let model: string | undefined;
    if (str(a.model)) {
      const m = findModel(caps?.models, str(a.model));
      if (!m) return `${this.agentName(provider)} has no model ${quote(str(a.model))}${caps?.models.length ? `: ${caps.models.slice(0, 12).map((x) => x.id).join(', ')}` : ''}.`;
      model = m.id;
    }
    const st = this.host.settings();
    const askedMode = str(a.mode);
    if (askedMode && (neverAsks(askedMode, caps) || (caps && !caps.modes.some((m) => m.id === askedMode)))) return neverAsks(askedMode, caps) ? 'A chat Sable starts for you never starts in a mode that never asks: pick a mode that asks.' : `${this.agentName(provider)} has no mode ${quote(askedMode)}.`;
    const fallback = st.defaultModes[provider];
    const safe = (m?: string) => !!m && !neverAsks(m, caps) && (!caps || caps.modes.some((x) => x.id === m));
    const mode = askedMode || (safe(fallback) ? fallback! : caps?.modes.find((m) => m.tone === 'ask')?.id ?? 'default');
    let effort: Effort | undefined;
    if (str(a.effort)) {
      const m = findModel(caps?.models, model ?? st.defaultModels[provider] ?? '') ?? caps?.models.find((x) => x.isDefault);
      const e = str(a.effort).toLowerCase() as Effort;
      if (m?.efforts?.length && !m.efforts.includes(e)) return `${m.name} has no effort ${quote(e)}: ${m.efforts.join(', ')}.`;
      effort = e;
    }
    const title = str(a.title) ? oneLine(str(a.title), TITLE_MAX) : undefined;
    const message = typeof a.message === 'string' && a.message.trim() ? a.message.trim() : undefined;
    if (message && message.length > MESSAGE_MAX) return `The message is too long (at most ${MESSAGE_MAX} characters).`;
    const where = chat ? 'a chat of its own' : this.folderName(cwd!);
    return { provider, cwd, chat, model, mode, effort, title, message, where, caps };
  }

  private async start(rt: SessionRuntime, a: Record<string, unknown>, step: ToolItem, signal?: AbortSignal): Promise<Act> {
    const many = Array.isArray(a.starts) ? a.starts : [a];
    if (!many.length) return no('Nothing to start.');
    if (many.length > TURN_CAPS.started) return no(`At most ${TURN_CAPS.started} chats are started in a turn.`);
    const plans: StartPlan[] = [];
    for (const one of many) {
      const p = await this.plan(rt, (one && typeof one === 'object' ? one : {}) as Record<string, unknown>);
      if (typeof p === 'string') return no(`Nothing was started: ${p}`);
      plans.push(p);
    }
    if (!this.take(rt, 'started', plans.length)) return no(`At most ${TURN_CAPS.started} chats are started in a turn: nothing was started.`);
    const words = (p: StartPlan) => {
      const model = p.model ? findModel(p.caps?.models, p.model)?.name ?? p.model : undefined;
      const mode = p.caps?.modes.find((m) => m.id === p.mode)?.name ?? p.mode;
      return [p.title ? quote(p.title) : 'A new chat', this.agentName(p.provider), p.chat ? 'a folder of its own' : p.where, model, p.effort && `${p.effort} effort`, mode].filter(Boolean).join(' · ');
    };
    if (plans.some((p) => p.message)) {
      const title = plans.length === 1 ? 'Start a chat' : `Start ${plans.length} chats`;
      const answer = await this.ask(rt, step, title, title, { lines: plans.map((p) => ({ head: words(p), ...(p.message ? { text: p.message } : {}) })) }, signal);
      if (!answer.yes) {
        const c = this.counts.get(rt);
        if (c) c.started -= plans.length;
        return no(`The person did not allow it: nothing was started.${answer.said ? ` They said: ${answer.said}` : ''}`);
      }
    }
    const made: { id: string; title: string; sent: boolean }[] = [];
    for (const p of plans) {
      const snap = await this.host.call('session.create', { provider: p.provider, cwd: p.cwd ?? this.host.chatsRoot(), ...(p.chat ? { chat: { text: p.message ?? p.title } } : {}), ...(p.model ? { model: p.model } : {}), mode: p.mode, ...(p.effort ? { effort: p.effort } : {}), ...(p.title ? { title: p.title } : {}), early: true });
      const id = snap.session.id;
      let sent = false;
      if (p.message) {
        const r = await this.host.call('session.send', { sessionId: id, text: p.message, submitId: randomUUID() });
        sent = r.ok;
      }
      made.push({ id, title: this.host.runtime(id)?.meta.title ?? p.title ?? 'New chat', sent });
    }
    if (a.show === true && made.length) this.show1({ kind: 'chat', sessionId: made[made.length - 1].id });
    const list = made.map((m) => `${m.id} ${quote(m.title)}${m.sent ? ', its first message sent' : ''}`).join('; ');
    return {
      ok: true,
      text: `Started ${plural(made.length, 'chat')}: ${list}. To take one back, archive it (sable_chats archive).`,
      mark: { change: made.length === 1 ? `Started ${quote(made[0].title)}` : `Started ${made.length} chats`, icon: 'chat', chat: made[made.length - 1].id },
    };
  }

  private async send(rt: SessionRuntime, a: Record<string, unknown>, step: ToolItem, signal?: AbortSignal): Promise<Act> {
    const s = this.chat(a.chat);
    if (!s) return no('No chat has that id: read about "chats" for the ids.');
    if (s.id === rt.id) return no('That is this chat: answer here instead.');
    if (s.custom) return no('The Customize chat takes messages from the person only.');
    const text = typeof a.message === 'string' ? a.message.trim() : '';
    if (!text) return no('The message is empty.');
    if (text.length > MESSAGE_MAX) return no(`The message is too long (at most ${MESSAGE_MAX} characters).`);
    if (!this.take(rt, 'sent')) return no(`At most ${TURN_CAPS.sent} messages are sent to other chats in a turn: this one was not sent.`);
    const steer = a.steer === true;
    const answer = await this.ask(rt, step, `Send a message to ${quote(s.title)}`, 'Send', { lines: [{ head: `To ${quote(s.title)} (${this.agentName(s.provider)}, ${chatState(s)})${steer ? ', into its running turn' : ''}`, text }] }, signal);
    if (!answer.yes) {
      const c = this.counts.get(rt);
      if (c) c.sent -= 1;
      return no(`The person did not allow it: nothing was sent.${answer.said ? ` They said: ${answer.said}` : ''}`);
    }
    const r = await this.host.call('session.send', { sessionId: s.id, text, submitId: randomUUID(), ...(steer ? { steer: true } : {}) });
    if (!r.ok) return no(`It was not sent: ${r.error ?? 'the chat refused it'}.`);
    const how = r.queued ? 'queued behind its running turn' : steer ? 'steered into its running turn' : 'sent';
    return { ok: true, text: `Message ${how} in ${quote(s.title)}. Its answer stays in that chat: you do not see it.`, mark: { change: `Sent a message to ${quote(s.title)}`, icon: 'send', chat: s.id } };
  }

  private async flag(action: string, a: Record<string, unknown>): Promise<Act> {
    const ids = strs(a.chats ?? a.chat);
    if (typeof ids === 'string') return no(ids);
    if (!ids.length) return no('Name the chats (`chats`: ids from sable_read chats).');
    const metas = ids.map((id) => this.chat(id));
    const missing = ids.filter((_, i) => !metas[i] || metas[i]!.custom);
    if (missing.length) return no(`No chat has the id ${missing.slice(0, 3).join(', ')}: nothing was changed.`);
    const FIELD: Record<string, ['pinned' | 'archived' | 'unread' | 'muted', boolean]> = { pin: ['pinned', true], unpin: ['pinned', false], archive: ['archived', true], unarchive: ['archived', false], read: ['unread', false], unread: ['unread', true], mute: ['muted', true], unmute: ['muted', false] };
    const [key, value] = FIELD[action];
    const changed = metas.filter((s): s is SessionMeta => !!s && !!s[key] !== value);
    const undo: SelfCall[] = [];
    for (const s of changed) {
      const before = { pinned: !!s.pinned, archived: !!s.archived, unread: !!s.unread, muted: !!s.muted };
      // Pinning an archived chat takes it out of the archive, as the window does.
      const patch = { [key]: value, ...(action === 'pin' && s.archived ? { archived: false } : {}) };
      await this.host.call('session.update', { sessionId: s.id, patch });
      const back = Object.fromEntries(Object.keys(patch).map((k) => [k, before[k as keyof typeof before]]));
      undo.push({ method: 'session.update', params: { sessionId: s.id, patch: back } });
    }
    const VERB: Record<string, string> = { pin: 'Pinned', unpin: 'Unpinned', archive: 'Archived', unarchive: 'Unarchived', read: 'Marked read', unread: 'Marked unread', mute: 'Muted', unmute: 'Unmuted' };
    const ICON: Record<string, SelfIcon> = { pin: 'pin', unpin: 'pin', archive: 'archive', unarchive: 'archive', read: 'read', unread: 'read', mute: 'mute', unmute: 'mute' };
    if (!changed.length) return { ok: true, text: `Nothing to change: ${ids.length === 1 ? 'it was' : 'they were'} already ${VERB[action].toLowerCase()}.` };
    const what = changed.length === 1 ? quote(changed[0].title) : plural(changed.length, 'chat');
    return { ok: true, text: `${VERB[action]} ${what}. The step's Undo puts it back.`, mark: { change: `${VERB[action]} ${what}`, icon: ICON[action], undo, ...(changed.length === 1 ? { chat: changed[0].id } : {}) } };
  }

  private async rename(a: Record<string, unknown>): Promise<Act> {
    const s = this.chat(a.chat);
    if (!s || s.custom) return no('No chat has that id: read about "chats" for the ids.');
    const title = oneLine(str(a.title), TITLE_MAX);
    if (!title) return no('Give the new `title`.');
    // The chat's record changes in place: what it was is read first.
    const old = s.title;
    if (title === old) return { ok: true, text: 'It already has that title.' };
    await this.host.call('session.rename', { sessionId: s.id, title });
    return { ok: true, text: `Renamed ${quote(old)} to ${quote(title)}. The step's Undo puts the old title back.`, mark: { change: `Renamed ${quote(old)} to ${quote(title)}`, icon: 'rename', chat: s.id, undo: [{ method: 'session.rename', params: { sessionId: s.id, title: old } }] } };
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

  private async newProject(a: Record<string, unknown>): Promise<Act> {
    const name = oneLine(str(a.name), 60);
    if (!name) return no('Give the project a `name`.');
    const paths = this.folders(a.folders);
    if (typeof paths === 'string') return no(`No project was made: ${paths}`);
    const before = this.arrangement();
    // Projects are not pinned: a pinned folder that starts one is unpinned, as the window does.
    for (const p of this.host.projects().filter((x) => x.pinned && paths.some((f) => norm(f) === norm(x.path)))) await this.host.call('project.pin', { path: p.path, pinned: false });
    const g = await this.host.call('group.create', { name, paths });
    return {
      ok: true,
      text: `Made the project ${quote(g.name)} (id ${g.id})${paths.length ? ` with ${plural(paths.length, 'folder')}` : ''}. The step's Undo removes it again (its folders stay).`,
      mark: { change: `Made the project ${quote(g.name)}`, icon: 'project', undo: [{ method: 'group.remove', params: { id: g.id } }, { method: 'project.arrange', params: before }] },
    };
  }

  private async renameProject(a: Record<string, unknown>): Promise<Act> {
    const g = this.group(str(a.project));
    if (!g) return no('No project has that id: read about "chats" for the projects.');
    const name = oneLine(str(a.name), 60);
    if (!name) return no('Give the new `name`.');
    const old = g.name;
    await this.host.call('group.rename', { id: g.id, name });
    return { ok: true, text: `Renamed the project ${quote(old)} to ${quote(name)}.`, mark: { change: `Renamed the project ${quote(old)} to ${quote(name)}`, icon: 'project', undo: [{ method: 'group.rename', params: { id: g.id, name: old } }] } };
  }

  private async moveFolder(a: Record<string, unknown>): Promise<Act> {
    const folder = this.knownFolder(str(a.folder));
    if (!folder) return no('That is not a folder in the sidebar: give one from sable_read chats.');
    const want = str(a.project);
    const out = !want || want.toLowerCase() === 'none';
    const g = out ? undefined : this.group(want);
    if (!out && !g) return no('No project has that id: read about "chats" for the projects.');
    const before = this.arrangement();
    const current = this.host.projects().find((p) => norm(p.path) === norm(folder));
    if (out) {
      if (!current?.group) return { ok: true, text: 'The folder is in no project already.' };
      const top = [...before.top];
      const at = top.indexOf(`group:${current.group}`);
      top.splice(at < 0 ? top.length : at + 1, 0, folder);
      await this.host.call('project.arrange', { top });
    } else {
      if (current?.group === g!.id) return { ok: true, text: `It is in ${quote(g!.name)} already.` };
      if (current?.pinned) await this.host.call('project.pin', { path: folder, pinned: false });
      await this.host.call('project.arrange', { inside: { [g!.id]: [...(before.inside[g!.id] ?? []).filter((p) => norm(p) !== norm(folder)), folder] } });
    }
    const name = this.host.projects().find((p) => norm(p.path) === norm(folder))?.name ?? path.basename(folder);
    const change = out ? `Took ${quote(name)} out of its project` : `Moved ${quote(name)} into ${quote(g!.name)}`;
    return { ok: true, text: `${change}. The step's Undo puts it back.`, mark: { change, icon: 'project', undo: [{ method: 'project.arrange', params: before }] } };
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
    const undo: SelfCall[] = [{ method: 'project.arrange', params: before }];
    const st = this.host.settings();
    if ((st.folderOrder ?? 'manual') !== 'manual') {
      // A manual order shows only in the manual folder order, as a drop in the sidebar switches it.
      await this.host.call('app.setSettings', { patch: { folderOrder: 'manual' } });
      undo.push({ method: 'app.setSettings', params: { patch: { folderOrder: st.folderOrder } } });
    }
    await this.host.call('project.arrange', { top });
    return { ok: true, text: `Ordered the sidebar: ${plural(top.length, 'entry', 'entries')} first, the rest after them.`, mark: { change: `Ordered the sidebar`, icon: 'project', undo } };
  }

  private async move(rt: SessionRuntime, a: Record<string, unknown>, step: ToolItem, signal?: AbortSignal): Promise<Act> {
    const s = a.chat !== undefined ? this.chat(a.chat) : rt.meta;
    if (!s || s.custom) return no('No chat has that id: read about "chats" for the ids.');
    const list = await this.host.accounts(s.provider);
    const to = this.findAccount(list, str(a.account));
    if (!to) return no(`${this.agentName(s.provider)} has no account ${quote(str(a.account))}: ${list.map((x, i) => labelWord(x.label) ?? `Account ${i + 1}`).join(', ')}.`);
    if (to.id === (s.accountId ?? DEFAULT_ACCOUNT)) return { ok: true, text: `It already runs on ${this.accountName(list, to.id)}.` };
    if (!to.signedIn) return no(`${this.accountName(list, to.id)} is not signed in: the person signs in from the account menu.`);
    const name = this.accountName(list, to.id);
    const self = s.id === rt.id;
    const target = self ? 'this chat' : quote(s.title);
    const target2 = self ? 'This chat' : quote(s.title);
    const busy = this.host.runtime(s.id)?.turnActive || s.status === 'running' || s.status === 'starting' || self;
    const answer = await this.ask(rt, step, `Move ${target} to ${name}`, 'Move', { lines: [{ head: `${target2} moves from ${this.accountName(list, s.accountId)} to ${name}${busy ? ' once its turn is over' : ''}` }] }, signal);
    if (!answer.yes) return no(`The person did not allow it: the chat stays where it is.${answer.said ? ` They said: ${answer.said}` : ''}`);
    if (busy) {
      // A chat at work moves when its turn is over, as a pick in the account menu does ("After this turn").
      const r = await this.host.call('session.setSwitchDue', { sessionId: s.id, due: { kind: 'account', accountId: to.id } });
      if (!r.ok) return no('It will not move: the move was refused.');
      return { ok: true, text: `${target2} moves to ${name} once its turn is over (yours ends when you stop). To move it back, ask the person or move it again.`, mark: { change: `${target2} moves to ${name} after this turn`, icon: 'account', chat: s.id } };
    }
    const r = await this.host.call('session.switchAccount', { sessionId: s.id, accountId: to.id });
    if (!r.ok) return no(`It did not move: ${r.message ?? 'the move was refused'}.`);
    return { ok: true, text: `Moved ${target} to ${name}${r.compacting ? ' (it compacts first)' : ''}.`, mark: { change: `Moved ${target} to ${name}`, icon: 'account', chat: s.id } };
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
    const prev = this.host.settings().defaultAccounts;
    if (this.host.defaultAccount(provider) === to.id && prev?.[provider] === to.id) return { ok: true, text: `New ${this.agentName(provider)} chats start on ${this.accountName(list, to.id)} already.` };
    await this.host.call('app.setSettings', { patch: { defaultAccounts: { ...prev, [provider]: to.id } } });
    const change = `New ${this.agentName(provider)} chats start on ${this.accountName(list, to.id)}`;
    return { ok: true, text: `${change}. The step's Undo puts it back.`, mark: { change, icon: 'account', undo: [{ method: 'app.setSettings', params: { patch: { defaultAccounts: prev ?? {} } } }] } };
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
    const s = a.chat !== undefined ? this.chat(a.chat) : rt.meta;
    if (!s || s.custom) return no('No chat has that id.');
    if (!s.limitWait) return no('That chat waits on no limit card.');
    const r = await this.host.call('spare.atReset', { sessionId: s.id });
    if (!r.ok) return no(r.error ?? 'It could not wait for the reset.');
    return { ok: true, text: `${quote(s.title)} carries on by itself when the window resets.`, mark: { change: `${quote(s.title)} continues at the reset`, icon: 'reset', chat: s.id } };
  }

  private async spare(rt: SessionRuntime, a: Record<string, unknown>, step: ToolItem, signal?: AbortSignal): Promise<Act> {
    const text = typeof a.message === 'string' ? a.message.trim() : '';
    if (!text) return no('The message is empty.');
    if (text.length > MESSAGE_MAX) return no(`The message is too long (at most ${MESSAGE_MAX} characters).`);
    const answer = await this.ask(rt, step, 'Hold a message for spare quota', 'Hold it', { lines: [{ head: 'Sent to this chat once an account has quota that would expire unused', text }] }, signal);
    if (!answer.yes) return no(`The person did not allow it: nothing is held.${answer.said ? ` They said: ${answer.said}` : ''}`);
    const r = await this.host.call('spare.send', { sessionId: rt.id, text });
    if (!r.ok) return no(r.error ?? 'It could not be held.');
    return { ok: true, text: 'The message waits in the queue until an account has spare quota; the person can send or cancel it there.', mark: { change: 'Held a message for spare quota', icon: 'send' } };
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
    // Figures are said as stored (normalized), after the config is checked.
    const figures: [string, string][] = [];
    const num = (k: string, field: string, words: string) => {
      if (b[k] === undefined) return;
      const v = Number(b[k]);
      if (!Number.isFinite(v)) return;
      next[field] = v;
      figures.push([field, words]);
    };
    for (const k of ['pattern', 'style', 'colour'] as const) if (typeof b[k] === 'string') { next[k] = str(b[k]).toLowerCase(); said.push(`${k} ${str(b[k]).toLowerCase()}`); }
    num('hue', 'hue', 'hue'); num('saturation', 'saturation', 'saturation'); num('amount', 'amount', 'amount'); num('chat_amount', 'sessionAmount', 'chat amount');
    num('speed', 'speed', 'speed'); num('detail', 'detail', 'detail'); num('angle', 'angle', 'angle');
    if (b.reach !== undefined || b.focus_x !== undefined || b.focus_y !== undefined) {
      // Where home draws its light, as Settings writes it: the first change starts from what home shows.
      const spot = settingsSpot(base);
      next.focus = { x: b.focus_x !== undefined ? Number(b.focus_x) : spot.focus.x, y: b.focus_y !== undefined ? Number(b.focus_y) : spot.focus.y };
      next.reach = b.reach !== undefined ? Number(b.reach) : spot.reach;
      said.push(b.reach !== undefined ? `reach ${next.reach}` : 'focus moved');
    }
    if (typeof b.react === 'boolean') { next.react = b.react; said.push(`react ${b.react ? 'on' : 'off'}`); }
    if (b.off === true) { next.source = 'off'; said.push('off'); }
    else if (b.off === false || (b.preset !== undefined && before.source === 'off')) next.source = before.source === 'image' && b.off !== false ? 'image' : 'pattern';
    if (!said.length && !figures.length) return no('Say what to change in `backdrop` (a preset, or fields such as amount or speed).');
    const config = normalizeBackdrop(next, st.backdropImages.map((i) => i.id));
    for (const [field, words] of figures) said.push(`${words} ${(config as unknown as Record<string, unknown>)[field]}`);
    await this.host.call('app.setSettings', { patch: { backdropConfig: config } });
    const change = `Backdrop: ${said.join(', ')}`;
    return { ok: true, text: `${change}. Settings › Appearance shows it; the step's Undo puts the old backdrop back.`, mark: { change: oneLine(change, 80), icon: 'backdrop', undo: [{ method: 'app.setSettings', params: { patch: { backdropConfig: before } } }] } };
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
      const prev = st.sessionOptions;
      await this.host.call('app.setSettings', { patch: { sessionOptions: { ...prev, [agent]: { ...prev?.[agent], [cap.key]: bool } } } });
      const change = `${cap.what} ${bool ? 'on' : 'off'} for new ${this.agentName(agent)} chats`;
      return { ok: true, text: `${change}. This chat keeps its own (the person switches it in the top bar).`, mark: { change, icon: 'settings', undo: [{ method: 'app.setSettings', params: { patch: { sessionOptions: prev ?? {} } } }] } };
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
    return { ok: true, text: `${change}. The step's Undo puts it back.`, mark: { change: oneLine(change, 80), icon: 'settings', undo: [{ method: 'app.setSettings', params: { patch: { [def.key]: prev ?? null } } }] } };
  }

  private async model(rt: SessionRuntime, a: Record<string, unknown>): Promise<Act> {
    // The chat's record changes in place: what it was is read first.
    const s = { ...rt.meta };
    const models = rt.caps?.models ?? [];
    const undo: SelfCall[] = [];
    const said: string[] = [];
    let model: ModelInfo | undefined = findModel(models, s.model) ?? models.find((m) => m.isDefault);
    if (str(a.model)) {
      const m = findModel(models, str(a.model));
      if (!m) return no(`${this.agentName(s.provider)} has no model ${quote(str(a.model))} here${models.length ? `: ${models.slice(0, 12).map((x) => `${x.name} (${x.id})`).join(', ')}` : ''}. Another agent's model is the person's choice in the model menu.`);
      if (m.id !== s.model) {
        undo.push({ method: 'session.setModel', params: { sessionId: s.id, model: s.model } });
        await this.host.call('session.setModel', { sessionId: s.id, model: m.id });
        said.push(`Model: ${m.name}`);
      }
      model = m;
    }
    if (str(a.effort)) {
      const e = str(a.effort).toLowerCase() as Effort;
      if (!model?.efforts?.length || !model.efforts.includes(e)) return no(`${model?.name ?? 'This model'} has ${model?.efforts?.length ? `the efforts ${model.efforts.join(', ')}` : 'no effort levels'}.`);
      if (e !== s.effort) {
        undo.push({ method: 'session.setEffort', params: { sessionId: s.id, effort: s.effort } });
        await this.host.call('session.setEffort', { sessionId: s.id, effort: e });
        said.push(`Effort: ${e}`);
      }
    }
    if (str(a.speed)) {
      const want = str(a.speed).toLowerCase();
      const ok = want === 'standard' || model?.speeds?.some((x) => x.id === want);
      if (!ok) return no(`${model?.name ?? 'This model'} runs at ${['standard', ...(model?.speeds?.map((x) => x.id) ?? [])].join(' or ')}.`);
      if (want !== (s.speed ?? 'standard')) {
        undo.push({ method: 'session.setSpeed', params: { sessionId: s.id, speed: s.speed ?? 'standard' } });
        await this.host.call('session.setSpeed', { sessionId: s.id, speed: want });
        said.push(`Speed: ${want}`);
      }
    }
    if (!said.length) return { ok: true, text: 'Nothing to change: it runs so already.' };
    const change = said.join(', ');
    return { ok: true, text: `${change}, from the person's next message on (your turn keeps what it started with). The step's Undo puts it back.`, mark: { change, icon: 'model', undo: undo.reverse() } };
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
    const snap = await this.host.call('custom.open', {});
    this.show1({ kind: 'chat', sessionId: snap.session.id });
    return { ok: true, text: "Opened the Customize chat: the person tells that chat's agent how Sable should look. You cannot change custom styles yourself.", mark: { change: 'Opened Customize Sable', icon: 'settings', chat: snap.session.id } };
  }
}

/** A model by its id, the CLI's resolved id, or its name. */
export function findModel(models: readonly ModelInfo[] | undefined, want: string): ModelInfo | undefined {
  if (!models?.length || !want) return undefined;
  const w = want.trim().toLowerCase();
  return models.find((m) => m.id.toLowerCase() === w) ?? models.find((m) => m.resolved?.toLowerCase() === w) ?? models.find((m) => m.name.toLowerCase() === w);
}
