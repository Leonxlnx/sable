/**
 * OpenCode, through its Agent Client Protocol server (`opencode acp`): one process serves every
 * session, each session is an ACP session, and what the agent does streams back as
 * `session/update` notifications that are normalized into the same timeline as the other agents.
 *
 * OpenCode has no accounts of its own (it signs in to model providers, and runs on its free models
 * with no sign-in). Its plan limits are OpenCode Go's windows, read from the CLI (`limits()`). It
 * takes no message mid-turn: a message sent while it works waits in the queue.
 */
import { existsSync } from 'node:fs';
import { amended } from '../core/caps-guess';
import { homedir } from 'node:os';
import path from 'node:path';
import type {
  Capabilities,
  ContextBreakdown,
  Effort,
  HistoryEntry,
  McpServerInfo,
  ModelInfo,
  ProviderInfo,
  RateLimit,
  TextItem,
  ThinkingItem,
  ToolItem,
  TurnItem,
  UserItem,
} from '../../shared/protocol';
import { agentOrigin } from '../../shared/protocol';
import { nativeBatchPrompt, nativePersonalWords, UNTIL_INPUT_END, readDelegateIds } from '../../shared/synthetic';
import { lostLine, type SessionRuntime } from '../core/runtime';
import { runCli } from '../util/proc';
import { openCodeConfig } from '../services/config';
import { openConsole, type ConsoleWindow } from '../util/console';
import { AcpClient, AcpError, type AcpExit } from './opencode-acp';
import {
  ALLOW_ALL_MODE,
  MODES,
  agentModeFor,
  commandsOf,
  describeCall,
  effortsOf,
  inputOf,
  locationPath,
  modelsOf,
  mapGoLimits,
  permissionScope,
  parseAuthList,
  promptBlocks,
  resultOf,
  statusOf,
  todosOf,
} from './opencode-map';
import type { Provider, ProviderContext, ProviderSession, SendOptions } from './types';
import { VERSION } from '../version';

/** How long a read of the plan limits is reused when nothing forces a new one. */
const LIMITS_TTL_MS = 60_000;

type Obj = Record<string, any>;

/** How long the process runs on with no session open before it is stopped. */
const IDLE_STOP_MS = 60_000;
/** How long a probe's capabilities stay fresh. */
const CAPS_TTL_MS = 10 * 60_000;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface CapsInfo {
  models: ModelInfo[];
  efforts?: Effort[];
  commands: Capabilities['commands'];
  at: number;
}

export class OpenCodeProvider implements Provider {
  readonly id = 'opencode' as const;
  readonly name = 'OpenCode';

  /** ACP session id → session */
  readonly sessions = new Map<string, OpenCodeSession>();
  /** Process ownership also covers a pending resume and a stopped prompt outside the routing table. */
  readonly attached = new Map<OpenCodeSession, AcpClient>();
  private acp: AcpClient | null = null;
  private starting: Promise<AcpClient> | null = null;
  private disposed = false;
  private idleTimer?: NodeJS.Timeout;
  private versionCache?: { installed: boolean; version?: string; problem?: string };
  private limitsRead?: { at: number; run: Promise<RateLimit[]> };
  private capsCache?: CapsInfo;
  private capsLoading?: Promise<CapsInfo>;
  /** Commands announced by a session the provider itself opened to read the capabilities. */
  private probeCommands = new Map<string, Capabilities['commands']>();
  private login_?: { window: ConsoleWindow; cancelled: boolean };

  constructor(readonly ctx: ProviderContext) {}

  configHome(): string {
    return process.env.XDG_DATA_HOME ? path.join(process.env.XDG_DATA_HOME, 'opencode') : path.join(homedir(), '.local', 'share', 'opencode');
  }

  // ── process ──

  async client(): Promise<AcpClient> {
    if (this.disposed) throw new Error('OpenCode provider is shut down');
    this.armIdle();
    if (this.acp?.alive) return this.acp;
    if (!this.starting) {
      this.starting = AcpClient.start({ log: this.ctx.log, clientVersion: VERSION })
        .then(async (acp) => {
          if (this.disposed) {
            await acp.close();
            throw new Error('OpenCode provider is shut down');
          }
          acp.onNotification = (m, p) => { if (this.acp === acp) this.onNotification(m, p); };
          acp.onRequest = (m, p) => this.acp === acp ? this.onRequest(m, p) : Promise.resolve({ outcome: { outcome: 'cancelled' } });
          acp.onExit = (info) => this.onExit(acp, info);
          this.acp = acp;
          return acp;
        })
        .finally(() => {
          this.starting = null;
        });
    }
    return this.starting;
  }

  /** The process stopped answering (a stopped prompt that never ends): it is stopped; each chat opens again with its next message. */
  abandon(acp: AcpClient) {
    this.ctx.log('[opencode] giving up the process');
    if (this.acp === acp) this.acp = null;
    // Detach every chat before one can resume on the replacement. The old child's eventual exit
    // then owns no sessions, even if a resumed conversation has the same ACP session id.
    this.detach(acp, 'closed', 'OpenCode did not answer Stop.');
    void acp.close().catch(() => {});
  }

  private armIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.attached.size || this.capsLoading || this.starting) return this.armIdle();
      const acp = this.acp;
      if (!acp) return;
      this.ctx.log('[opencode] stopping idle process');
      this.acp = null;
      void acp.close().catch(() => {});
    }, IDLE_STOP_MS);
    this.idleTimer.unref?.();
  }

  private onExit(acp: AcpClient, info: AcpExit) {
    if (this.acp === acp) this.acp = null;
    if (this.disposed) return;
    const tail = info.stderr
      .replace(/\x1b\[[0-9;]*m/g, '')
      .trim()
      .split('\n')
      .slice(-3)
      .join('\n');
    this.ctx.log('[opencode] process exited', info.code ?? info.signal ?? '', tail);
    const msg = `OpenCode stopped${info.code !== null ? ` (code ${info.code})` : ''}`;
    this.detach(acp, 'died', [msg, tail].filter(Boolean).join('\n'));
  }

  private detach(acp: AcpClient, reason: 'closed' | 'died', detail: string) {
    for (const [s, owner] of this.attached) {
      if (owner !== acp) continue;
      this.attached.delete(s);
      if (this.sessions.get(s.sessionId) === s) this.sessions.delete(s.sessionId);
      s.onServerDied(reason, detail);
    }
  }

  private onNotification(method: string, p: Obj) {
    if (method !== 'session/update') return;
    const sid = String(p.sessionId ?? '');
    const s = this.sessions.get(sid);
    if (s) return s.onUpdate(p.update ?? {});
    if (p.update?.sessionUpdate === 'available_commands_update') this.probeCommands.set(sid, commandsOf(p.update.availableCommands));
  }

  private async onRequest(method: string, p: Obj): Promise<unknown> {
    if (method === 'session/request_permission') {
      const s = this.sessions.get(String(p.sessionId ?? ''));
      // Nobody to ask: refuse.
      return s ? s.onPermission(p) : { outcome: { outcome: 'cancelled' } };
    }
    throw new AcpError(`Sable does not support ${method}`, -32601);
  }

  // ── info & sign-in ──

  private version(force: boolean): Promise<{ installed: boolean; version?: string; problem?: string }> {
    if (this.versionCache && !force) return Promise.resolve(this.versionCache);
    return runCli('opencode', ['--version'], { timeoutMs: 15_000 }).then((r) => {
      const m = r.stdout.match(/(\d+\.\d+\.\d+[\w.-]*)/);
      this.versionCache =
        r.missing || (!m && r.code !== 0)
          ? { installed: false, problem: r.missing ? 'OpenCode is not installed (npm i -g opencode-ai)' : `opencode --version failed: ${(r.stderr || r.stdout).trim().split('\n')[0].slice(0, 160)}` }
          : { installed: true, version: m?.[1] ?? r.stdout.trim() };
      return this.versionCache;
    });
  }

  async info(force = false): Promise<ProviderInfo> {
    const v = await this.version(force);
    const base = { id: this.id, name: this.name, installed: v.installed, version: v.version };
    if (!v.installed) return { ...base, auth: { loggedIn: false }, problem: v.problem };
    const r = await runCli('opencode', ['auth', 'list'], { timeoutMs: 15_000 });
    return { ...base, auth: r.code === 0 ? parseAuthList(r.stdout) : { loggedIn: true, method: 'free', plan: 'Free models', org: 'No sign-in needed' } };
  }

  /** `opencode auth login` and `logout` are terminal dialogs: each runs in a console window of its own, and ends when that closes. */
  private async inConsole(command: 'login' | 'logout'): Promise<void> {
    await this.cancelLogin();
    if (process.platform !== 'win32') throw new Error(`Run \`opencode auth ${command}\` in a terminal.`);
    if (command === 'login') this.ctx.emit({ type: 'auth.progress', provider: 'opencode', state: 'url', message: 'Finish signing in in the OpenCode window that opened.' });
    // One verbatim command line (util/console.ts). `command` is one of two fixed words.
    const window = openConsole({ title: `OpenCode ${command}`, bin: 'opencode', args: ['auth', command] });
    const l = { window, cancelled: false };
    this.login_ = l;
    await window.closed.finally(() => {
      if (this.login_ === l) this.login_ = undefined;
      this.capsCache = undefined;
    });
  }

  login(): Promise<void> {
    return this.inConsole('login');
  }

  async cancelLogin(): Promise<void> {
    const l = this.login_;
    if (!l) return;
    l.cancelled = true;
    l.window.close();
  }

  async logout(): Promise<void> {
    await this.inConsole('logout');
    this.ctx.emit({ type: 'provider.updated', provider: await this.info(true) });
  }

  // ── capabilities ──

  capsOf(info: CapsInfo, mcpServers: McpServerInfo[] = []): Capabilities {
    return {
      models: info.models,
      modes: MODES,
      commands: info.commands,
      skills: [],
      agents: [],
      mcpServers,
      tools: [],
      skillTrigger: '/',
      features: { images: true, thinking: true, rewind: false, steer: false, compact: info.commands.some((c) => c.name === 'compact'), fast: false },
    };
  }

  /** What the agent offers, read from an ACP session opened for the purpose and deleted again. */
  private probe(cwd?: string): Promise<CapsInfo> {
    this.capsLoading ??= (async () => {
      const acp = await this.client();
      const r = await acp.request('session/new', { cwd: cwd && existsSync(cwd) ? cwd : homedir(), mcpServers: [] }, 60_000);
      const sid = String(r.sessionId);
      await new Promise((resolve) => setTimeout(resolve, 250)).catch(() => {});
      const info = this.readOptions(r.configOptions, this.probeCommands.get(sid));
      this.probeCommands.delete(sid);
      await this.discard(acp, sid);
      return info;
    })()
      .then((info) => (this.capsCache = info))
      .finally(() => {
        this.capsLoading = undefined;
      });
    return this.capsLoading;
  }

  /** Remembers what a session's config options say (models, efforts) as the provider's capabilities. */
  readOptions(options: unknown, commands?: Capabilities['commands']): CapsInfo {
    const list = (Array.isArray(options) ? options : []) as Obj[];
    const efforts = effortsOf(list.find((o) => o.id === 'effort' || o.category === 'thought_level'));
    const info: CapsInfo = {
      models: modelsOf(
        list.find((o) => o.id === 'model' || o.category === 'model'),
        efforts,
      ),
      efforts,
      commands: commands ?? this.capsCache?.commands ?? [],
      at: Date.now(),
    };
    if (info.models.length) this.capsCache = info;
    return info;
  }

  setCommands(commands: Capabilities['commands']) {
    if (this.capsCache) this.capsCache = { ...this.capsCache, commands };
  }

  private async discard(acp: AcpClient, sessionId: string) {
    const can = acp.init?.agentCapabilities?.sessionCapabilities ?? {};
    const method = can.delete ? 'session/delete' : can.close ? 'session/close' : undefined;
    if (method) await acp.request(method, { sessionId }, 15_000).catch(() => {});
  }

  async caps(cwd?: string): Promise<Capabilities> {
    const hit = this.capsCache;
    if (hit && Date.now() - hit.at < CAPS_TTL_MS) return this.capsOf(hit, await this.servers(cwd));
    if (hit) {
      void this.probe(cwd).catch(() => {});
      return this.capsOf(hit, await this.servers(cwd));
    }
    return this.capsOf(await this.probe(cwd), await this.servers(cwd));
  }

  /** The MCP servers named in OpenCode's config (user and project): it does not say which of them started. */
  async servers(cwd?: string): Promise<McpServerInfo[]> {
    try {
      return (await openCodeConfig(homedir(), cwd && existsSync(cwd) ? cwd : undefined)).servers;
    } catch {
      return [];
    }
  }

  /**
   * OpenCode Go's plan windows, asked of the CLI (`opencode api experimental.usage.limits`, which
   * uses the sign-in OpenCode keeps; Sable reads no credential file). Read at most once a minute
   * unless forced. A failed read keeps what was known: it returns nothing and says nothing.
   */
  limits(force = false): Promise<RateLimit[]> {
    if (!force && this.limitsRead && Date.now() - this.limitsRead.at < LIMITS_TTL_MS) return this.limitsRead.run;
    const run = runCli('opencode', ['api', 'experimental.usage.limits'], { timeoutMs: 20_000 }).then((r) => {
      if (r.code !== 0) return [];
      const json = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))) as unknown;
      const { limits, meta } = mapGoLimits(json);
      this.ctx.emit({ type: 'limits.updated', provider: 'opencode', limits, meta });
      return limits;
    }).catch(() => []);
    this.limitsRead = { at: Date.now(), run };
    return run;
  }

  // ── history ──

  /** A report can reach OpenCode after a provider switch. Replay on a separate connection
   * so loading its history never feeds old frames to the live chat. */
  async delegateReceipts(session: string, cwd: string, _after: string | undefined, wanted: import('../core/delegate-result').WantedReceipts, signal = AbortSignal.timeout(3000)) {
    const deadline = Date.now() + 3000;
    const reader = await AcpClient.start({ log: this.ctx.log, clientVersion: VERSION, initTimeoutMs: 3000 });
    const ids = new Set<string>();
    let words = '', message: string | undefined, sawUser = false;
    reader.onNotification = (method, p) => {
      if (method !== 'session/update' || p.sessionId !== session) return;
      const update = p.update;
      if (update?.sessionUpdate !== 'user_message_chunk' || message !== update.messageId) {
        readDelegateIds(words, ids, wanted.ids);
        words = '';
      }
      if (update?.sessionUpdate === 'user_message_chunk') {
        message = update.messageId;
        sawUser = true;
        if (typeof update.content?.text === 'string') words += update.content.text;
      }
    };
    try {
      signal.throwIfAborted();
      await reader.request('session/load', { sessionId: session, cwd, mcpServers: [] }, Math.max(1, deadline - Date.now()));
      signal.throwIfAborted();
      if (!sawUser) throw new Error('The OpenCode conversation is unavailable for report reconciliation.');
      readDelegateIds(words, ids, wanted.ids);
      return { ids, settled: ids.size === wanted.ids.size && !wanted.tools.size };
    } finally {
      reader.onNotification = undefined;
      void reader.close().catch(err => this.ctx.log('OpenCode receipt reader close failed', err));
    }
  }

  async history(cwd?: string, limit?: number): Promise<HistoryEntry[]> {
    const acp = await this.client();
    const out: HistoryEntry[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const r = await acp.request('session/list', { ...(cwd ? { cwd } : {}), ...(cursor ? { cursor } : {}) }, 30_000);
      for (const s of (r.sessions ?? []) as Obj[]) {
        const title = typeof s.title === 'string' ? s.title : '';
        // A session that never had a message keeps OpenCode's placeholder title.
        if (!title || /^New session - \d{4}-/.test(title)) continue;
        out.push({ provider: 'opencode', providerSessionId: String(s.sessionId), title, cwd: typeof s.cwd === 'string' ? s.cwd : undefined, updatedAt: Date.parse(s.updatedAt) || 0 });
      }
      cursor = r.nextCursor ?? undefined;
      if (!cursor || (limit && out.length >= limit)) break;
    }
    out.sort((a, b) => b.updatedAt - a.updatedAt);
    return limit ? out.slice(0, limit) : out;
  }

  // ── sessions ──

  async open(rt: SessionRuntime, opts: { loadTranscript?: boolean }): Promise<ProviderSession> {
    const session = new OpenCodeSession(this, rt);
    try {
      await session.attach(!!opts.loadTranscript);
    } catch (err) {
      this.attached.delete(session);
      if (this.sessions.get(session.sessionId) === session) this.sessions.delete(session.sessionId);
      throw err;
    }
    return session;
  }

  sessionClosed() {
    if (!this.sessions.size) this.armIdle();
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    clearTimeout(this.idleTimer);
    await this.cancelLogin();
    for (const s of this.attached.keys()) s.onServerDied('closed', 'OpenCode provider is shut down');
    this.attached.clear();
    this.sessions.clear();
    const acp = this.acp ?? (await this.starting?.catch(() => null)) ?? null;
    this.acp = null;
    await acp?.close();
  }
}

// ─────────────────────────────────── session ───────────────────────────────────

interface ToolState {
  id: string;
  name: string;
  claudeName: string;
  input: Obj;
}

interface Queued extends SendOptions {
  item: UserItem;
}

/** A turn: `sent` once its prompt went to OpenCode, `done` once it ended. */
interface Turn {
  stop?: NodeJS.Timeout;
  done: boolean;
  sent?: boolean;
  received?: () => void;
  /** A loss note is received with this prompt's first output or its successful answer. */
  receipts?: Queued[];
  /** Its `session/prompt` request, settled when OpenCode answers it. */
  prompt?: Promise<unknown>;
  /** Fires when OpenCode may have said nothing for `PROMPT_QUIET_MS` (`armQuiet`), at `quietDue`. */
  quietTimer?: NodeJS.Timeout;
  quietDue?: number;
  /** When OpenCode last said anything of this prompt (or the person answered it). */
  lastWord?: number;
  /** OpenCode went quiet and was cancelled: the turn ends as failed, with this, however the prompt answers. */
  quiet?: string;
}

/** How long a stopped turn's prompt has to answer its cancel before the turn ends here anyway. */
const STOP_GRACE_MS = 8_000;
/** How long after that a prompt that still runs may hold the session before the process is given up. */
const STOP_GIVE_UP_MS = 60_000;
/**
 * How long a prompt may run with no word from OpenCode while none of its steps runs and nothing waits on
 * the person: past it the process is taken as stuck, the prompt is cancelled and the turn ends as failed
 * (the queue waits and its head says why), as after a Stop it does not answer.
 */
export const PROMPT_QUIET_MS = 10 * 60_000;
const QUIET_ERROR = 'OpenCode stopped answering for 10 minutes.';
/** A timer this late was asleep with the computer: its deadline starts again (the bridge's wake rule). */
const WAKE_LATE_MS = 60_000;

/** Whether a sender's guard (`SendOptions.check`) lets its message go now. */
function passes(check: () => void): boolean {
  try {
    check();
    return true;
  } catch {
    return false;
  }
}

class OpenCodeSession implements ProviderSession {
  sessionId = '';
  private closed = false;
  /** The process died under this handle: the next message revives it (`revive`). */
  private dead = false;
  /** A stopped turn's prompt that did not answer its cancel yet (`stopTimedOut`). */
  private lingering?: Promise<void>;
  private turn?: Turn;
  private queue: Queued[] = [];
  private tools = new Map<string, ToolState>();
  private text?: { id: string; messageId?: string };
  private thinking?: { id: string; messageId?: string };
  /** Replaying a stored conversation (`session/load`): user messages and turn ends come from the replay, not from a prompt. */
  private replaying?: { user?: { id: string; messageId?: string } };
  /** The values OpenCode runs the session with, as it last said (model, effort, agent mode). */
  private applied: { model?: string; effort?: string; mode?: string } = {};
  private options: Obj[] = [];
  private prompts = new AbortController();

  constructor(
    private provider: OpenCodeProvider,
    private rt: SessionRuntime,
  ) {}

  private log(...a: unknown[]) {
    this.provider.ctx.log('[opencode]', ...a);
  }

  // ── lifecycle ──

  async attach(loadTranscript: boolean) {
    const rt = this.rt;
    const acp = await this.provider.client();
    if (this.closed) throw new Error('Session is closed');
    this.provider.attached.set(this, acp);
    const ownsProcess = () => !this.closed && acp.alive && this.provider.attached.get(this) === acp;
    const base = { cwd: rt.meta.cwd, mcpServers: [] as unknown[] };
    const stored = rt.meta.providerSessionId;
    let found: Obj | undefined;
    if (stored) {
      try {
        if (loadTranscript) {
          rt.reset([]);
          this.sessionId = stored;
          this.provider.sessions.set(stored, this);
          this.replaying = {};
          found = await acp.request('session/load', { sessionId: stored, ...base }, 120_000);
          if (ownsProcess()) this.endReplay();
        } else {
          found = await acp.request('session/resume', { sessionId: stored, ...base }, 60_000);
        }
      } catch (err) {
        if (!ownsProcess()) throw err;
        this.replaying = undefined;
        if (this.provider.sessions.get(stored) === this) this.provider.sessions.delete(stored);
        this.log('could not resume', stored, errMsg(err));
        found = undefined;
        rt.notice('info', 'OpenCode no longer has this conversation', 'Starting a new one in the same folder.');
      }
    }
    const resp: Obj = found ?? (await acp.request('session/new', base, 60_000));
    if (!ownsProcess()) throw new Error('OpenCode session closed while opening');
    this.sessionId = found ? stored! : String(resp.sessionId);
    this.provider.sessions.set(this.sessionId, this);
    this.options = (resp.configOptions as Obj[]) ?? [];
    this.readApplied();
    const info = this.provider.readOptions(this.options);
    const servers = await this.provider.servers(rt.meta.cwd);
    if (!ownsProcess()) throw new Error('OpenCode session closed while opening');
    this.dead = false;
    rt.setCaps(this.provider.capsOf(info, servers));
    const model = this.applied.model;
    rt.update({ providerSessionId: this.sessionId, model: rt.meta.model || model || '', mode: MODES.some((m) => m.id === rt.meta.mode) ? rt.meta.mode : 'build' });
    if (!rt.meta.model && !model) {
      const def = info.models.find((m) => m.isDefault) ?? info.models[0];
      if (def) rt.update({ model: def.id });
    }
    if (rt.meta.titleSource === 'auto' && rt.meta.title === 'New session' && loadTranscript) {
      const first = rt.items.find((i): i is UserItem => i.type === 'user')?.text;
      if (first) rt.update({ title: first.trim().split('\n')[0].slice(0, 56) });
    }
  }

  private readApplied() {
    const get = (id: string, category: string) => this.options.find((o) => o.id === id || o.category === category)?.currentValue as string | undefined;
    this.applied = { model: get('model', 'model'), effort: get('effort', 'thought_level'), mode: get('mode', 'mode') };
  }

  /**
   * The process is gone. The handle stays the chat's (the bridge keeps it), but it is dead: its turn
   * ends here, and the next message starts a process again and resumes the conversation there
   * (`revive`) instead of failing as a closed session forever (review wave 8, #23).
   */
  onServerDied(reason: 'closed' | 'died', detail: string) {
    if (this.closed) return;
    this.dead = true;
    const rt = this.rt;
    this.prompts.abort();
    const turn = this.turn;
    if (turn) {
      rt.returnUnwritten((turn.receipts ?? []).map(entry => entry.item.id), 'The OpenCode process ended before confirming the prompt.');
      this.finishReceipts(turn, false);
      turn.done = true;
      clearTimeout(turn.stop);
      clearTimeout(turn.quietTimer);
      this.turn = undefined;
    }
    const waiting = this.lingering;
    this.lingering = undefined;
    this.replaying = undefined;
    this.text = this.thinking = undefined;
    const commands = rt.tasksLost('process', reason === 'died' ? 'death' : undefined);
    rt.processGeneration++;
    rt.stopBackground();
    rt.cutTurn(reason, { detail });
    if (commands.length) rt.lossNotice = rt.notice('info', lostLine(commands.length, 'process'), commands.join('\n')).id;
    if (waiting) this.drainQueue();
    else {
      const queued = this.queue.splice(0);
      rt.returnUnwritten(queued.map(entry => entry.item.id), 'The OpenCode process ended before sending the waiting input.');
      for (const entry of queued) entry.release?.(true);
    }
  }

  /** A dead handle opens its conversation again on a new process (`session/resume`, or a new one with a notice). */
  private async revive() {
    this.prompts = new AbortController();
    this.tools.clear();
    await this.attach(false);
  }

  /**
   * OpenCode did not answer a Stop within the grace: the turn ends here, but its prompt may still run
   * in OpenCode. Until that prompt answers, the session is out of the provider's map (whatever it still
   * streams or asks is dropped or refused) and nothing else goes to it: a message waits in the queue.
   * A prompt that never answers gives the process up (`STOP_GIVE_UP_MS`); the next message revives it.
   */
  private stopTimedOut(turn: Turn) {
    if (turn.done || this.turn !== turn) return;
    const sid = this.sessionId;
    if (this.provider.sessions.get(sid) === this) this.provider.sessions.delete(sid);
    const giveUp = setTimeout(() => {
      if (this.lingering !== lingering) return;
      this.log('a stopped prompt never answered: stopping the process');
      const acp = this.provider.attached.get(this);
      if (acp) this.provider.abandon(acp);
    }, STOP_GIVE_UP_MS);
    giveUp.unref?.();
    const lingering: Promise<void> = (turn.prompt ?? Promise.resolve())
      .then(
        () => {},
        () => {},
      )
      .finally(() => {
        clearTimeout(giveUp);
        if (this.lingering !== lingering) return;
        this.lingering = undefined;
        if (this.closed || this.dead) return;
        this.provider.sessions.set(sid, this);
        this.drainQueue();
      });
    this.lingering = lingering;
    this.completeTurn(turn, this.rt.turnStartedAt || Date.now(), { stopReason: 'cancelled' });
  }

  // ── settings (applied right before the next message) ──

  async setModel(_model: string) {}
  async setEffort(_effort: Effort) {}
  async setMode(mode: string) {
    // "Allow all" is Sable's: OpenCode keeps running as it did, and permission prompts are answered here.
    if (mode === ALLOW_ALL_MODE) return;
  }

  private async setOption(id: string, category: string, value: string) {
    const opt = this.options.find((o) => o.id === id || o.category === category);
    if (!opt || !((opt.options as Obj[] | undefined) ?? []).some((o) => o.value === value)) return;
    const acp = await this.provider.client();
    const r = await acp.request('session/set_config_option', { sessionId: this.sessionId, configId: opt.id, value }, 30_000);
    if (Array.isArray(r?.configOptions)) this.options = r.configOptions;
    // An answer without the list: the change went through as asked.
    else this.options = this.options.map((o) => (o === opt ? { ...o, currentValue: value } : o));
    this.readApplied();
  }

  private async applyChoices() {
    const { model, effort } = this.rt.meta;
    // A queued message drained inside the provider keeps the mode the work had while a switch is held.
    const mode = this.rt.workMode;
    // The model first: the efforts a model offers come with it.
    if (model && model !== this.applied.model) await this.setOption('model', 'model', model).catch((err) => this.rt.notice('error', 'Could not switch the model', errMsg(err)));
    if (effort && effort !== this.applied.effort) await this.setOption('effort', 'thought_level', effort).catch((err) => this.log('effort', errMsg(err)));
    const want = agentModeFor(mode);
    if (want === this.applied.mode) return;
    const failed = await this.setOption('mode', 'mode', want).then(() => undefined, (err: unknown) => errMsg(err));
    if (want === 'build') {
      if (failed) this.log('mode', failed);
      return;
    }
    // Plan is Plan only once OpenCode says so: a prompt sent while it still builds could change what the
    // person asked only to be read. Unconfirmed, nothing goes (the message stays queued, the error says why).
    if (this.applied.mode !== want) throw new Error(failed ? `OpenCode did not switch to Plan: ${failed}` : 'OpenCode did not confirm Plan, so the message was not sent.');
  }

  // ── sending ──

  async send(item: UserItem, opts?: SendOptions) {
    if (this.closed) throw new Error('Session is closed');
    if (!existsSync(this.rt.meta.cwd)) throw new Error(`The folder ${this.rt.meta.cwd} does not exist.`);
    // The sender's guard: asked now, again right before the prompt goes, and when a waiting message goes later.
    const check = opts?.check;
    check?.();
    // One prompt at a time: the message waits for the turn to end, or for a stopped prompt that has not answered yet.
    if (this.turn || this.lingering) {
      this.queue.push({ item, ...opts });
      if (!opts?.delegateReport && item.state !== 'queued') this.rt.patch<UserItem>(item.id, { state: 'queued' });
      return;
    }
    await this.startTurn([{ item, ...opts }], false);
  }

  /**
   * One prompt for `entries`. Each sender's guard is asked again after the setup (a process start, a
   * resume, the choices), right before the prompt goes: a message sent directly throws (the bridge
   * ends the turn it began); one from the queue whose sender may no longer act leaves the chat.
   */
  private async startTurn(entries: Queued[], fromQueue: boolean) {
    const rt = this.rt;
    const turn: Turn = { done: false, receipts: entries };
    this.turn = turn;
    rt.beginTurn('Thinking');
    this.text = this.thinking = undefined;
    const started = Date.now();
    let acp: AcpClient;
    try {
      if (this.dead) await this.revive();
      if (turn.done || this.closed) return;
      await this.applyChoices();
      if (turn.done || this.closed) return;
      // Another chat's agent's message goes only where OpenCode confirmed Plan, the one mode Sable counts
      // as asking (core/self-control.ts): a build without that option would run it in Build.
      if (this.applied.mode !== agentModeFor('plan') && entries.some((x) => agentOrigin(this.rt.get<UserItem>(x.item.id)?.text ?? x.item.text))) {
        throw new Error("OpenCode did not confirm Plan for this chat, so a message from another chat's agent was not sent.");
      }
      acp = await this.provider.client();
    } catch (err) {
      this.completeTurn(turn, started, undefined, errMsg(err));
      return;
    }
    // Stopped, closed or replaced while the choices were applied: nothing goes (`interrupt` ended the turn).
    if (turn.done || this.turn !== turn || this.closed || this.dead) return;
    let live = entries;
    if (!fromQueue) {
      try {
        entries[0]?.check?.();
      } catch (err) {
        // Its sender may no longer act: nothing went, and the bridge ends the turn it began.
        turn.done = true;
        this.turn = undefined;
        this.finishReceipts(turn, false);
        if (entries[0]?.taken && rt.turnActive) rt.endTurn(undefined, { hold: true });
        throw err;
      }
    } else {
      live = entries.filter((x) => {
        if (!x.check || passes(x.check)) return true;
        x.release?.(true);
        if (!x.delegateReport) {
          this.returnRefused(x.item);
          rt.notice('info', 'A message from a removed phone was not sent');
        }
        return false;
      });
      if (!live.length) {
        turn.done = true;
        this.turn = undefined;
        rt.endTurn();
        return;
      }
      turn.receipts = live;
    }
    const items = live.map((x) => x.item);
    const ranges: Parameters<typeof nativeBatchPrompt>[1] = [];
    let body = '';
    const blocks = live.flatMap(({ item, personalOffset }, i) => {
      const prefix = i ? '\n\n' : '';
      const text = item.until?.check ? item.text + UNTIL_INPUT_END : item.text;
      const parts = promptBlocks(prefix + text, item.attachments);
      const offset = body.length + prefix.length;
      body += parts[0].text;
      const card = rt.get<UserItem>(item.id);
      if (card && personalOffset !== undefined && text.startsWith(card.text, personalOffset)) {
        ranges.push([offset + personalOffset, offset + personalOffset + card.text.length, offset + text.length, body.length]);
      }
      return parts;
    });
    const marked = nativeBatchPrompt(body, ranges);
    if (marked.length > body.length) blocks.push({ type: 'text', text: marked.slice(body.length) });
    try {
      for (const entry of live) entry.issueReport?.();
    } catch (err) {
      this.completeTurn(turn, started, undefined, errMsg(err));
      return;
    }
    turn.sent = true;
    // One prompt runs for as long as the agent works: it is answered when the turn ends.
    const cards = items.map(item => rt.get<UserItem>(item.id));
    turn.received = () => {
      for (const card of cards) if (card?.state === 'queued' && rt.get(card.id) === card) rt.taken(card.id);
    };
    turn.prompt = acp.request('session/prompt', { sessionId: this.sessionId, prompt: mergeText(blocks) }, 0);
    this.armQuiet(turn);
    void turn.prompt.then(() => turn.received?.(), () => {});
    void turn.prompt.then((r) => this.completeTurn(turn, started, r as Obj, undefined, items)).catch((err) => this.completeTurn(turn, started, undefined, errMsg(err), items));
  }

  /** A word of OpenCode's (or the person's answer): the prompt's deadline for silence counts from now. */
  private heard(turn: Turn) {
    turn.lastWord = Date.now();
    if (!turn.quietTimer && !turn.done && !turn.quiet) this.armQuiet(turn);
  }

  /** The prompt's deadline for silence: `PROMPT_QUIET_MS` after its last word. One timer, looked at when it fires. */
  private armQuiet(turn: Turn) {
    clearTimeout(turn.quietTimer);
    turn.quietTimer = undefined;
    if (turn.done || turn.quiet) return;
    const now = Date.now();
    turn.lastWord ??= now;
    const wait = Math.max(1_000, turn.lastWord + PROMPT_QUIET_MS - now);
    turn.quietDue = now + wait;
    turn.quietTimer = setTimeout(() => this.wentQuiet(turn), wait);
    turn.quietTimer.unref?.();
  }

  /**
   * No word for `PROMPT_QUIET_MS`. A step still in flight (a long command) or a question for the person
   * is a silence that belongs to them: the deadline starts again. Otherwise the prompt is cancelled and
   * the turn ends as failed, now or once the cancel is answered or its grace runs out (`stopTimedOut`).
   */
  private wentQuiet(turn: Turn) {
    turn.quietTimer = undefined;
    if (turn.done || this.turn !== turn || this.closed || this.dead) return;
    const rt = this.rt;
    const now = Date.now();
    // Fired more than a minute late: the computer slept. OpenCode gets the whole time again from the wake.
    if (now - (turn.quietDue ?? now) > WAKE_LATE_MS) turn.lastWord = now;
    // A word came since the timer was set: its own deadline.
    if (now - (turn.lastWord ?? now) < PROMPT_QUIET_MS) return this.armQuiet(turn);
    const busy = [...this.tools.values()].some((t) => {
      const status = rt.get<ToolItem>(t.id)?.status;
      return status === 'running' || status === 'awaiting';
    });
    if (busy || rt.waitsOnPerson) {
      turn.lastWord = now;
      return this.armQuiet(turn);
    }
    this.log('the prompt said nothing for', PROMPT_QUIET_MS / 60_000, 'minutes: cancelling it');
    turn.quiet = QUIET_ERROR;
    void this.provider.client().then((acp) => acp.notify('session/cancel', { sessionId: this.sessionId }), () => {});
    clearTimeout(turn.stop);
    turn.stop = setTimeout(() => this.stopTimedOut(turn), STOP_GRACE_MS);
    turn.stop.unref?.();
  }

  private completeTurn(turn: Turn, started: number, result?: Obj, error?: string, items: UserItem[] = []) {
    const rt = this.rt;
    if (turn.done || this.turn !== turn) return;
    // Cancelled because OpenCode went quiet: a failure of the turn, not the person's Stop.
    if (turn.quiet && !error && (!result || result.stopReason === 'cancelled')) {
      result = undefined;
      error = turn.quiet;
    }
    turn.done = true;
    clearTimeout(turn.stop);
    clearTimeout(turn.quietTimer);
    this.turn = undefined;
    this.closeText();
    const reason = String(result?.stopReason ?? (error ? 'error' : 'end_turn'));
    const compacting = items.length === 1 && /^\/compact(\s|$)/.test(items[0].text.trim());
    const cancelled = reason === 'cancelled';
    // Cut for silence after its prompt went: OpenCode had the message, so it is never put back to go again.
    const hadIt = !!turn.quiet && turn.sent === true;
    if ((!turn.sent || error || cancelled) && !hadIt) rt.returnUnwritten((turn.receipts ?? []).map(entry => entry.item.id), error ?? 'The turn ended before OpenCode wrote the prompt.');
    this.finishReceipts(turn, hadIt || (!!result && turn.sent === true && !cancelled));
    if (this.closed && !rt.turnActive) return;
    rt.cancelPrompts();
    rt.settle(error ? 'error' : 'cancelled');
    if (cancelled) rt.notice('interrupted', 'Interrupted');
    else if (reason === 'refusal') rt.notice('info', 'OpenCode declined to answer');
    else if (reason === 'max_tokens' || reason === 'max_turn_requests') rt.notice('info', 'The turn stopped at its limit');
    const u = result?.usage as Obj | undefined;
    const input = Number(u?.inputTokens) || 0;
    const output = Number(u?.outputTokens) || 0;
    rt.add<TurnItem>({ type: 'turn', durationMs: Date.now() - started, inputTokens: input || undefined, outputTokens: output || undefined, stopReason: reason, error });
    const prev = rt.meta.usage;
    rt.update({
      usage: { ...prev, inputTokens: prev.inputTokens + input, outputTokens: prev.outputTokens + output, cacheReadTokens: (prev.cacheReadTokens ?? 0) + (Number(u?.cachedReadTokens) || 0), turns: prev.turns + 1 },
    });
    if (error) rt.notice('error', 'OpenCode could not finish the turn', error);
    else if (!cancelled && compacting) rt.notice('compact', 'Context compacted');
    rt.endTurn(error);
    this.drainQueue();
  }

  private finishReceipts(turn: Turn, taken: boolean) {
    if (taken) turn.received?.();
    turn.received = undefined;
    const entries = turn.receipts;
    turn.receipts = undefined;
    for (const entry of entries ?? []) {
      if (entry.taken && taken) entry.taken();
      else if (entry.taken) entry.release?.(turn.sent ? undefined : true);
    }
  }

  private returnRefused(item: UserItem) {
    if (!item.phoneSender) return this.rt.remove(item.id);
    const ids = new Set([item.id]);
    this.rt.returnUntaken({ ids });
    this.rt.queueReason(item.id, 'This phone is no longer paired. Send again from the desktop.');
  }

  private drainQueue() {
    if (!this.queue.length || this.turn || this.lingering || this.closed) return;
    // Messages the bridge took back (the turn was stopped or failed before they were taken) go out from its queue, not twice.
    // One whose sender may no longer act (a phone removed while it waited) never goes, and leaves the chat.
    const q = this.queue.splice(0).filter((x) => {
      if (!x.delegateReport && this.rt.get<UserItem>(x.item.id)?.state !== 'queued') {
        x.release?.(true);
        return false;
      }
      if (!x.check || passes(x.check)) return true;
      x.release?.(true);
      if (!x.delegateReport) {
        this.returnRefused(x.item);
        this.rt.notice('info', 'A message from a removed phone was not sent');
      }
      return false;
    });
    if (!q.length) return;
    void this.startTurn(q, true).catch((err) => this.rt.notice('error', 'Could not send the queued message', errMsg(err)));
  }

  async interrupt() {
    const turn = this.turn;
    if (!turn) return;
    // Its prompt has not gone yet (the choices are still being applied): the turn ends here, and nothing goes.
    if (!turn.sent) return this.completeTurn(turn, this.rt.turnStartedAt || Date.now(), { stopReason: 'cancelled' });
    const acp = await this.provider.client().catch(() => null);
    if (turn.done || this.turn !== turn) return;
    acp?.notify('session/cancel', { sessionId: this.sessionId });
    // The prompt answers "cancelled" by itself; if it does not, the turn ends anyway, and the session
    // takes nothing new until that prompt has answered (`stopTimedOut`).
    clearTimeout(turn.stop);
    turn.stop = setTimeout(() => this.stopTimedOut(turn), STOP_GRACE_MS);
    turn.stop.unref?.();
  }

  // ── what the agent streams ──

  private closeText() {
    const rt = this.rt;
    if (this.text) rt.patch<TextItem>(this.text.id, { streaming: false });
    if (this.thinking) rt.patch<ThinkingItem>(this.thinking.id, { streaming: false, endedAt: Date.now() });
    this.text = this.thinking = undefined;
  }

  onUpdate(u: Obj) {
    if (this.closed) return;
    const rt = this.rt;
    const chunk = typeof u.content?.text === 'string' ? u.content.text : '';
    // OpenCode said something about the running prompt: its deadline for silence starts again.
    if (this.turn?.sent && !this.replaying) this.heard(this.turn);
    if (this.turn?.sent && chunk && (u.sessionUpdate === 'agent_message_chunk' || u.sessionUpdate === 'agent_thought_chunk')) {
      this.finishReceipts(this.turn, true);
    }
    switch (u.sessionUpdate) {
      case 'user_message_chunk': {
        if (!this.replaying) return;
        this.closeText();
        const cur = this.replaying.user;
        if (cur && cur.messageId === u.messageId) return rt.delta(cur.id, 'text', chunk);
        this.endExchange();
        const item = rt.add<UserItem>({ type: 'user', text: chunk, state: 'sent', providerId: typeof u.messageId === 'string' ? u.messageId : undefined });
        this.replaying.user = { id: item.id, messageId: u.messageId };
        return;
      }
      case 'agent_message_chunk': {
        if (!chunk) return;
        if (this.replaying) this.replaying.user = undefined;
        if (this.thinking) {
          rt.patch<ThinkingItem>(this.thinking.id, { streaming: false, endedAt: Date.now() });
          this.thinking = undefined;
        }
        if (rt.turnActive) rt.update({ activity: undefined });
        if (this.text && this.text.messageId === u.messageId) return rt.delta(this.text.id, 'text', chunk);
        if (this.text) rt.patch<TextItem>(this.text.id, { streaming: false });
        const item = rt.add<TextItem>({ type: 'text', text: chunk, streaming: !this.replaying });
        this.text = { id: item.id, messageId: u.messageId };
        return;
      }
      case 'agent_thought_chunk': {
        if (!chunk) return;
        if (this.replaying) this.replaying.user = undefined;
        if (this.text) {
          rt.patch<TextItem>(this.text.id, { streaming: false });
          this.text = undefined;
        }
        if (this.thinking && this.thinking.messageId === u.messageId) return rt.delta(this.thinking.id, 'text', chunk);
        if (this.thinking) rt.patch<ThinkingItem>(this.thinking.id, { streaming: false, endedAt: Date.now() });
        const item = rt.add<ThinkingItem>({ type: 'thinking', text: chunk, streaming: !this.replaying });
        this.thinking = { id: item.id, messageId: u.messageId };
        return;
      }
      case 'tool_call':
        if (this.turn?.sent && u.toolCallId && !this.tools.has(String(u.toolCallId))) this.finishReceipts(this.turn, true);
        return this.onTool(u);
      case 'tool_call_update':
        return this.onTool(u);
      case 'plan':
        return rt.setTodos(todosOf(u.entries));
      case 'usage_update': {
        const prev = rt.meta.usage;
        rt.update({
          usage: {
            ...prev,
            contextTokens: typeof u.used === 'number' ? u.used : prev.contextTokens,
            contextWindow: typeof u.size === 'number' ? u.size : prev.contextWindow,
            costUsd: typeof u.cost?.amount === 'number' && u.cost.amount > 0 ? u.cost.amount : prev.costUsd,
          },
        });
        return;
      }
      case 'current_mode_update':
        // While a switch is held the agent reports the mode the work has; the one chosen for the next message stays.
        if (typeof u.currentModeId === 'string' && !rt.dangerHeld && agentModeFor(rt.meta.mode) !== u.currentModeId) rt.update({ mode: u.currentModeId });
        // What OpenCode runs now, whoever switched it: the next message's choice is checked against this.
        if (typeof u.currentModeId === 'string') this.applied = { ...this.applied, mode: u.currentModeId };
        return;
      case 'config_option_update':
        if (Array.isArray(u.configOptions)) {
          this.options = u.configOptions;
          this.readApplied();
        }
        return;
      case 'available_commands_update': {
        const commands = commandsOf(u.availableCommands);
        this.provider.setCommands(commands);
        if (rt.caps) rt.setCaps(amended(rt.caps, { ...rt.caps, commands, features: { ...rt.caps.features, compact: commands.some((c) => c.name === 'compact') } }));
        return;
      }
      default:
        return;
    }
  }

  /** A replayed conversation: each exchange closes with a turn marker, as a live turn does. */
  private endExchange() {
    const rt = this.rt;
    const last = rt.items[rt.items.length - 1];
    if (last && last.type !== 'turn' && rt.items.some((i) => i.type === 'user')) rt.add<TurnItem>({ type: 'turn', durationMs: 0, stopReason: 'end_turn' });
  }

  private endReplay() {
    const rt = this.rt;
    this.closeText();
    if (rt.items.length) this.endExchange();
    for (const card of rt.items) if (card.type === 'user') {
      const words = nativePersonalWords(card.text);
      if (words !== undefined) rt.patch<UserItem>(card.id, { text: words, authored: true });
    }
    rt.settle('cancelled');
    this.replaying = undefined;
    this.tools.clear();
  }

  private onTool(u: Obj) {
    const rt = this.rt;
    const id = String(u.toolCallId ?? '');
    if (!id) return;
    if (this.replaying) this.replaying.user = undefined;
    if (this.text || this.thinking) this.closeText();
    let state = this.tools.get(id);
    const name = String(u.name ?? state?.name ?? u.title ?? 'tool');
    const input = inputOf(u, state?.input);
    const kind = typeof u.kind === 'string' ? u.kind : undefined;
    const view = describeCall(name, kind, input, typeof u.title === 'string' ? u.title : undefined);
    const status = statusOf(u.status ?? (u.sessionUpdate === 'tool_call' ? 'pending' : 'in_progress'));
    const patch: Partial<ToolItem> = { title: view.title, kind: view.kind, detail: { ...view.detail, ...(locationPath(u) && (view.kind === 'read' || view.kind === 'edit' || view.kind === 'write') ? { path: locationPath(u) } : {}) }, status: status === 'pending' ? 'running' : status, input };
    const finished = status === 'done' || status === 'error';
    if (finished) {
      patch.result = resultOf(view.claudeName, view.kind, input, u, status === 'error');
      patch.endedAt = Date.now();
    }
    if (!state) {
      const item = rt.add<ToolItem>({ type: 'tool', name: view.claudeName, kind: view.kind, title: view.title, status: patch.status!, detail: patch.detail!, input, ...(finished ? { result: patch.result, endedAt: patch.endedAt } : {}) });
      state = { id: item.id, name, claudeName: view.claudeName, input };
      this.tools.set(id, state);
    } else {
      state.input = input;
      // A step waiting for an answer stays so until it is given.
      if (rt.get<ToolItem>(state.id)?.status === 'awaiting' && !finished) delete patch.status;
      rt.patch<ToolItem>(state.id, patch);
    }
    if (view.kind === 'todo' && Array.isArray(input.todos)) rt.setTodos(todosOf(input.todos));
  }

  // ── permissions ──

  async onPermission(p: Obj): Promise<unknown> {
    const rt = this.rt;
    const options = ((p.options as Obj[]) ?? []).filter((o) => typeof o?.optionId === 'string');
    const pickKind = (...kinds: string[]) => options.find((o) => kinds.includes(String(o.kind)))?.optionId as string | undefined;
    const selected = (optionId: string) => ({ outcome: { outcome: 'selected', optionId } });
    // "Allow all" answers at once only when it is the mode this work runs under (a phone's switch
    // during the turn is held: `SessionRuntime.workMode`), and only ever with a one-time grant: an
    // "always" would outlive the mode inside OpenCode (review wave 8, #5).
    if (rt.answersAtOnce(rt.workMode === ALLOW_ALL_MODE)) {
      const yes = pickKind('allow_once');
      if (yes) return selected(yes);
    }
    const call = (p.toolCall ?? {}) as Obj;
    const tool = this.tools.get(String(call.toolCallId ?? ''));
    const kind = typeof call.kind === 'string' ? call.kind : undefined;
    const input = inputOf(call, tool?.input);
    const view = describeCall(tool?.name ?? String(call.name ?? call.title ?? 'tool'), kind, input, typeof call.title === 'string' ? call.title : undefined);
    const result = resultOf(view.claudeName, view.kind, input, call, false);
    // Where it reaches, in lines the phone shows whole (or it is the desktop's to answer).
    const reach = permissionScope(kind, call, input, (result.diff ?? []).map((d) => d.path), options.some((o) => o.kind === 'allow_always'));
    if (tool) rt.patch<ToolItem>(tool.id, { status: 'awaiting' });
    const label: Record<string, { label: string; tone: 'allow' | 'always' | 'deny' }> = {
      allow_once: { label: 'Allow once', tone: 'allow' },
      allow_always: { label: 'Always allow', tone: 'always' },
      reject_once: { label: 'Deny', tone: 'deny' },
      reject_always: { label: 'Always deny', tone: 'deny' },
    };
    const answer = await rt.requestPermission(
      {
        itemId: tool?.id,
        toolName: view.claudeName,
        kind: view.kind,
        title: view.title,
        detail: view.detail,
        diff: result.diff,
        ...(reach.lines.length ? { reason: reach.lines.join('\n') } : {}),
        ...(reach.scope ? { scope: reach.scope } : {}),
        options: options.map((o) => ({ id: String(o.optionId), ...(label[String(o.kind)] ?? { label: String(o.name ?? 'Allow'), tone: /reject|deny/i.test(String(o.kind)) ? 'deny' : 'allow' }) })),
      },
      this.prompts.signal,
    );
    if (tool && rt.get<ToolItem>(tool.id)?.status === 'awaiting') rt.patch<ToolItem>(tool.id, { status: answer && options.find((o) => o.optionId === answer.optionId && /allow/.test(String(o.kind))) ? 'running' : answer ? 'denied' : 'cancelled' });
    // The person's answer: the time they took is not OpenCode's silence.
    if (this.turn?.sent) this.heard(this.turn);
    return answer ? selected(answer.optionId) : { outcome: { outcome: 'cancelled' } };
  }

  // ── other ──

  async context(): Promise<ContextBreakdown | null> {
    const u = this.rt.meta.usage;
    if (!u.contextWindow || u.contextTokens === undefined) return null;
    const used = Math.min(u.contextTokens, u.contextWindow);
    return {
      totalTokens: used,
      maxTokens: u.contextWindow,
      percent: Math.round((used / u.contextWindow) * 100),
      model: this.rt.meta.model,
      categories: [
        { name: 'Conversation', tokens: used, kind: 'used' },
        { name: 'Free', tokens: u.contextWindow - used, kind: 'free' },
      ],
    };
  }

  async mcp(): Promise<McpServerInfo[]> {
    return this.provider.servers(this.rt.meta.cwd);
  }

  async setOptions() {}

  async close() {
    if (this.closed) return;
    if (this.turn) await this.interrupt().catch(() => {});
    this.closed = true;
    this.lingering = undefined;
    this.prompts.abort();
    if (this.turn) {
      this.finishReceipts(this.turn, false);
      clearTimeout(this.turn.stop);
      this.turn.done = true;
      this.turn = undefined;
    }
    for (const entry of this.queue.splice(0)) entry.release?.(true);
    if (this.rt.meta.commands || this.rt.meta.serving) {
      const lost = this.rt.tasksLost('process');
      if (lost.length) this.rt.notice('info', 'The chat closed with background work still running', lost.join('\n'));
    }
    if (this.rt.meta.background) this.rt.stopBackground();
    this.provider.attached.delete(this);
    if (this.provider.sessions.get(this.sessionId) === this) this.provider.sessions.delete(this.sessionId);
    this.provider.sessionClosed();
  }
}

/** Adjacent text blocks become one (queued messages sent together). */
function mergeText(blocks: Obj[]): Obj[] {
  const out: Obj[] = [];
  for (const b of blocks) {
    const last = out[out.length - 1];
    if (b.type === 'text' && last?.type === 'text') last.text += b.text;
    else out.push({ ...b });
  }
  return out;
}
