import { terminateDelegateProcess } from '../util/proc';
import { VERSION } from '../version';
import { record, type AuthScope, type StartReason } from '../core/auth-journal';
import { authGate, gateKey, noteAuthFailure } from '../core/auth-gate';
import { amended } from '../core/caps-guess';
import { execFile } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { carryCodexConversation } from '../accounts/handover';
import type {
  AuthState,
  SessionMeta,
  SessionOptions,
  Capabilities,
  CommandInfo,
  ContextBreakdown,
  Effort,
  HistoryEntry,
  McpServerInfo,
  ModelInfo,
  NoticeItem,
  PermissionOption,
  PermissionScope,
  ProviderId,
  ProviderInfo,
  Question,
  RateLimit,
  ResetOutcome,
  TextItem,
  ThinkingItem,
  TimelineItem,
  ToolItem,
  TurnItem,
  UserItem,
} from '../../shared/protocol';
import { lostLine, type SessionRuntime } from '../core/runtime';
import type { TitlePrompt } from '../core/titles';
import { codexForkTurn, cutAt } from '../core/fork';
import type { Provider, ProviderContext, ProviderSession, SendOptions } from './types';
import { limitsAfterTurn } from '../core/limit-refresh';
import { pinnedProfile } from '../core/pinned-prompt';
import { codexPlan } from './plans';
import { windowForModel } from '../../shared/limit-windows';
import { effortSent, PERSISTENT_EFFORT } from '../../shared/effort';
import { agentOrigin, chatReplyInstruction, CONCISE_REPLIES_PROMPT, selfControlInstruction, selfToolsFor, STEER_FIRST_BLOCK } from '../../shared/protocol';
import { WIDGET_DESCRIPTION, WIDGET_FENCE_HINT, WIDGET_INPUT_SCHEMA, WIDGET_TOOL, dynamicToolAnswer, widgetsEnabled } from './widget-tool';
import { BROWSER_CORE, BROWSER_DESCRIPTIONS, BROWSER_HINT, BROWSER_INPUT_SCHEMAS, BROWSER_OPS, BROWSER_TOOLS, browserDynamicAnswer, browserOp, browserTabEnabled, SABLE_BROWSER_NAMESPACE } from './browser-tool';
import { DEVICE_CORE, DEVICE_DESCRIPTIONS, DEVICE_HINT, DEVICE_INPUT_SCHEMAS, DEVICE_NAMESPACE, DEVICE_NAMESPACE_DESCRIPTION, DEVICE_OPS, DEVICE_TOOLS, deviceDynamicAnswer, deviceEnabled, deviceOp } from './device-tool';
import { CodexRpc, RpcError, UnissuedRpcError, resolveCodexCommand, type ExitInfo } from './codex-rpc';
import { withDeadline } from '../util/deadline';
import { quietProgramsPrompt } from '../util/quiet-consoles';
import { serviceTierFor } from './codex-map';
import { AGENT_INPUT_SCHEMA, AGENT_TOOLS, agentOfTool, delegateOrder, agentToolDescription, readAgentCall } from './agent-tool';
import { PROFILE_DESCRIPTION, PROFILE_INPUT_SCHEMA, PROFILE_TOOL, isProfileTool, profileDynamicAnswer } from './profile-tool';
import { TRACK_DESCRIPTION, TRACK_INPUT_SCHEMA, TRACK_TOOL, isTrackTool, trackDynamicAnswer } from './track-tool';
import { LIMITS_DESCRIPTION, LIMITS_INPUT_SCHEMA, LIMITS_TOOL, isLimitsTool, limitsDynamicAnswer } from './limits-tool';
import { DISK_DESCRIPTIONS, DISK_INPUT_SCHEMAS, DISK_TOOLS, diskDynamicAnswer, diskToolOf } from './disk-tool';
import { SELF_DESCRIPTIONS, SELF_INPUT_SCHEMAS, SELF_NAMESPACE, SELF_NAMESPACE_DESCRIPTION, selfCallOf, selfDynamicAnswer, selfToolsOffered, type SelfTool } from './self-tool';
import { toolReceipt, type WantedReceipts } from '../core/delegate-result';
import { UNTIL_INPUT_END, readDelegateIds } from '../../shared/synthetic';
import { claimStep } from '../core/sub-agent';
import { compactScope, fileLine, withScope } from '../core/permission-scope';
import {
  PRESETS,
  activityFor,
  buildInput,
  changeRecords,
  changeScope,
  changesToDiffs,
  commandTitle,
  draftItem,
  firstLine,
  mapHistory,
  mapLimits,
  limitsMeta,
  resetsMeta,
  mapMcp,
  mapModel,
  mapPlan,
  mapSkill,
  modeInfo,
  preset,
  samePath,
  sandboxPolicy,
  toEffort,
  transcript,
  unwrapCommand,
  innerCommand,
  warningNotice,
} from './codex-map';

/** Codex warnings already shown in this app run (config warnings arrive again for every thread). */
const shownWarnings = new Set<string>();
/** Codex's warnings about its own setup in this app run, for Settings › Agents (never the timeline). */
const setupWarnings: { text: string; detail?: string }[] = [];
const setupSeen = new Set<string>();

/** A warning about Codex's configuration or setup rather than this thread's work. */
export function isSetupWarning(w: { threadId?: string | null; message?: string | null }): boolean {
  return !w.threadId || /config(uration)?\b|config\.toml|setting|deprecat|feature flag/i.test(w.message ?? '');
}
import type {
  AccountLoginCompletedNotification,
  ApplyPatchApprovalParams,
  CommandExecutionApprovalDecision,
  CommandExecutionRequestApprovalParams,
  ErrorNotification,
  ExecCommandApprovalParams,
  FileChangeApprovalDecision,
  FileChangePatchUpdatedNotification,
  FileChangeRequestApprovalParams,
  GetAccountRateLimitsResponse,
  ConsumeAccountRateLimitResetCreditResponse,
  GetAccountResponse,
  ItemDeltaNotification,
  ItemNotification,
  ThreadItem,
  ListMcpServerStatusResponse,
  LoginAccountResponse,
  ModelListResponse,
  PermissionsRequestApprovalParams,
  PermissionsRequestApprovalResponse,
  RateLimitSnapshot,
  RequestId,
  ReviewDecision,
  ReviewTarget,
  SkillsListResponse,
  Thread,
  ThreadListResponse,
  ThreadStartResponse,
  TokenUsageBreakdown,
  ThreadTokenUsageUpdatedNotification,
  ToolRequestUserInputParams,
  ToolRequestUserInputResponse,
  Turn,
  TurnNotification,
  TurnPlanUpdatedNotification,
  TurnStartParams,
  UserInput,
  WarningNotification,
} from './codex-types';

const CLIENT_VERSION = VERSION;
const CAPS_TTL = 60_000;
const THREAD_TIMEOUT = 120_000;
/** A Browser tab or device switch turned on after the Codex thread started: Codex adds tools only to a new thread. */
export const NEW_THREAD_TOOLS = 'Codex gets it in a new chat';

/** The Codex app's plugin behind browser and computer use, when the app-server does not name it. */
const CUA_PLUGIN = 'unified-computer-use@openai-bundled';
const MCP_TTL = 10 * 60_000;
/** An app-server nobody uses is stopped after this long, so idle accounts cost no memory. */
const IDLE_STOP_MS = 3 * 60_000;
/** After the last session of an account closes, its app-server goes sooner. */
const LAST_SESSION_STOP_MS = 45_000;

/** Slash commands handled by CodexSession.send(). Keep in sync with runCommand(). */
const COMMANDS: CommandInfo[] = [
  { name: 'compact', description: 'Summarize the conversation to free up context', kind: 'builtin' },
  {
    name: 'review',
    description: 'Review uncommitted changes, or follow custom review instructions',
    argumentHint: '[instructions]',
    kind: 'builtin',
  },
];

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Whether a sender's guard (`SendOptions.check`) lets its message go now. */
function passes(check: () => void): boolean {
  try {
    check();
    return true;
  } catch {
    return false;
  }
}

/**
 * OpenAI Codex via `codex app-server` (JSON-RPC v2 over stdio). One shared child process
 * per provider, started lazily and restarted on demand; threads are multiplexed by id.
 */
/** A function tool as `thread/start` takes it (`DynamicToolFunctionSpec`). */
export type CodexFunctionTool = { type: 'function'; name: string; description: string; inputSchema: unknown; deferLoading?: boolean };
/** A dynamic tool: a function, or a namespace of functions (`DynamicToolSpec`); a deferred function must sit in a namespace. */
export type CodexDynamicTool = CodexFunctionTool | { type: 'namespace'; name: string; description: string; tools: CodexFunctionTool[] };
/**
 * How small a Codex model says it is, by its name (a nano, a mini) and the words of its catalog entry
 * ("Fast and affordable model for easier tasks"); 0 for one that says nothing of it.
 */
function smallness(m: ModelInfo): number {
  const name = `${m.id} ${m.name}`;
  const said = m.description ?? '';
  let n = 0;
  if (/\bnano\b/i.test(name)) n += 4;
  else if (/\bmini\b/i.test(name)) n += 3;
  if (/\b(affordable|cheap(est)?|lightweight|small(est)?|mini)\b/i.test(said)) n += 2;
  if (/\b(fast(est)?|quick(est)?|easier|simpler|simple tasks)\b/i.test(said)) n += 1;
  return n;
}

/**
 * The model that names a chat (`CodexProvider.quickTitle`): the smallest one this account's Codex
 * offers (by name and catalog words; a current one before a legacy one, one in the picker before a
 * hidden one), with its lowest effort. None when no model says it is small: no title then.
 */
export function titleModelOf(models: readonly ModelInfo[]): { id: string; effort?: Effort } | undefined {
  const legacy = (m: ModelInfo) => /^(legacy|previous generation)\b/i.test(m.description ?? '');
  const rank = (m: ModelInfo) => smallness(m) * 4 + (legacy(m) ? 0 : 2) + (m.picker ? 1 : 0);
  let best: ModelInfo | undefined;
  for (const m of models) if (smallness(m) > 0 && (!best || rank(m) > rank(best))) best = m;
  if (!best) return undefined;
  const m = best;
  const effort = (['minimal', 'low'] as Effort[]).find((e) => m.efforts?.includes(e));
  return { id: m.id, ...(effort ? { effort } : {}) };
}

/** A Codex sub-agent's step under its spawn step: one id per receiver thread, turn and item. */
export const receiverStepId = (spawn: string, tid: string, turnId: string | undefined, itemId: string) => `${spawn}>${tid}:${turnId ?? ''}:${itemId}`;

/**
 * The thread a title is asked in: ephemeral (never written to the account's history), the title's
 * own instructions instead of Codex's, no environment (so no shell and no file of the folder read),
 * read-only and never asking, no web search, no AGENTS.md, and an explicit empty tool configuration
 * that does not depend on what the inventory knows: the account's MCP servers replaced by none (a
 * config override replaces the whole table), apps off by default with none listed, the plugins
 * table replaced by the known ones (`plugins`, the bundled computer-use one always) switched off,
 * no tools of Sable's and no capability roots. `titleIsolated` then checks the thread itself.
 */
export function titleThreadParams(prompt: TitlePrompt, model: string, plugins: readonly string[] = []): Record<string, unknown> {
  const config: Record<string, unknown> = {
    web_search: 'disabled',
    project_doc_max_bytes: 0,
    mcp_servers: {},
    apps: { _default: { enabled: false, destructive_enabled: false, open_world_enabled: false } },
    plugins: Object.fromEntries([...new Set([CUA_PLUGIN, ...plugins])].map((id) => [id, { enabled: false }])),
  };
  return {
    model,
    cwd: existsSync(prompt.cwd) ? prompt.cwd : homedir(),
    approvalPolicy: 'never',
    sandbox: 'read-only',
    ephemeral: true,
    baseInstructions: prompt.system,
    environments: [],
    dynamicTools: [],
    selectedCapabilityRoots: [],
    config,
  };
}

/** How long the title thread's own MCP listing may take (with no server it answers at once). */
const TITLE_CHECK_MS = 10_000;
/** The most of a quick answer (a title, a commit message) kept: past it the turn is stopped. */
export const QUICK_MAX_CHARS = 16_000;

/** The one turn of a title thread: the prompt as text, the lowest effort, no reasoning summary. */
export function titleTurnParams(threadId: string, prompt: TitlePrompt, effort?: Effort): TurnStartParams & { summary: string } {
  return { threadId, input: [{ type: 'text', text: prompt.user, text_elements: [] }], ...(effort ? { effort } : {}), summary: 'none' };
}

/** The namespace that holds the deferred Browser tab tools. */
export const BROWSER_NAMESPACE = SABLE_BROWSER_NAMESPACE;
const BROWSER_NAMESPACE_DESCRIPTION = "Tools that work the page open in Sable's Browser tab: snapshot, click, type, press, scroll, evaluate, logs, wait, navigate.";

/** Codex's asks for approval (not its questions, which always wait for the person). */
const ASKS = new Set(['item/commandExecution/requestApproval', 'item/fileChange/requestApproval', 'item/permissions/requestApproval', 'execCommandApproval', 'applyPatchApproval']);

export class CodexProvider implements Provider {
  readonly id = 'codex' as const;
  readonly name = 'Codex';

  /** threadId → session */
  readonly sessions = new Map<string, CodexSession>();
  /** Includes sessions still waiting for thread/resume on this process. */
  readonly attached = new Map<CodexSession, CodexRpc>();
  // A timed-out resume or unsubscribe can outlive its handle, including a close at a limit.
  readonly threadWriters = new Map<string, CodexRpc>();
  conversationReleased(id: string) {
    return !this.threadWriters.has(id);
  }
  async unsubscribe(rpc: CodexRpc, id: string, reloading = false) {
    await rpc.request('thread/unsubscribe', { threadId: id }, 10_000);
    if (!reloading && this.threadWriters.get(id) === rpc) this.threadWriters.delete(id);
  }
  /** Codex's own sub-agents by their thread, to the chat whose spawn step shows them (news of their threads goes there). */
  readonly receivers = new Map<string, CodexSession>();
  /** Turns of threads no spawn registered yet (thread id → turn id): taken when the spawn registers them. */
  readonly earlyTurns = new Map<string, string>();
  private rpc: CodexRpc | null = null;
  private starting: Promise<CodexRpc> | null = null;
  private disposed = false;
  private versionCache?: { installed: boolean; version?: string; problem?: string };
  private capsCache = new Map<string, { at: number; caps: Promise<Capabilities> }>();
  private lastAuth?: AuthState;
  private loginInfoUntil = 0;
  private signInGeneration = 0;
  private loginGeneration = 0;
  private snapshots = new Map<string, RateLimitSnapshot>();
  private mcpCache?: McpServerInfo[];
  private mcpAt = 0;
  private mcpLoading?: Promise<McpServerInfo[]>;
  private pendingLogin?: { loginId: string; resolve: () => void; reject: (e: Error) => void; cancelled: boolean; timer: NodeJS.Timeout };
  /** CODEX_HOME for an extra account; empty for the built-in default (the CLI's own ~/.codex). */
  private readonly env?: Record<string, string>;
  private lastUse = 0;
  private idleTimer?: NodeJS.Timeout;
  /** An app-server this provider is stopping on purpose (its exit is not news). */
  private stopping?: CodexRpc;
  /** Threads a title is being asked in (`quickTitle`), by id: their notifications go to that call, never to a chat. */
  private titleThreads = new Map<string, (method: string, p: any) => void>();

  private delegateProcesses = new Set<CodexProvider>();
  private readonly rpcOwner: { account: symbol };

  forDelegate() {
    // The delegate owns its server until its task and receivers finish. An old
    // server's account readings no longer belong to the folder after a sign-in.
    const generation = this.signInGeneration;
    return new CodexProvider({ ...this.ctx, emit: event => {
      if (generation !== this.signInGeneration && (event.type === 'provider.updated' || event.type === 'caps.updated' || event.type === 'limits.updated')) return;
      this.ctx.emit(event);
    } }, this);
  }

  terminateOpeningDelegate() { return this.delegateOwner ? this.dispose(true) : Promise.resolve(); }

  constructor(readonly ctx: ProviderContext, readonly delegateOwner?: CodexProvider) {
    this.rpcOwner = { account: delegateOwner?.rpcOwner.account ?? Symbol() };
    if (ctx.account?.dir) this.env = { CODEX_HOME: ctx.account.dir };
  }

  /** The CODEX_HOME this account's Codex uses: its own, the user's CODEX_HOME, or ~/.codex. */
  configHome(): string {
    return this.env?.CODEX_HOME ?? process.env.CODEX_HOME ?? path.join(homedir(), '.codex');
  }

  async delegateReceipts(session: string, _cwd: string, _after: string | undefined, wanted: WantedReceipts, signal = AbortSignal.timeout(3000)) {
    const deadline = Date.now() + 3000;
    const rpc = await this.client('history');
    signal.throwIfAborted();
    const receipts = new Set<string>();
    const response = await rpc.request<{ thread: Thread }>('thread/read', { threadId: session, includeTurns: true }, Math.max(1, deadline - Date.now()));
    signal.throwIfAborted();
    if (!response.thread?.turns?.length) throw new Error('The Codex conversation is unavailable for report reconciliation.');
    for (const turn of response.thread.turns) for (const item of turn.items ?? []) {
      if (item.type === 'userMessage') for (const block of item.content) {
        if (block.type === 'text' && typeof block.text === 'string') readDelegateIds(block.text, receipts, wanted.ids);
      }
      if (item.type === 'dynamicToolCall' && (item.status === 'completed' || item.status === 'failed')) {
        const key = toolReceipt(turn.id + ':' + item.id, item.contentItems, wanted.tools);
        if (key) receipts.add('tool:' + key);
      }
    }
    // A terminal turn in a replay does not prove this particular input was durably excluded.
    return { ids: receipts, settled: receipts.size > 0 && receipts.size === wanted.ids.size + wanted.tools.size };
  }

  /** Copies the thread's rollout from another account's CODEX_HOME into this one (see accounts/handover). */
  async adoptConversation(fromHome: string, threadId: string): Promise<boolean> {
    return carryCodexConversation(fromHome, this.configHome(), threadId);
  }

  /** The used-up window of the last known limits (for a refused turn's notice). */
  fullWindow(model?: string): RateLimit | undefined {
    return mapLimits([...this.snapshots.values()])
      .filter((l) => l.percent >= 100 && (!l.resetsAt || l.resetsAt > Date.now()) && (model === undefined || windowForModel(l, model)))
      .sort((a, b) => (b.resetsAt ?? 0) - (a.resetsAt ?? 0))[0];
  }

  // ── idle stop ──

  private armIdle(ms = IDLE_STOP_MS) {
    clearTimeout(this.idleTimer);
    // After a sleep the stop falls due while the app-server may be renewing its sign-in: spread out (auth-gate.ts).
    const due = Date.now() + ms;
    this.idleTimer = setTimeout(() => authGate.afterWake(() => this.stopIfIdle(ms), due), ms);
    this.idleTimer.unref?.();
  }

  private closingRpc?: Promise<void>;

  private stopIfIdle(ms: number) {
    const rpc = this.rpc;
    if (!rpc || this.disposed) return;
    const busy = rpc.inFlight || this.limitsRun || this.attached.size > 0 || this.titleThreads.size > 0 || this.remoteWanted.size > 0 || !!this.pendingLogin || !!this.mcpLoading || !!this.starting;
    const quietFor = Date.now() - this.lastUse;
    if (busy || quietFor < ms) return this.armIdle(busy ? IDLE_STOP_MS : Math.max(1000, ms - quietFor));
    this.ctx.log('[codex] stopping idle app-server');
    this.rpc = null;
    this.stopping = rpc;
    this.closingRpc = rpc.close(undefined, 'idle').finally(() => { this.closingRpc = undefined; });
    void this.closingRpc.catch(() => {});
  }

  /** The CLI's version is read again (after an update). */
  forgetVersion() {
    this.versionCache = undefined;
  }

  /** The CLI's version as `codex --version` says it (kept until `forgetVersion`); starts no app-server. */
  async cliVersion(): Promise<string | undefined> {
    return (await this.version(true)).version;
  }

  /** Whether this account has a Codex process now (an update's new binary reaches it only when it starts again). */
  hasProcess(): boolean {
    return !!this.rpc?.alive || !!this.starting;
  }

  /**
   * `--version` of another Codex binary (services/agent-updates.ts: the person's own CLI, a fresh copy of
   * Sable's), through this account's start gate as every launch of the CLI is. Undefined when it does
   * not answer with a version within 15 s.
   */
  runVersion(cmd: { file: string; args: string[]; shell: boolean; env: NodeJS.ProcessEnv }): Promise<string | undefined> {
    const key = gateKey(this.id, this.configHome());
    return authGate.run(key, () => new Promise<string | undefined>((resolve) => {
      execFile(cmd.file, cmd.args, { shell: cmd.shell, windowsHide: true, timeout: 15_000, env: cmd.env }, (err, stdout) => {
        const m = `${stdout ?? ''}`.match(/(\d+\.\d+\.\d+[\w.-]*)/);
        resolve(m?.[1]);
      });
    }), this.scope('version'));
  }

  /** Called by a session when it closes: the last one lets the app-server go soon. */
  sessionClosed() {
    if (this.sessions.size === 0) this.armIdle(LAST_SESSION_STOP_MS);
  }

  // ── process ──

  scope(reason: StartReason): AuthScope {
    return { agent: this.id, accountId: this.ctx.account?.id ?? 'default', reason, journal: this.ctx.journal };
  }

  async client(reason: StartReason = 'chat'): Promise<CodexRpc> {
    // An auxiliary launch may sleep after wake. A chat arriving during that
    // time must still be able to start the shared app-server itself.
    if (!this.rpc?.alive && ['caps', 'limits', 'status', 'history'].includes(reason)) await authGate.beforeRead();
    if (this.closingRpc) await this.closingRpc;
    if (this.disposed) throw new Error('Codex provider is shut down');
    this.lastUse = Date.now();
    if (this.rpc?.alive) return this.rpc;
    this.armIdle();
    if (!this.starting) {
      // Experimental API: remote control lives there (the rest of the protocol is unchanged).
      this.starting = CodexRpc.start({ log: this.ctx.log, clientVersion: CLIENT_VERSION, env: this.env, experimental: true, spawned: this.delegateOwner ? rpc => { this.spawnedDelegate = rpc; } : undefined, folder: gateKey(this.id, this.configHome()), owner: this.rpcOwner, scope: this.scope(reason), closing: () => this.disposed || !!this.ctx.closing?.() })
        .then(async (rpc) => {
          if (this.disposed) {
            if (this.delegateOwner) await this.stopDelegateRpc(rpc, true);
            else await rpc.close(undefined, 'quit');
            throw new Error('Codex provider is shut down');
          }
          rpc.onNotification = (m, p) => { if (this.rpc === rpc) this.onNotification(m, p); };
          rpc.onRequest = (m, p, id) => this.rpc === rpc ? this.onServerRequest(m, p, id) : Promise.reject(new RpcError('Codex app-server stopped'));
          rpc.onExit = (info) => this.onExit(rpc, info);
          this.rpc = rpc;
          // Remote control belongs to the process: a new one picks it up again.
          if (this.remoteWanted.size) setTimeout(() => void this.syncRemote(), 0);
          return rpc;
        })
        .finally(() => {
          this.starting = null;
        });
    }
    return this.starting;
  }

  private onExit(rpc: CodexRpc, info: ExitInfo) {
    for (const [id, owner] of this.threadWriters) if (owner === rpc) this.threadWriters.delete(id);
    if (this.rpc === rpc) this.rpc = null;
    this.remoteOn = false;
    if (this.stopping === rpc) {
      this.stopping = undefined;
      return;
    }
    if (this.disposed) return;
    const tail = info.stderr
      .replace(/\x1b\[[0-9;]*m/g, '')
      .trim()
      .split('\n')
      .slice(-3)
      .join('\n');
    this.ctx.log('[codex] app-server exited', info.code ?? info.signal ?? '', tail);
    const msg = `Codex app-server exited${info.code !== null ? ` (code ${info.code})` : ''}`;
    this.earlyTurns.clear();
    for (const [s, owner] of this.attached) {
      if (owner !== rpc) continue;
      this.attached.delete(s);
      if (this.sessions.get(s.threadId) === s) this.sessions.delete(s.threadId);
      s.onServerDied(msg, tail);
    }
    if (this.pendingLogin) this.finishLogin(new Error(msg));
  }

  private onNotification(method: string, p: any) {
    // Fresh plan limits when a turn ends (the rolling updates are sparse).
    if (method === 'turn/completed') this.refreshLimitsSoon();
    switch (method) {
      case 'account/login/completed':
        return this.onLoginCompleted(p as AccountLoginCompletedNotification);
      case 'remoteControl/status/changed':
        this.remoteStatus = p?.status;
        return this.broadcastRemote();
      case 'configWarning':
        return this.noteWarning(p?.summary, p?.details);
      case 'warning':
        // A warning for no thread in particular (the app-server's own start-up); a thread's goes to its session.
        if (!p?.threadId) return this.noteWarning(p?.message);
        if (typeof p.threadId === 'string') this.sessions.get(p.threadId)?.onNotification(method, p);
        return;
      case 'account/updated': {
        const previous = this.lastAuth;
        this.loginInfoUntil = 0;
        void this.info()
          .then((info) => {
            if (previous && JSON.stringify(previous) !== JSON.stringify(info.auth)) this.ctx.emit({ type: 'provider.updated', provider: info });
          })
          .catch(() => {});
        return;
      }
      case 'account/rateLimits/updated': {
        const snap = p?.rateLimits as RateLimitSnapshot | undefined;
        if (!snap) return;
        const key = snap.limitId ?? 'codex';
        const prev = this.snapshots.get(key);
        // Sparse update: merge over the last full read.
        this.snapshots.set(key, { ...prev, ...snap, primary: snap.primary ?? prev?.primary ?? null, secondary: snap.secondary ?? prev?.secondary ?? null });
        this.ctx.emit({ type: 'limits.updated', provider: 'codex', limits: mapLimits([...this.snapshots.values()]), meta: limitsMeta([...this.snapshots.values()]) });
        return;
      }
      default: {
        const tid = p?.threadId;
        if (typeof tid !== 'string') return;
        const title = this.titleThreads.get(tid);
        if (title) return title(method, p);
        const session = this.sessions.get(tid);
        if (session) return session.onNotification(method, p);
        const owner = this.receivers.get(tid);
        if (owner) return owner.onReceiverNews(tid, method, p);
        // A sub-agent's turn can start before its spawn call registered the thread: its turn id is
        // kept, so a limit can still interrupt it (review wave 17, #6). Bounded.
        if (method === 'turn/started' && typeof p?.turn?.id === 'string') {
          this.earlyTurns.set(tid, p.turn.id);
          while (this.earlyTurns.size > 200) this.earlyTurns.delete(this.earlyTurns.keys().next().value!);
        } else if (method === 'turn/completed' || method === 'thread/closed') this.earlyTurns.delete(tid);
      }
    }
  }

  /**
   * A chat's title from Codex's smallest model, on this account (its own app-server and CODEX_HOME):
   * one prompt in an ephemeral thread with no environment, no tools and the title's own instructions,
   * the lowest effort, nothing kept. Null when this account has no small model or gives no answer.
   * `holds`: whether the chat still wants this title (ChatTitles: still open, titles on, its title
   * unchanged, the same agent and account); checked with the signal right before the prompt goes
   * out, so a title given up or no longer wanted while its thread started sends nothing. Null too
   * when the thread cannot be shown to have no MCP server (`titleIsolated`).
   */
  async quickTitle(prompt: TitlePrompt, signal: AbortSignal, holds?: () => boolean): Promise<string | null> {
    const wanted = () => !signal.aborted && (holds?.() ?? true);
    if (!wanted()) return null;
    const caps = await this.caps(undefined, prompt.purpose ?? 'title').catch(() => undefined);
    const pick = titleModelOf(caps?.models ?? []);
    if (!pick || !wanted()) return null;
    const rpc = await this.client(prompt.purpose ?? 'title');
    if (!wanted()) return null;
    const plugins = (this.mcpCache ?? []).flatMap((s) => (s.scope ? [s.scope] : []));
    const started = await rpc.request<ThreadStartResponse>('thread/start', titleThreadParams(prompt, pick.id, plugins), THREAD_TIMEOUT);
    const threadId = started.thread.id;
    // The thread exists from here: whatever happens next, it is let go (thread/unsubscribe) and never gets a prompt it should not.
    if (!wanted() || !(await this.titleIsolated(rpc, threadId)) || !wanted()) {
      void rpc.request('thread/unsubscribe', { threadId }, 10_000).catch(() => {});
      return null;
    }
    let text = '';
    let deltas = '';
    let turnId: string | undefined;
    // An answer longer than any title or commit message can be stops the turn there (review wave 8, #24).
    let overflow = false;
    let quit = () => {};
    const done = new Promise<void>((resolve, reject) => {
      quit = resolve;
      this.titleThreads.set(threadId, (method, p) => {
        if (method === 'item/agentMessage/delta' && typeof p?.delta === 'string') {
          if (overflow) return;
          deltas += p.delta;
          if (deltas.length > QUICK_MAX_CHARS) {
            deltas = deltas.slice(0, QUICK_MAX_CHARS);
            overflow = true;
            resolve();
          }
        } else if (method === 'item/completed' && p?.item?.type === 'agentMessage' && typeof p.item.text === 'string') text = p.item.text.slice(0, QUICK_MAX_CHARS);
        else if (method === 'turn/started' && p?.turn?.id) turnId ??= p.turn.id;
        else if (method === 'error' && !p?.willRetry) reject(new Error(p?.error?.message ?? 'Codex error'));
        else if (method === 'turn/completed') {
          if (p?.turn?.status === 'failed') reject(new Error(p.turn.error?.message ?? 'The title turn failed'));
          else resolve();
        }
      });
    });
    // Settled before it is awaited (an error while the turn starts): no unhandled rejection meanwhile.
    done.catch(() => {});
    const stop = () => quit();
    signal.addEventListener('abort', stop, { once: true });
    try {
      const r = await rpc.request<{ turn: Turn }>('turn/start', titleTurnParams(threadId, prompt, pick.effort), 60_000);
      turnId ??= r.turn?.id;
      if (!signal.aborted) await done;
    } finally {
      signal.removeEventListener('abort', stop);
      this.titleThreads.delete(threadId);
      if ((signal.aborted || overflow) && turnId) void rpc.request('turn/interrupt', { threadId, turnId }, 10_000).catch(() => {});
      void rpc.request('thread/unsubscribe', { threadId }, 10_000).catch(() => {});
    }
    if (signal.aborted) return null;
    return (text || deltas).trim() || null;
  }

  /**
   * Whether a title thread is shown to have no MCP server (none of the account's, no plugin's, no
   * app's): its own listing (`threadId`: that thread's connections) answers with an empty list. Any
   * server listed, no list, a failure or no answer in time: not shown, so no title.
   */
  private async titleIsolated(rpc: CodexRpc, threadId: string): Promise<boolean> {
    try {
      const r = await rpc.request<ListMcpServerStatusResponse>('mcpServerStatus/list', { threadId, detail: 'toolsAndAuthOnly', limit: 1 }, TITLE_CHECK_MS);
      if (Array.isArray(r?.data) && r.data.length === 0) return true;
      this.ctx.log('[codex] the title thread has MCP servers; no title');
    } catch (err) {
      this.ctx.log('[codex] the title thread could not be checked; no title:', errMsg(err));
    }
    return false;
  }

  private async onServerRequest(method: string, p: any, id: RequestId): Promise<unknown> {
    const tid: string | undefined = p?.threadId ?? p?.conversationId;
    const s = tid ? this.sessions.get(tid) : undefined;
    if (s) return s.onRequest(method, p, id);
    // Nobody to ask: refuse safely.
    switch (method) {
      case 'item/commandExecution/requestApproval':
      case 'item/fileChange/requestApproval':
        return { decision: 'decline' };
      case 'item/permissions/requestApproval':
        return { permissions: {}, scope: 'turn' };
      case 'item/tool/requestUserInput':
        return { answers: {} };
      case 'item/tool/call':
        return dynamicToolAnswer(p);
      case 'mcpServer/elicitation/request':
        return { action: 'decline', content: null, _meta: null };
      case 'execCommandApproval':
      case 'applyPatchApproval':
        return { decision: 'abort' };
      default:
        throw new RpcError(`Sable does not support ${method}`, -32601);
    }
  }

  // ── info & auth ──

  private version(force: boolean): Promise<{ installed: boolean; version?: string; problem?: string }> {
    if (this.versionCache?.installed || (this.versionCache && !force)) return Promise.resolve(this.versionCache);
    const cmd = resolveCodexCommand(['--version'], this.env);
    const scope = this.scope('version');
    const key = gateKey(this.id, this.configHome());
    return authGate.run(key, () => new Promise<NonNullable<typeof this.versionCache>>((resolve) => {
      if (this.ctx.closing?.()) throw new Error('Sable is closing');
      if (this.rpc?.alive || this.starting || this.delegateProcesses.size) return resolve({ installed: true, version: this.versionCache?.version });
      const child = execFile(cmd.file, cmd.args, { shell: cmd.shell, windowsHide: true, timeout: 15_000, env: cmd.env }, (err, stdout, stderr) => {
        const out = `${stdout ?? ''}`.trim();
        const m = out.match(/(\d+\.\d+\.\d+[\w.-]*)/);
        this.versionCache =
          err && !m
            ? { installed: false, problem: /ENOENT|not recognized|not found/i.test(`${err.message}${stderr}`) ? 'Codex CLI is not installed (npm i -g @openai/codex)' : `codex --version failed: ${firstLine(`${stderr || err.message}`, 160)}` }
            : { installed: true, version: m?.[1] ?? out };
        resolve(this.versionCache);
      });
      if (child.pid) {
        const end = scope.journal?.started(scope, key, child.pid);
        child.once('close', code => end?.(child.killed ? 'timeout' : code === 0 ? 'exit' : 'error', child.killed));
      }
    }), scope);
  }

  private async readAccount(rpc: CodexRpc, timeout: number): Promise<AuthState> {
    const r = await rpc.request<GetAccountResponse>('account/read', { refreshToken: false }, timeout);
    if (!r || typeof r.requiresOpenaiAuth !== 'boolean' && !r.account) throw new Error('Unknown Codex account status');
    const a = r.account;
    const plan = codexPlan(a, !a && !r.requiresOpenaiAuth);
    if (a?.type === 'chatgpt') return { loggedIn: true, method: 'chatgpt', email: a.email ?? undefined, ...plan, org: a.workspaceName ?? undefined };
    if (a) return { loggedIn: true, method: a.type, ...plan };
    if (!r.requiresOpenaiAuth) return { loggedIn: true, method: 'custom provider', ...plan };
    return { loggedIn: false };
  }

  async info(force = false): Promise<ProviderInfo> {
    const fresh = !!this.lastAuth && Date.now() < this.loginInfoUntil;
    if (!fresh) await authGate.beforeRead();
    const scope = this.scope('status');
    let pid = this.rpc?.pid;
    record(scope, { event: 'status', pid });
    const v = fresh || this.rpc?.alive ? { installed: true, version: this.versionCache?.version } : await this.version(force);
    const base = { id: this.id, name: this.name, installed: v.installed, version: v.version, ...(setupWarnings.length ? { warnings: setupWarnings.map(w => ({ ...w })) } : {}) };
    const unknown: AuthState = { loggedIn: false, checking: true };
    if (!v.installed) { record(scope, { event: 'status-answer', answer: 'unknown' }); return { ...base, auth: this.lastAuth ?? unknown, problem: v.problem }; }
    const generation = this.signInGeneration;
    try {
      let auth = this.lastAuth;
      if (!auth || Date.now() >= this.loginInfoUntil) {
        if (!this.rpc?.alive && !this.starting && this.delegateProcesses.size) throw new Error('Could not confirm the sign-in');
        const rpc = await this.client('status');
        pid = rpc.pid;
        await authGate.beforeRead();
        auth = await this.readAccount(rpc, 20_000);
        if (generation !== this.signInGeneration) return { ...base, auth: this.lastAuth ?? unknown };
        this.lastAuth = auth;
      }
      record(scope, { event: 'status-answer', answer: auth.loggedIn ? 'in' : 'out', pid });
      // The app-server is up and signed in: read the limits now (free, about half a second), so a
      // first launch has them when the app is ready instead of asking only once the UI is up and
      // waiting another round trip. A view that asks meanwhile shares this read.
      if (auth.loggedIn && (!fresh || this.rpc?.alive) && !this.limitsPrimed && !this.ctx.dormant?.(this.id)) {
        this.limitsPrimed = true;
        void this.limits().catch(() => {});
      }
      return { ...base, auth };
    } catch (err) {
      record(scope, { event: 'status-answer', answer: 'unknown', pid });
      return { ...base, auth: this.lastAuth ?? unknown, problem: errMsg(err) };
    }
  }

  /**
   * Records a warning about Codex's own setup (once per app run) and tells the UI, which shows it
   * as one quiet line in Settings › Agents. Never a timeline item.
   */
  noteWarning(message: string | null | undefined, detail?: string | null) {
    const n = warningNotice(detail ? `${message ?? ''}\n${detail}` : message, setupSeen);
    if (!n) return;
    setupWarnings.push(n);
    void this.info()
      .then((info) => this.ctx.emit({ type: 'provider.updated', provider: info }))
      .catch(() => {});
  }

  async login(): Promise<void> {
    if (this.pendingLogin) await this.cancelLogin();
    const generation = this.loginGeneration;
    const rpc = await this.client('login');
    if (generation !== this.loginGeneration) throw new Error('Sign-in cancelled');
    const r = await rpc.request<LoginAccountResponse>('account/login/start', { type: 'chatgpt' }, 30_000);
    if (r.type !== 'chatgpt' && r.type !== 'chatgptDeviceCode') return;
    if (generation !== this.loginGeneration) {
      await rpc.request('account/login/cancel', { loginId: r.loginId }, 10_000);
      throw new Error('Sign-in cancelled');
    }
    const url = r.type === 'chatgpt' ? r.authUrl : r.verificationUrl;
    const done = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        void rpc.request('account/login/cancel', { loginId: r.loginId }).catch(() => {});
        this.finishLogin(new Error('Login timed out'));
      }, 10 * 60_000);
      timer.unref();
      this.pendingLogin = { loginId: r.loginId, resolve, reject, cancelled: false, timer };
    });
    this.ctx.emit({
      type: 'auth.progress',
      provider: 'codex',
      state: 'url',
      url,
      message: r.type === 'chatgptDeviceCode' ? `Enter code ${r.userCode}` : 'Sign in with ChatGPT in your browser',
    });
    await done;
    const auth = await this.readAccount(rpc, 6000).catch(() => undefined);
    if (generation !== this.loginGeneration) throw new Error('Sign-in cancelled');
    // All ordinary threads share this app-server, including its completed sign-in.
    this.signInGeneration++;
    this.lastAuth = auth ?? { loggedIn: true };
    this.loginInfoUntil = auth ? Date.now() + 120_000 : 0;
    this.capsCache.clear();
    this.snapshots.clear();
    this.limitsAt = 0;
    this.limitsPrimed = false;
  }

  private finishLogin(err?: Error) {
    const l = this.pendingLogin;
    if (!l) return;
    this.pendingLogin = undefined;
    clearTimeout(l.timer);
    if (l.cancelled) l.reject(new Error('Sign-in cancelled'));
    else if (err) l.reject(err);
    else l.resolve();
  }

  private onLoginCompleted(p: AccountLoginCompletedNotification) {
    const l = this.pendingLogin;
    if (!l || (p.loginId && p.loginId !== l.loginId)) return;
    this.finishLogin(p.success ? undefined : new Error(p.error || 'Login failed'));
  }

  async cancelLogin(): Promise<void> {
    this.loginGeneration++;
    const l = this.pendingLogin;
    if (!l) return;
    l.cancelled = true;
    try {
      await this.rpc?.request('account/login/cancel', { loginId: l.loginId }, 10_000);
    } catch {
      /* already finished */
    }
    if (this.pendingLogin === l) this.finishLogin();
  }

  async logout(): Promise<void> {
    const rpc = await this.client('logout');
    await rpc.request('account/logout', undefined, 20_000);
    this.signInGeneration++;
    this.loginInfoUntil = 0;
    this.lastAuth = { loggedIn: false };
    this.capsCache.clear();
  }

  // ── remote control (one per app-server process, shared by its sessions) ──

  private remoteWanted = new Set<CodexSession>();
  private remoteOn = false;
  private remoteStatus?: string;
  private pairing?: { code: string; expiresAt: number };
  private remoteSync?: Promise<void>;

  setRemote(session: CodexSession, on: boolean) {
    if (on) this.remoteWanted.add(session);
    else {
      this.remoteWanted.delete(session);
      session.setRemoteState(undefined);
    }
    return this.syncRemote();
  }

  private syncRemote(): Promise<void> {
    const run = (this.remoteSync ?? Promise.resolve()).then(async () => {
      const want = this.remoteWanted.size > 0;
      if (want === this.remoteOn && (!want || this.pairing)) return this.broadcastRemote();
      const rpc = await this.client('remote');
      if (want) {
        const r = await rpc.request<{ status: string }>('remoteControl/enable', { ephemeral: true }, 20_000);
        this.remoteOn = true;
        this.remoteStatus = r.status;
        const p = await rpc.request<{ manualPairingCode: string | null; pairingCode: string; expiresAt: number | bigint }>('remoteControl/pairing/start', { manualCode: true }, 20_000).catch((err) => {
          this.ctx.log('[codex] remote pairing failed:', errMsg(err));
          return undefined;
        });
        if (p) this.pairing = { code: p.manualPairingCode ?? p.pairingCode, expiresAt: Number(p.expiresAt) * 1000 };
      } else {
        await rpc.request('remoteControl/disable', { ephemeral: true }, 20_000).catch(() => {});
        this.remoteOn = false;
        this.pairing = undefined;
      }
      this.broadcastRemote();
    });
    this.remoteSync = run.catch((err) => {
      const msg = errMsg(err);
      this.ctx.log('[codex] remote control failed:', msg);
      for (const s of this.remoteWanted) s.setRemoteState({ status: /unknown|not supported|-32601/i.test(msg) ? 'This Codex version has no remote control' : 'Remote control could not start', tone: 'error' });
    });
    return this.remoteSync;
  }

  private broadcastRemote() {
    const s = this.remoteStatus;
    const code = this.pairing && this.pairing.expiresAt > Date.now() ? this.pairing.code : undefined;
    const state =
      s === 'connected'
        ? { status: code ? 'Connected. Pair from the Codex app on another device with this code' : 'Connected', tone: 'ok' as const, code }
        : s === 'connecting'
          ? { status: 'Connecting to remote control', tone: 'waiting' as const, code }
          : s === 'errored'
            ? { status: 'Remote control could not connect. It may already be on in the Codex app', tone: 'error' as const }
            : { status: 'Remote control is off', tone: 'waiting' as const };
    for (const sess of this.remoteWanted) sess.setRemoteState(state);
  }

  /** The plugin that gives Codex browser and computer use (from the Codex app), when this setup has it. */
  computerUsePlugin(list = this.mcpCache): string | undefined {
    return list?.find((s) => s.scope && /computer-use/i.test(s.scope))?.scope;
  }

  // ── developer instructions ──

  /** Whether new threads get the user's profile and remember_about_user (Settings › Profile). */
  profileOn() {
    return !!this.ctx.profile?.().enabled();
  }

  /** The user's profile as it goes into the instructions, with the line about the tool (empty when off). */
  /** The user's profile for the prompt; for a chat as its conversation began with it (server/core/pinned-prompt.ts). */
  profileText(meta?: { id?: string; providerSessionId?: string }) {
    try {
      return pinnedProfile(meta?.id, meta?.providerSessionId, this.ctx.profile?.().prompt(true) ?? '');
    } catch (err) {
      this.ctx.log('[codex] the profile could not be read:', errMsg(err));
      return '';
    }
  }

  /** The Disk cleaner's brief: only for that chat (`SessionMeta.disk`, `services/disk.ts`). */
  diskText(meta?: Pick<SessionMeta, 'disk'>): string {
    if (!meta?.disk) return '';
    return this.ctx.diskBrief?.() ?? '';
  }

  /** The Customize chat's brief: only for that chat (`SessionMeta.custom`). */
  customText(meta?: Pick<SessionMeta, 'custom' | 'disk'>): string {
    if (!meta?.custom) return '';
    try {
      return this.ctx.customBrief?.() ?? '';
    } catch (err) {
      this.ctx.log('[codex] the Customize brief could not be made:', errMsg(err));
      return '';
    }
  }

  /** track_work: a process the agent started outside its tools, watched by Sable from now on. */
  trackWork(rt: SessionRuntime, args: unknown, stepId?: string): { ok: boolean; text: string } {
    return this.ctx.trackWork?.(rt, args, stepId) ?? { ok: false, text: 'Sable cannot track work in this session.' };
  }

  /** Sable's own tools (`self-tool.ts`): run by the bridge for this chat. */
  selfControl(rt: SessionRuntime, tool: SelfTool, args: unknown, stepId?: string, signal?: AbortSignal): Promise<{ ok: boolean; text: string }> {
    return this.ctx.selfControl?.(rt, tool, args, stepId, signal) ?? Promise.resolve({ ok: false, text: 'Sable cannot do that in this session.' });
  }

  /** Sable's own tools this chat's agent gets: reading always, acting while "Let agents use Sable" is on. */
  selfTools(meta?: Pick<SessionMeta, 'options' | 'custom' | 'disk'> & { id?: string }): readonly SelfTool[] {
    if (!this.ctx.selfControl || !selfToolsFor(meta)) return [];
    return selfToolsOffered(this.ctx.settings?.().selfControl !== false);
  }

  /** usage_limits: the plan windows of the chat's account, from the reading Sable holds. */
  usageLimits(rt: SessionRuntime): Promise<{ ok: boolean; text: string }> {
    return this.ctx.usageLimits?.(rt) ?? Promise.resolve({ ok: false, text: 'Sable cannot read the limits in this session.' });
  }

  /** remember_about_user: one fact into the profile. */
  rememberAboutUser(args: unknown): { ok: boolean; text: string } {
    const profile = this.ctx.profile?.();
    if (!profile) return { ok: false, text: 'The profile is not available.' };
    const fact = args && typeof args === 'object' ? (args as Record<string, unknown>).fact : undefined;
    return profile.remember(fact);
  }

  /**
   * Developer instructions for a thread: what the user configured for this folder
   * (developer_instructions in config.toml) followed by the short-answers instruction and the
   * generative UI hint when those settings are on. Undefined means "send nothing" (Codex then uses
   * the config as it is).
   */
  async developerInstructions(cwd: string, meta?: Pick<SessionMeta, 'options' | 'custom' | 'disk'> & { id?: string; providerSessionId?: string }): Promise<string | undefined> {
    const settings = this.ctx.settings?.();
    const ours = [settings?.conciseReplies === false ? '' : CONCISE_REPLIES_PROMPT, widgetsEnabled(settings) ? WIDGET_FENCE_HINT : '', meta && browserTabEnabled(meta) ? BROWSER_HINT : '', meta && deviceEnabled(meta) ? DEVICE_HINT : '', this.profileText(meta), this.customText(meta), this.diskText(meta), chatReplyInstruction(settings, meta), this.ctx.selfControl ? selfControlInstruction(settings, meta) : '', quietProgramsPrompt()].filter(Boolean).join('\n\n');
    if (!ours) return undefined;
    let own: string | undefined;
    try {
      const rpc = await this.client();
      const r = await rpc.request<{ config?: { developer_instructions?: string | null } }>('config/read', { cwd }, 15_000);
      own = r.config?.developer_instructions?.trim() || undefined;
    } catch (err) {
      this.ctx.log('[codex] config/read failed:', errMsg(err));
    }
    return own ? `${own}\n\n${ours}` : ours;
  }

  /**
   * Client-defined tools for a new thread: show_widget while generative UI is on, and the Browser tab
   * tools while that capability is on. The app-server accepts a deferred tool only inside a namespace,
   * so the page-acting ones go in one (`sable_browser`); a call to them arrives as
   * `{ namespace: 'sable_browser', tool: 'browser_click' }`, and `browserOp` reads the plain tool name.
   */
  dynamicTools(meta?: Pick<SessionMeta, 'options' | 'custom' | 'disk'> & { id?: string }): CodexDynamicTool[] | undefined {
    const tools: CodexDynamicTool[] = [];
    if (widgetsEnabled(this.ctx.settings?.())) tools.push({ type: 'function', name: WIDGET_TOOL, description: WIDGET_DESCRIPTION, inputSchema: WIDGET_INPUT_SCHEMA });
    // The user's profile: one short fact at a time, merged by Sable (never secrets).
    if (this.profileOn()) tools.push({ type: 'function', name: PROFILE_TOOL, description: PROFILE_DESCRIPTION, inputSchema: PROFILE_INPUT_SCHEMA });
    // track_work: work the agent started outside its tools, watched by Sable (a chat's own agent only).
    if (meta && !meta.id?.startsWith('sub-') && !meta.options?.readOnly && this.ctx.trackWork) tools.push({ type: 'function', name: TRACK_TOOL, description: TRACK_DESCRIPTION, inputSchema: TRACK_INPUT_SCHEMA });
    // usage_limits: the plan windows of the chat's account, so the agent can pace its work (a chat's own agent only).
    if (meta && !meta.id?.startsWith('sub-') && !meta.options?.readOnly && this.ctx.usageLimits) tools.push({ type: 'function', name: LIMITS_TOOL, description: LIMITS_DESCRIPTION, inputSchema: LIMITS_INPUT_SCHEMA });
    // The Disk cleaner's two tools: only in that chat, reading and proposing only (`disk-tool.ts`).
    if (meta?.disk && !meta.id?.startsWith('sub-') && this.ctx.diskTool) for (const name of DISK_TOOLS) tools.push({ type: 'function', name, description: DISK_DESCRIPTIONS[name], inputSchema: DISK_INPUT_SCHEMAS[name] as CodexFunctionTool['inputSchema'] });
    // Sable's own tools: the agent sees and operates the app (a chat's own agent only, never the Customize chat).
    // Reading in every request; acting behind Codex's tool search, in Sable's own namespace.
    const self = this.selfTools(meta);
    const acting: CodexFunctionTool[] = [];
    for (const name of self) {
      const fn: CodexFunctionTool = { type: 'function', name, description: SELF_DESCRIPTIONS[name], inputSchema: SELF_INPUT_SCHEMAS[name] };
      if (name === 'sable_read') tools.push(fn);
      else acting.push({ ...fn, deferLoading: true });
    }
    if (acting.length) tools.push({ type: 'namespace', name: SELF_NAMESPACE, description: SELF_NAMESPACE_DESCRIPTION, tools: acting });
    // Sub-agents from the other agent (Claude Code), while it is installed and signed in.
    if (meta && !meta.id?.startsWith('sub-') && !meta.options?.readOnly && this.ctx.runAgent)
      for (const agent of delegateOrder(this.ctx.otherAgents?.() ?? [])) {
        const name = AGENT_TOOLS[agent];
        if (name) tools.push({ type: 'function', name, description: agentToolDescription(agent), inputSchema: AGENT_INPUT_SCHEMA });
      }
    // The Browser tab tools, while the session's capability is on (a thread keeps what it was started with).
    // Those that work an open page wait behind Codex's tool search until the agent looks for them.
    if (meta && browserTabEnabled(meta)) {
      const deferred: CodexFunctionTool[] = [];
      for (const op of BROWSER_OPS) {
        const fn: CodexFunctionTool = { type: 'function', name: BROWSER_TOOLS[op], description: BROWSER_DESCRIPTIONS[op], inputSchema: BROWSER_INPUT_SCHEMAS[op] };
        if (BROWSER_CORE.has(op)) tools.push(fn);
        else deferred.push({ ...fn, deferLoading: true });
      }
      if (deferred.length) tools.push({ type: 'namespace', name: BROWSER_NAMESPACE, description: BROWSER_NAMESPACE_DESCRIPTION, tools: deferred });
    }
    // The Android device tools, while the session's "Device" capability is on: looking in the prompt, working the device deferred.
    if (meta && deviceEnabled(meta)) {
      const deferred: CodexFunctionTool[] = [];
      for (const op of DEVICE_OPS) {
        const fn: CodexFunctionTool = { type: 'function', name: DEVICE_TOOLS[op], description: DEVICE_DESCRIPTIONS[op], inputSchema: DEVICE_INPUT_SCHEMAS[op] };
        if (DEVICE_CORE.has(op)) tools.push(fn);
        else deferred.push({ ...fn, deferLoading: true });
      }
      if (deferred.length) tools.push({ type: 'namespace', name: DEVICE_NAMESPACE, description: DEVICE_NAMESPACE_DESCRIPTION, tools: deferred });
    }
    return tools.length ? tools : undefined;
  }

  // ── capabilities ──

  caps(cwd?: string, reason: StartReason = 'caps'): Promise<Capabilities> {
    const key = cwd ? path.resolve(cwd) : '';
    const hit = this.capsCache.get(key);
    if (hit && Date.now() - hit.at < CAPS_TTL) return hit.caps;
    const caps = this.loadCaps(key || undefined, reason);
    this.capsCache.set(key, { at: Date.now(), caps });
    caps.catch(() => this.capsCache.delete(key));
    return caps;
  }

  private async loadCaps(cwd: string | undefined, reason: StartReason): Promise<Capabilities> {
    const rpc = await this.client(reason);
    await authGate.beforeRead();
    const models = async (): Promise<ModelInfo[]> => {
      const out: ModelInfo[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 10; page++) {
        const r: ModelListResponse = await rpc.request<ModelListResponse>('model/list', { cursor, limit: 100 }, 20_000);
        // Hidden and superseded models come too (listed under Show all); the picker flag says which the agent offers.
        for (const m of r.data ?? []) out.push(mapModel(m));
        cursor = r.nextCursor;
        if (!cursor) break;
      }
      if (out.length && !out.some((m) => m.isDefault)) (out.find((m) => m.picker) ?? out[0]).isDefault = true;
      return out;
    };
    const skills = async () => {
      const r = await rpc.request<SkillsListResponse>('skills/list', cwd ? { cwds: [cwd] } : {}, 20_000);
      const seen = new Set<string>();
      return (r.data ?? [])
        .flatMap((e) => e.skills ?? [])
        .filter((s) => s.enabled !== false && !seen.has(s.name) && seen.add(s.name))
        .map(mapSkill);
    };
    const soft = <T,>(p: Promise<T>, fallback: T, what: string) =>
      p.catch((err) => {
        this.ctx.log(`[codex] ${what} failed:`, errMsg(err));
        return fallback;
      });
    // MCP inventory is slow (it boots every configured server; ~50s here): never block on it.
    if (!this.mcpCache || Date.now() - this.mcpAt > MCP_TTL) void this.refreshMcp();
    const [m, s] = await Promise.all([models(), soft(skills(), [], 'skills/list')]);
    return {
      models: m,
      modes: PRESETS.map(modeInfo),
      commands: COMMANDS,
      skills: s,
      agents: [],
      mcpServers: this.mcpCache ?? [],
      tools: ['shell', 'apply_patch', 'update_plan', 'web_search', 'view_image'],
      skillTrigger: '$',
      features: { images: true, thinking: true, rewind: false, steer: true, compact: true, fast: false, ultracode: false, ...this.optionalFeatures() },
    };
  }

  /** What this setup adds: the Codex app's computer-use plugin (browser + desktop), remote control. */
  optionalFeatures(list = this.mcpCache) {
    const cua = !!this.computerUsePlugin(list);
    return { browser: cua, computerUse: cua, linkedBrowserComputer: cua, remoteControl: this.lastAuth?.method === 'chatgpt' };
  }

  /** Background MCP refresh; pushes the result into cached caps and open sessions. */
  refreshMcp(threadId?: string): Promise<McpServerInfo[]> {
    if (this.mcpLoading) return this.mcpLoading;
    const generation = this.signInGeneration;
    const run = (async () => {
      await authGate.beforeRead();
      const rpc = await this.client('caps');
      const r = await rpc.request<ListMcpServerStatusResponse>(
        'mcpServerStatus/list',
        { detail: 'toolsAndAuthOnly', limit: 100, ...(threadId ? { threadId } : {}) },
        120_000,
      );
      return (r.data ?? []).map(mapMcp);
    })()
      .then((list) => {
        this.mcpCache = list;
        this.mcpAt = Date.now();
        const features = this.optionalFeatures(list);
        for (const [cwd, entry] of this.capsCache) {
          entry.caps = entry.caps.then((c) => ({ ...c, mcpServers: list, features: { ...c.features, ...features } }));
          // The home composer asked before this slow inventory finished: tell it.
          void entry.caps.then(caps => {
            if (generation === this.signInGeneration) this.ctx.emit({ type: 'caps.updated', provider: 'codex', cwd: cwd || undefined, caps });
          }).catch(() => {});
        }
        for (const s of this.sessions.values()) s.updateMcp(list);
        return list;
      })
      .catch((err) => {
        this.ctx.log('[codex] mcpServerStatus/list failed:', errMsg(err));
        this.mcpAt = Date.now();
        this.mcpCache ??= [];
        return this.mcpCache;
      })
      .finally(() => {
        if (this.mcpLoading === run) this.mcpLoading = undefined;
      });
    this.mcpLoading = run;
    return run;
  }

  /** A read in flight: callers that ask meanwhile (the start-up read, a view opening) share it. */
  private limitsRun?: Promise<RateLimit[]>;
  /** The first sign-in seen in this run started a limits read. */
  private limitsPrimed = false;

  limits(force: boolean | 'fresh' = false, afterTurn = false): Promise<RateLimit[]> {
    const cached = () => mapLimits([...this.snapshots.values()]);
    const busy = () => {
      if (this.disposed || this.ctx.closing?.() || authGate.readsPaused()) return true;
      const working = this.rpc?.hasTurn || [...this.attached.keys()].some(s => s.turnActive);
      if (force === true && working) limitsAfterTurn.add(this);
      return working;
    };
    if (busy()) return Promise.resolve(cached());
    const deferred = afterTurn && limitsAfterTurn.has(this);
    if (this.limitsRun) return force === 'fresh' || deferred ? this.limitsRun.then(() => this.limits(force, afterTurn)) : this.limitsRun;
    if (!deferred && force !== 'fresh' && Date.now() - this.limitsAt < 60_000) return Promise.resolve(cached());
    this.limitsAt = Date.now();
    const generation = this.signInGeneration;
    const run = (async () => {
      const rpc = await this.client('limits');
      if (busy()) return cached();
      if (deferred) limitsAfterTurn.delete(this);
      const r = await rpc.request<GetAccountRateLimitsResponse>('account/rateLimits/read', { excludeResetCreditDetails: true }, 20_000);
      if (generation !== this.signInGeneration) return cached();
      this.snapshots.clear();
      const byId = r.rateLimitsByLimitId ? Object.values(r.rateLimitsByLimitId).filter((x): x is RateLimitSnapshot => !!x) : [];
      for (const s of byId.length ? byId : r.rateLimits ? [r.rateLimits] : []) this.snapshots.set(s.limitId ?? 'codex', s);
      const snaps = [...this.snapshots.values()];
      const limits = mapLimits(snaps);
      const resets = resetsMeta(r.rateLimitResetCredits, limits);
      this.ctx.emit({ type: 'limits.updated', provider: 'codex', limits, meta: { ...limitsMeta(snaps), ...(resets ? { resets } : {}) } });
      return limits;
    })().finally(() => {
      if (this.limitsRun === run) this.limitsRun = undefined;
    });
    this.limitsRun = run;
    return run;
  }

  /**
   * Spends one granted reset (the backend picks the next available credit), then reads the
   * limits again. Only ever called from the user's confirmed click (`provider.useReset`).
   */
  async useReset(key: string): Promise<ResetOutcome> {
    const rpc = await this.client('reset-credit');
    const r = await rpc.request<ConsumeAccountRateLimitResetCreditResponse>('account/rateLimitResetCredit/consume', { idempotencyKey: key }, 30_000);
    await this.limitsRun?.catch(() => {}); // a read started before the reset would show the old state
    await this.limits('fresh').catch(() => {});
    return r.outcome;
  }

  private limitsTimer?: NodeJS.Timeout;
  private limitsAt = 0;

  /** One limits read after a turn ends, at most once a minute. */
  private refreshLimitsSoon() {
    const deferred = limitsAfterTurn.has(this);
    if (this.disposed || (!deferred && (this.limitsTimer || this.ctx.dormant?.(this.id)))) return;
    clearTimeout(this.limitsTimer);
    const wait = deferred ? 1500 : Math.max(1500, 60_000 - (Date.now() - this.limitsAt));
    this.limitsTimer = setTimeout(() => {
      this.limitsTimer = undefined;
      if (!this.disposed && this.rpc) void this.limits(false, true).catch(() => {});
    }, wait);
    this.limitsTimer.unref?.();
  }

  async history(cwd?: string, limit = 50): Promise<HistoryEntry[]> {
    await authGate.beforeRead();
    const rpc = await this.client('history');
    limit = Math.max(1, Math.min(limit, 100)); // the server caps pages at 100
    // useStateDbOnly: without it the server re-scans every JSONL rollout (~60s on a big history).
    const list = (extra: object) =>
      rpc.request<ThreadListResponse>('thread/list', { limit, sortKey: 'updated_at', archived: false, useStateDbOnly: true, ...extra }, 30_000);
    let threads: Thread[];
    if (cwd) {
      threads = (await list({ cwd: path.resolve(cwd) })).data ?? [];
      // The server filter is an exact string match; fall back to a normalized client-side match.
      if (!threads.length) threads = ((await list({ limit: 100 })).data ?? []).filter((t) => t.cwd && samePath(t.cwd, cwd));
    } else threads = (await list({})).data ?? [];
    return threads
      .filter((t) => !t.parentThreadId)
      .slice(0, limit)
      .map(mapHistory);
  }

  // ── sessions ──

  async open(rt: SessionRuntime, opts: { loadTranscript?: boolean }): Promise<ProviderSession> {
    const session = new CodexSession(this, rt);
    this.delegateOwner?.delegateProcesses.add(this);
    try {
      await session.attach(!!opts.loadTranscript);
    } catch (err) {
      this.attached.delete(session);
      if (this.sessions.get(session.threadId) === session) this.sessions.delete(session.threadId);
      if (this.delegateOwner) await this.dispose();
      throw err;
    }
    return session;
  }

  private disposal?: Promise<void>;
  private spawnedDelegate?: CodexRpc;
  private retiringDelegate?: Promise<void>;
  private forceOnly = false;

  dispose(hard = false): Promise<void> {
    return this.disposal ??= this.closeProcesses(hard).catch(err => {
      this.disposal = undefined;
      throw err;
    });
  }

  private stopDelegateRpc(rpc: CodexRpc, hard: boolean) {
    if (!rpc.alive) return Promise.resolve();
    const stop = async () => {
      if (this.forceOnly) {
        await withDeadline(rpc.forceDelegate(), 1200, 'Forcing the Codex delegate to exit');
        if (rpc.alive) throw Error('Codex delegate exit is still unconfirmed.');
        return;
      }
      try {
        await terminateDelegateProcess(() => rpc.alive, rpc.ended,
          retry => hard || retry ? rpc.close(0, 'timeout') : rpc.close(undefined, 'quit'), () => rpc.forceDelegate());
      } catch (err) { this.forceOnly = true; throw err; }
    };
    return this.retiringDelegate ??= stop().finally(() => { this.retiringDelegate = undefined; });
  }

  private async closeProcesses(hard: boolean) {
    this.disposed = true;
    clearTimeout(this.limitsTimer);
    clearTimeout(this.idleTimer);
    if (this.pendingLogin) this.finishLogin(new Error('Codex provider is shut down'));
    for (const s of this.sessions.values()) s.abortPrompts();
    const starting = this.starting;
    const rpc = this.rpc ?? this.spawnedDelegate ?? (starting && await withDeadline(starting.catch(() => null), 3000, 'Closing a starting Codex process')) ?? this.spawnedDelegate;
    await Promise.all([...this.delegateProcesses].map(child => child.dispose(true)));
    // Continue routing stdout until exit. A terminal answer can arrive during hard close.
    if (rpc && this.delegateOwner) await this.stopDelegateRpc(rpc, hard);
    else await rpc?.close(hard ? 0 : undefined, hard ? 'timeout' : 'quit');
    this.sessions.clear();
    this.attached.clear();
    this.rpc = null;
    this.spawnedDelegate = undefined;
    this.delegateOwner?.delegateProcesses.delete(this);
    await this.closingRpc;
  }
}

// ─────────────────────────────────── session ───────────────────────────────────

interface Queued {
  item: UserItem;
  input: UserInput[];
  /** Its sender's guard (`SendOptions.check`), asked again when it goes. */
  check?: () => void;
}

/** How long an idle thread waits for its turn's own turn/completed before the turn is ended without it. */
const THREAD_IDLE_GRACE_MS = 1_500;
/**
 * While the thread stays idle and its store still says the turn runs (a stale answer), or cannot say,
 * it is asked again after each of these waits; after the last the turn stays open, unsure, the queue
 * held, until its own end comes or the person stops it.
 */
const IDLE_RECHECK_MS = [2_000, 4_000, 8_000, 16_000];
/** How many of the thread's latest turns an idle probe reads to find the turn's own record. */
const IDLE_LOOKUP_TURNS = 5;
/** How long a start stopped before its turn's id was known watches for that turn (to interrupt it). */
const STRAY_MS = 60_000;


type AgentBackground = NonNullable<NonNullable<NonNullable<ToolItem['result']>['agent']>['background']>;

/** A Codex sub-agent's state (CollabAgentStatus) as background work: undefined when it says nothing known. */
export function receiverStatus(status: string | undefined): AgentBackground | undefined {
  switch (status) {
    case 'pendingInit':
    case 'running':
      return 'running';
    case 'completed':
      return 'done';
    case 'errored':
      return 'failed';
    case 'interrupted':
    case 'shutdown':
    case 'notFound':
      return 'stopped';
    default:
      return undefined;
  }
}

class CodexSession implements ProviderSession {
  threadId = '';
  /** The thread is loaded in the current app-server process. */
  private loaded = false;
  /** The Browser tab's and the device's tools of the thread in hand, as it was started with them in this run (or first resumed). */
  private threadTools?: { thread: string; browser: boolean; device: boolean };
  private closed = false;
  private turnId?: string;
  private turnUserId?: string;
  private turnStarting?: Promise<unknown>;
  private queue: Queued[] = [];
  /** The mode changed since a start last carried the policy: the next turn/start sends it. */
  private policyDirty = false;
  /**
   * Counts mode changes: a start's answer clears `policyDirty` only when no change came after it was
   * sent (a switch while a Full access start is out must still reach the next turn; review wave 7, #2).
   */
  private policyRev = 0;
  /**
   * Codex's own sub-agents (a spawn's receiver threads) by thread id, to the spawn step that shows
   * each: one still running when its spawn returned counts as background work until a later call, or
   * its own thread, says it ended (review wave 7, #7).
   */
  private receivers = new Map<string, string>();
  private interruptTimer?: NodeJS.Timeout;
  private commandTimer?: NodeJS.Timeout;
  /** The thread reported idle while a turn was open: the turn ends unless turn/completed comes first. */
  private idleTimer?: NodeJS.Timeout;
  /** The turn's generation: a new one for every turn begun here or by Codex, so late news of an earlier one is told apart. */
  private gen = 0;
  /** This turn showed itself (turn/started, or the thread went active) since it began. */
  private sawActive = false;
  /** The thread went idle (after this turn showed itself) while turn/start was still out: considered when it returns. */
  private idleSeen = false;
  /** The person asked to stop this turn. */
  private interrupting = false;
  /** News of the thread's state seen (a status change, a turn started): a probe of an idle answers only while nothing newer came. */
  private statusSeen = 0;
  /** The waits between rechecks of a stale idle (IDLE_RECHECK_MS; tests make them short). */
  private idleRecheckMs: readonly number[] = IDLE_RECHECK_MS;
  /** The thread last said idle while this turn is open (an idle end is armed or out). */
  private threadIdle = false;
  /** How this turn ended is not known (the store kept saying it runs, or could not say, while the thread stayed idle; a command's turn never showed itself): it stays open until its end or a stop. */
  private uncertain = false;
  private uncertainTold = false;
  /** The generation whose start request went out last (turn/start, review/start, thread/compact/start). */
  private dispatched = -1;
  private startInput?: { gen: number; input: UserInput[]; received: () => void };
  /**
   * A start stopped after it went out, before its turn's id was known (a command's answer names none):
   * when that turn shows itself (turn/started) it is interrupted, never taken for a turn here. When it
   * came. `strayMaybe`: a turn that showed itself (or ended) while a start of ours was out with no id
   * yet: the stopped start's, or that start's own, told apart by its answer (`tookStart`). Its end, if
   * it came meanwhile (`strayMaybeEnd`), waits for that answer: it settles nothing before.
   */
  private strayStart?: number;
  private strayMaybe?: string;
  private strayMaybeEnd?: { status: Turn['status']; error?: string; durationMs?: number | null };
  /** The turns that had ended here when `strayStart` was set: a stored turn not among them came after that start. */
  private strayBefore?: Set<string>;
  /**
   * A stopped start's turn, told apart and interrupted, whose end Codex has not confirmed (its
   * turn/completed, the thread idle, or its stored end): its news is nobody's here (`doneTurns`), and
   * the next start waits for that end (`awaitStray`), so two turns never run or show at once.
   */
  private strayStopping?: string;
  /** Wakes a start that waits for a stopped start's turn (`awaitStray`). */
  private strayWake?: () => void;
  /** The waits between asks of the thread's store while a start waits for a stopped start's turn (tests make them short). */
  private strayRecheckMs: readonly number[] = [500, 1_000, 2_000, 4_000];
  /** How long a command waits for its turn to show itself before it is left unsure (tests make it short). */
  private commandMs = 15_000;
  /** How long a stopped turn waits for its own end after turn/interrupt answered, before it is ended (tests make it short). */
  private interruptMs = 8_000;
  /** Bumped whenever the loaded thread is let go (the app-server died, its options changed, the session closed): a reload begun before commits nothing. */
  private loadEpoch = 0;
  /** The reload in flight: every start waits for this one, never two at once. */
  private reloading?: Promise<void>;
  /** Turns that ended (newest last, a few): a turn/completed for one of them is late news, never the running turn's end. */
  private doneTurns: string[] = [];
  private prompts = new Map<string, AbortController>();
  private reasoningSource = new Map<string, 'summary' | 'content'>();
  private compactSeen = false;
  /**
   * Errors that ended a turn, by the provider turn id they name ('' for one that names none): only
   * the running turn's own counts, also while its turn/start is out and its id not known yet.
   */
  private turnErrors = new Map<string, string>();
  /** Last thread-wide total seen in this session (undefined until the first usage update). */
  private lastTotal?: TokenUsageBreakdown;
  private turnTokens = { input: 0, output: 0 };
  /** Thread config the loaded thread was started or resumed with (JSON), and whether it is out of date. */
  private appliedConfig = 'null';
  private optionsDirty = false;
  /** What the thread was last started or resumed with (read by tests and smoke scripts). */
  sentParams?: Record<string, unknown>;

  constructor(
    private provider: CodexProvider,
    private rt: SessionRuntime,
  ) {}

  get turnActive() { return this.rt.turnActive; }

  private log(...a: unknown[]) {
    this.provider.ctx.log('[codex]', ...a);
  }

  // ── lifecycle ──

  async attach(loadTranscript: boolean) {
    const rt = this.rt;
    const { resp, resumed } = await this.resumeOrStart(rt.meta.providerSessionId);
    if (resumed && loadTranscript) rt.reset(transcript(await this.loadTurns(resp.thread.id)));
    // A resumed thread opened without a title: its name, else the first prompt (as Claude sessions do).
    if (resumed && rt.meta.titleSource === 'auto' && rt.meta.title === 'New session') {
      const first = rt.items.find((i): i is UserItem => i.type === 'user')?.text || resp.thread.preview || '';
      const title = (resp.thread.name?.trim() || first.trim()).split('\n')[0].slice(0, 56);
      if (title) rt.update({ title });
    }
    rt.update({
      providerSessionId: this.threadId,
      model: rt.meta.model || resp.model || resp.thread.model || '',
      // A thread opened again keeps the effort it ran at; a new one with none chosen is given the
      // default level (High) by the bridge, never Codex's own default (shared/effort.ts).
      effort: rt.meta.effort ?? (resumed ? toEffort(resp.reasoningEffort ?? resp.thread.reasoningEffort) : undefined),
      // A thread another Codex client left on Persistent, opened here with nothing chosen: it stays Persistent.
      ...(resumed && rt.meta.effort === undefined && rt.meta.persistent === undefined && (resp.reasoningEffort ?? resp.thread.reasoningEffort) === PERSISTENT_EFFORT ? { persistent: true } : {}),
    });
    const epoch = this.loadEpoch;
    const capsReady = this.provider.caps(rt.meta.cwd).then(caps => {
      if (this.closed || epoch !== this.loadEpoch) return;
      rt.setCaps(caps);
      if (!rt.meta.model) {
        const def = caps.models.find((m) => m.isDefault) ?? caps.models[0];
        if (def) rt.update({ model: def.id });
      }
    }).catch(err => this.log('caps failed', errMsg(err)));
    // The thread is ready. A reader sleeping after wake may fill in its picker later.
    if (!authGate.readsPaused()) await capsReady;
    this.showCuaState();
    if (rt.meta.options?.remoteControl) void this.provider.setRemote(this, true).catch(() => {});
  }

  /** Full stored history, oldest turn first. */
  private async loadTurns(threadId: string): Promise<Turn[]> {
    const rpc = await this.provider.client();
    try {
      const turns: Turn[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 100; page++) {
        const r: { data: Turn[]; nextCursor: string | null } = await rpc.request('thread/turns/list', { threadId, cursor, limit: 50, sortDirection: 'asc', itemsView: 'full' }, 30_000);
        turns.push(...(r.data ?? []));
        cursor = r.nextCursor;
        if (!cursor) break;
      }
      return turns;
    } catch (err) {
      this.log('thread/turns/list failed, falling back to thread/read', errMsg(err));
      const r = await rpc.request<{ thread: Thread }>('thread/read', { threadId, includeTurns: true }, 60_000);
      return r.thread.turns ?? [];
    }
  }

  /**
   * Re-resumes the thread after an app-server restart. One reload at a time, shared by every start
   * that needs it (a stopped message and the next one never make two threads), and committed only
   * while still wanted (`resumeOrStart` with the epoch it began in).
   */
  private async ensureLoaded() {
    if (this.closed) throw new Error('Session is closed');
    if (this.loaded && this.provider.sessions.get(this.threadId) === this) return;
    if (!this.reloading) {
      const run = (async () => {
        const { resp } = await this.resumeOrStart(this.threadId, this.loadEpoch);
        if (resp.thread.id !== this.rt.meta.providerSessionId) this.rt.update({ providerSessionId: resp.thread.id });
      })();
      this.reloading = run;
      void run
        .finally(() => {
          if (this.reloading === run) this.reloading = undefined;
        })
        .catch(() => {});
    }
    await this.reloading;
  }

  /**
   * Resumes `threadId` (or starts a thread when there is none). Codex only writes a rollout
   * once the first turn runs, so a thread that never had a turn cannot be resumed after an
   * app-server restart ("no rollout found"); nothing is lost then, so start a fresh one.
   * `epoch`: a reload's (`ensureLoaded`): when the thread was let go again since it began, or the
   * session closed, nothing is committed (thread id, registration, the session's record) and a thread
   * it opened is unsubscribed.
   */
  private async resumeOrStart(threadId: string | undefined, epoch?: number): Promise<{ resp: ThreadStartResponse; resumed: boolean }> {
    const rt = this.rt;
    const rpc = await this.provider.client(rt.meta.options?.readOnly ? 'check' : rt.id.startsWith('sub-') ? 'sub-agent' : 'chat');
    if (this.closed) throw new Error('Session is closed');
    this.provider.attached.set(this, rpc);
    // A reload mid-turn keeps the mode the work runs under (a phone's switch is held: `workMode`).
    const p = preset(rt.workMode);
    const rev = this.policyRev;
    const config = this.threadConfig();
    // The tools a thread has are the ones it was started with (dynamic tools exist only on thread/start), so its
    // instructions name the Browser tab and the device as it has them: a switch toggled since never tells the agent
    // of tools it lacks, and the instructions stay the same bytes from one resume to the next (the prompt cache).
    const now = { browser: browserTabEnabled(rt.meta), device: deviceEnabled(rt.meta) };
    let tools = threadId && this.threadTools?.thread === threadId ? this.threadTools : now;
    const withTools = (t: { browser: boolean; device: boolean }) => ({ ...rt.meta, options: { ...rt.meta.options, browserTab: t.browser, device: t.device } });
    const developerInstructions = await this.provider.developerInstructions(rt.meta.cwd, withTools(tools));
    let params: Record<string, unknown> = {
      cwd: rt.meta.cwd,
      approvalPolicy: p.approval,
      sandbox: p.sandbox,
      model: rt.meta.model || null,
      ...(config ? { config } : {}),
      ...(developerInstructions ? { developerInstructions } : {}),
    };
    this.sentParams = params;
    this.appliedConfig = JSON.stringify(config ?? null);
    this.optionsDirty = false;
    let resp: ThreadStartResponse | undefined;
    let resumed = false;
    if (threadId) {
      try {
        this.provider.threadWriters.set(threadId, rpc);
        resp = await rpc.request<ThreadStartResponse>('thread/resume', { ...params, threadId, excludeTurns: true }, THREAD_TIMEOUT);
        resumed = true;
      } catch (err) {
        if (!/no rollout found/i.test(errMsg(err))) throw err;
        this.log('thread', threadId, 'has no rollout yet; starting a new thread');
      }
    }
    // Dynamic tools exist only on thread/start (a resumed thread keeps what it was started with).
    if (!resp) {
      if (tools.browser !== now.browser || tools.device !== now.device) {
        tools = now;
        const fresh = await this.provider.developerInstructions(rt.meta.cwd, withTools(now));
        const { developerInstructions: _old, ...rest } = params;
        params = { ...rest, ...(fresh ? { developerInstructions: fresh } : {}) };
        this.sentParams = params;
      }
      const dynamicTools = this.provider.dynamicTools(rt.meta);
      resp = await rpc.request<ThreadStartResponse>('thread/start', dynamicTools ? { ...params, dynamicTools } : params, THREAD_TIMEOUT);
    }
    this.provider.threadWriters.set(resp.thread.id, rpc);
    // Still wanted? Only then is anything of it committed.
    if (epoch !== undefined && (this.closed || epoch !== this.loadEpoch)) {
      // A thread it opened that this session does not go on with: let go (one a newer reload resumes again stays).
      if (this.closed || resp.thread.id !== this.threadId) void rpc.request('thread/unsubscribe', { threadId: resp.thread.id }, 10_000).catch(() => {});
      throw new Error(this.closed ? 'Session is closed' : 'The thread was reloaded again.');
    }
    if (this.threadId && this.threadId !== resp.thread.id && this.provider.sessions.get(this.threadId) === this) this.provider.sessions.delete(this.threadId);
    this.threadId = resp.thread.id;
    this.threadTools = { thread: resp.thread.id, ...tools };
    this.loaded = true;
    this.showCuaState();
    if (rev === this.policyRev) this.policyDirty = false;
    this.provider.sessions.set(this.threadId, this);
    return { resp, resumed };
  }

  onServerDied(msg: string, detail?: string) {
    const rt = this.rt;
    // Codex labels every spawn "Spawn agent". Give the loss report its assignment as well as its call id.
    for (const id of new Set(this.receivers.values())) {
      const step = rt.get<ToolItem>(id);
      if (step?.result?.agent?.background === 'running' && step.detail.prompt && !step.detail.description) {
        rt.patch<ToolItem>(id, { detail: { ...step.detail, description: firstLine(step.detail.prompt) } });
      }
    }
    const previous = rt.meta.lostReports?.length ?? 0;
    const commands = rt.tasksLost('process', 'death');
    const agents = rt.meta.lostReports?.slice(previous).map(r => r.name) ?? [];
    rt.endDelegateGeneration();
    this.loaded = false;
    this.dropReceivers(true);
    this.loadEpoch++;
    this.turnStarting = undefined;
    this.abortPrompts();
    clearTimeout(this.commandTimer);
    clearTimeout(this.interruptTimer);
    if (this.turnId) this.endedTurn(this.turnId);
    this.resetTurnState();
    // A stopped start's turn ran in that app-server and ended with it.
    this.strayStart = this.strayStopping = undefined;
    this.strayWake?.();
    const dropped = this.queue.length;
    for (const { item } of this.queue.splice(0)) this.finishInput(item, false);
    rt.cutTurn('died', { detail: [msg, detail].filter(Boolean).join('\n') });
    const names = [...commands, ...agents];
    if (names.length) {
      const line = agents.length ? `${names.length === 1 ? '1 background task was' : `${names.length} background tasks were`} lost with the agent's process` : lostLine(commands.length, 'process');
      rt.lossNotice = rt.notice('info', line, names.join('\n')).id;
    }
    if (dropped) this.rt.notice('error', 'Queued messages were not sent', 'The Codex app-server stopped. Send them again.');
  }

  abortPrompts() {
    for (const ac of this.prompts.values()) ac.abort();
    this.prompts.clear();
  }

  async terminateDelegate() {
    if (this.provider.delegateOwner) await this.provider.dispose(true);
    this.dropReceivers(true);
    await this.close();
  }

  async close(reason?: Parameters<ProviderSession['close']>[0]) {
    if (this.closed) return;
    if (reason === 'close' || this.rt.stopRequested) this.rt.stopDelegates(true);
    if (this.rt.turnActive) await this.interrupt().catch(() => {});
    this.closed = true;
    this.rt.endDelegateGeneration();
    this.strayWake?.();
    this.loadEpoch++;
    void this.provider.setRemote(this, false).catch(() => {});
    this.abortPrompts();
    clearTimeout(this.interruptTimer);
    clearTimeout(this.commandTimer);
    clearTimeout(this.idleTimer);
    for (const { item } of this.queue.splice(0)) this.finishInput(item, false);
    if (this.rt.meta.commands || this.rt.meta.serving) {
      const lost = this.rt.tasksLost('process');
      if (lost.length) this.rt.notice('info', 'The chat closed with background work still running', lost.join('\n'));
    }
    const rpc = this.provider.attached.get(this);
    if (this.loaded && rpc && rpc.alive !== false) {
      if (this.rt.id.startsWith('sub-')) {
        const released = await Promise.all([...new Set([...this.receivers.keys(), this.threadId])].map(async threadId => {
          for (let attempt = 0; attempt < 3; attempt++) {
            try { await rpc.request('thread/unsubscribe', { threadId }, 1500); return true; }
            catch (err) { this.log('delegate unsubscribe failed', threadId, errMsg(err)); }
          }
          return false;
        }));
        if (this.provider.delegateOwner && released.includes(false)) await this.provider.dispose(true);
      } else await this.provider.unsubscribe(rpc, this.threadId, !!this.reloading).catch(() => {});
    }
    this.dropReceivers();
    this.provider.attached.delete(this);
    if (this.provider.sessions.get(this.threadId) === this) this.provider.sessions.delete(this.threadId);
    if (this.provider.delegateOwner) await this.provider.dispose();
    else this.provider.sessionClosed();
    this.loaded = false;
  }

  // ── settings ──

  async setModel(_model: string) {
    // Applied as a turn/start override (which persists for later turns).
  }
  async setEffort(_effort: Effort) {}
  async setSpeed(_speed: string) {
    // Applied as a turn/start override, like the model.
  }
  async setMode(_mode: string) {
    this.policyRev++;
    this.policyDirty = true;
  }

  /** The effort the next turn carries: `persistent` while Persistent is on (shared/effort.ts), else the chosen level. */
  private effortFor(): string | undefined {
    const m = this.rt.caps?.models.find((x) => x.id === this.rt.meta.model);
    return effortSent(this.rt.meta.persistent, this.rt.meta.effort, m);
  }

  /**
   * Fork at the end of the turn that holds `itemId`: the app-server copies the thread through
   * that turn into a new thread (this one is left as it is). Null when the turn is not known.
   */
  async fork(itemId: string): Promise<string | null> {
    const threadId = this.threadId ?? this.rt.meta.providerSessionId;
    const cut = cutAt(this.rt.items, itemId);
    const lastTurnId = cut && codexForkTurn(cut.kept);
    if (!threadId || !lastTurnId) return null;
    const rpc = await this.provider.client();
    const r = await rpc.request<{ thread?: { id?: string } }>('thread/fork', { threadId, lastTurnId, excludeTurns: true }, THREAD_TIMEOUT);
    return r.thread?.id ?? null;
  }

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
    return this.provider.refreshMcp(this.loaded ? this.threadId : undefined);
  }

  updateMcp(list: McpServerInfo[]) {
    if (this.rt.caps && !this.closed) this.rt.setCaps(amended(this.rt.caps, { ...this.rt.caps, mcpServers: list, features: { ...this.rt.caps.features, ...this.provider.optionalFeatures(list) } }));
    this.showCuaState();
  }

  // ── capabilities: the Codex app's computer-use plugin, remote control ──

  /** Per-thread config: the plugin is on unless the user switched both browser and computer use off. */
  private threadConfig(): Record<string, unknown> | undefined {
    const o = this.rt.meta.options;
    if (!o || o.browser !== false || o.computerUse !== false) return undefined;
    const plugin = this.provider.computerUsePlugin() ?? CUA_PLUGIN;
    return { plugins: { [plugin]: { enabled: false } } };
  }

  private showCuaState() {
    const o = this.rt.meta.options ?? {};
    const has = !!this.provider.computerUsePlugin();
    const on = has && (o.browser !== false || o.computerUse !== false);
    const state = on ? { status: 'Runs through the Codex app, which must be open', tone: 'ok' as const } : undefined;
    // Codex fixes a thread's tools when it starts (dynamic tools exist only on thread/start; a resume
    // keeps what it began with): a Browser tab or device switch turned on since then gives this
    // conversation nothing, and the switch says so. Switched off, the tools refuse (browser-tool.ts).
    const t = this.threadId && this.threadTools?.thread === this.threadId ? this.threadTools : undefined;
    const later = { status: NEW_THREAD_TOOLS, tone: 'waiting' as const };
    const next = {
      ...(state ? { browser: state, computerUse: state } : {}),
      ...(t && !t.browser && browserTabEnabled(this.rt.meta) ? { browserTab: later } : {}),
      ...(t && !t.device && deviceEnabled(this.rt.meta) ? { device: later } : {}),
    };
    const value = Object.keys(next).length ? next : undefined;
    if (JSON.stringify(this.rt.meta.capState) !== JSON.stringify(value)) this.rt.update({ capState: value });
  }

  setRemoteState(state: SessionMeta['remote']) {
    if (JSON.stringify(this.rt.meta.remote) !== JSON.stringify(state)) this.rt.update({ remote: state });
  }

  async setOptions(options: SessionOptions) {
    const before = this.appliedConfig;
    if (JSON.stringify(this.threadConfig() ?? null) !== before) {
      // Thread config applies when the thread is (re)loaded; never mid-turn.
      this.optionsDirty = true;
      if (!this.rt.turnActive && !this.rt.delegates.size) await this.reloadForOptions();
    }
    this.showCuaState();
    await this.provider.setRemote(this, !!options.remoteControl);
  }

  /** Unloads the thread so the next resume carries the new config. */
  private async reloadForOptions() {
    if (!this.optionsDirty || !this.loaded || this.rt.delegates.size) return;
    this.optionsDirty = false;
    const rpc = await this.provider.client().catch(() => null);
    if (rpc) await this.provider.unsubscribe(rpc, this.threadId, !!this.reloading).catch(() => {});
    this.loaded = false;
    this.loadEpoch++;
  }

  // ── sending ──

  private receipts = new WeakMap<UserItem, SendOptions>();

  private finishInput(item: UserItem, taken: boolean, unissued?: true) {
    const receipt = this.receipts.get(item);
    this.receipts.delete(item);
    if (taken) receipt?.taken?.();
    else receipt?.release?.(unissued);
  }

  async send(item: UserItem, opts?: SendOptions) {
    if (opts?.taken) this.receipts.set(item, opts);
    if (!existsSync(this.rt.meta.cwd)) throw new Error(`The folder ${this.rt.meta.cwd} does not exist.`);
    // The sender's guard, asked right before the message goes (review wave 6, #3): after the thread loads, and when a waiting one goes later.
    const check = opts?.check;
    check?.();
    const cmd = item.text.trim().match(/^\/(compact|review)(?:\s+([\s\S]*))?$/);
    if (cmd) return this.runCommand(item, cmd[1] as 'compact' | 'review', cmd[2]?.trim(), check);
    const card = this.rt.get<UserItem>(item.id);
    const source = card && opts?.personalOffset !== undefined ? { words: card.text, start: opts.personalOffset } : undefined;
    const input = buildInput(item.until?.check ? item.text + UNTIL_INPUT_END : item.text, item.attachments, this.rt.caps?.skills ?? [], source);
    if (this.rt.turnActive) return this.steerOrQueue(item, input, check, opts?.delegateReport);
    try {
      await this.startTurn([item], input, check);
    } catch (err) {
      // A hidden wake has no personal send to settle its turn if resume or dispatch fails.
      if (this.rt.turnActive && this.turnUserId === item.id && !this.rt.get(item.id)) {
        this.finishInput(item, false);
        this.rt.endTurn(undefined, { hold: true });
      }
      throw err;
    }
  }

  private async startTurn(items: UserItem[], input: UserInput[], check?: () => void) {
    const rt = this.rt;
    // While the app-server starts or the thread is read again the live line says so, as Claude Code's
    // does while its process boots; it thinks once the thread is there.
    const cold = !(this.loaded && this.provider.sessions.get(this.threadId) === this && this.provider.attached.get(this)?.alive !== false);
    rt.beginTurn(cold ? 'Starting' : 'Thinking');
    // Queued messages move down to where the agent picks them up (steered ones stay where they were sent).
    const cards = items.map(it => rt.get<UserItem>(it.id));
    const received = () => {
      for (const card of cards) if (card?.state === 'queued' && rt.get(card.id) === card) rt.taken(card.id);
    };
    this.resetTurnState(items.at(-1)?.id);
    // This turn's generation, before the first await: a Stop (or anything that ends or replaces the
    // turn) while the thread reloads changes it, and then nothing is sent.
    const gen = this.gen;
    if (this.optionsDirty) await this.reloadForOptions();
    if (!(await this.loadedFor(gen))) {
      for (const item of items) this.finishInput(item, false, true);
      rt.returnUnwritten(items.map(it => it.id), 'The turn ended before Codex loaded this input.');
      return;
    }
    if (rt.turnActive && rt.meta.activity === 'Starting') rt.update({ activity: 'Thinking' });
    const params: TurnStartParams = { threadId: this.threadId, input };
    if (rt.meta.model) params.model = rt.meta.model;
    const effort = this.effortFor();
    if (effort) params.effort = effort;
    // The speed as a service tier (it persists for later turns); null asks for standard. Unchosen leaves Codex's own.
    const tier = serviceTierFor(rt.caps?.models.find((x) => x.id === rt.meta.model), rt.meta.speed);
    if (tier !== undefined) params.serviceTier = tier;
    const rev = this.policyRev;
    if (this.policyDirty) {
      const p = preset(rt.workMode);
      params.approvalPolicy = p.approval;
      params.sandboxPolicy = sandboxPolicy(p.sandbox);
    }
    for (const card of cards) if (card) rt.pendingNativeInputs.add(card);
    this.startInput = { gen, input, received };
    let sent: boolean;
    let attempted = false;
    try {
      sent = await this.dispatchStart(gen, 'turn/start', params, () => {
        check?.();
        for (const item of items) this.receipts.get(item)?.issueReport?.();
        attempted = true;
      }, () => { attempted = false; });
    } catch (err) {
      for (const item of items) this.finishInput(item, false, !attempted || err instanceof UnissuedRpcError ? true : undefined);
      throw err;
    } finally {
      if (this.startInput?.gen === gen) this.startInput = undefined;
      for (const card of cards) if (card) rt.pendingNativeInputs.delete(card);
    }
    if (sent) received();
    else rt.returnUnwritten(items.map(it => it.id), 'Codex did not confirm the turn started.');
    for (const item of items) this.finishInput(item, sent, attempted ? undefined : true);
    if (sent && rev === this.policyRev) this.policyDirty = false;
  }

  /**
   * Sends the request that starts this generation's turn (`turn/start`, `review/start`,
   * `thread/compact/start`) as `turnStarting`: a Stop meanwhile waits for its answer, then interrupts
   * the turn it names (or, when it names none, the one it shows next: `strayStart`). The id it names
   * is this generation's only, never a newer turn's. False when it did not go (stopped or replaced first).
   */
  private async dispatchStart(gen: number, method: 'turn/start' | 'review/start' | 'thread/compact/start', params: object, check?: () => void, unissued?: () => void): Promise<boolean> {
    const started = (this.turnStarting = (async () => {
      const rpc = await this.provider.client();
      // A start stopped before its turn was told apart, or whose turn is stopping, goes first
      // (`awaitStray`): two starts whose answers name no turn are never told apart by the order their
      // turns show themselves in, and a start never goes while that turn may still run.
      if ((this.strayStart !== undefined || this.strayStopping) && this.dispatchable(gen)) await this.awaitStray(gen, method !== 'turn/start');
      // Checked again right before dispatch (client() may have waited for a new app-server), and the sender's guard with it.
      if (!this.dispatchable(gen)) return false;
      check?.();
      this.dispatched = gen;
      const r = await rpc.request<{ turn?: Turn }>(method, params, 60_000);
      this.tookStart(gen, r?.turn?.id);
      return true;
    })());
    try {
      return await started;
    } catch (err) {
      // Its turn is over here already (ended by Codex's word, stopped, or replaced): the failure is that
      // turn's, which has ended, never the turn running now (the bridge would end whatever runs).
      if (err instanceof UnissuedRpcError) unissued?.();
      if (this.ownsTurn(gen)) throw err;
      this.log(`${method} failed after its turn was over; it ends nothing`, errMsg(err));
      return false;
    } finally {
      if (this.turnStarting === started) this.turnStarting = undefined;
      // The thread went idle while the start was out, after this turn showed itself: its end is looked at now.
      if (this.idleSeen && this.gen === gen && this.rt.turnActive && !this.turnStarting) this.armIdleEnd();
    }
  }

  /** A start's answer for generation `gen`: the turn id it names (if any) is that generation's own. */
  private tookStart(gen: number, id: string | undefined) {
    const maybe = this.strayMaybe;
    const maybeEnd = this.strayMaybeEnd;
    // The answer names this start's own turn; one that showed itself meanwhile (while a stopped start's
    // turn was not told apart) is either it, or the stopped start's (interrupted then). A start whose
    // answer may name none (a command) never goes while a stopped start's turn is not told apart
    // (`awaitStray`), so an answer naming none never has to tell the two apart by their order.
    if (maybe !== id) this.dropMaybe();
    this.strayMaybe = this.strayMaybeEnd = undefined;
    if (this.gen !== gen) {
      // Its generation ended here while the start was out: the turn is over to us, and its late news (an end, an error) belongs to nobody running.
      if (id) this.endedTurn(id);
      return;
    }
    // The turn may have ended already (its turn/completed came first): its id is no running turn's.
    if (!id || this.doneTurns.includes(id)) return;
    this.turnId = id;
    if (id === maybe) {
      this.sawActive = true;
      this.idleSeen = false;
      this.statusSeen++;
      // Its own end came before its answer: that is how it ended.
      if (maybeEnd) this.completeTurn({ ...maybeEnd, id });
    }
  }

  /**
   * Whether a start stopped before its turn's id was known still watches for that turn (`strayStart`,
   * for STRAY_MS). Not settled after that, it still goes first when the next start is about to go
   * (`settleStray`).
   */
  private strayPending(): boolean {
    return this.strayStart !== undefined && Date.now() - this.strayStart <= STRAY_MS;
  }

  /** A start of ours is about to go and has not gone yet (it may wait for a stopped start's turn to be told apart). */
  private startWaits(): boolean {
    return !!this.turnStarting && this.dispatched !== this.gen;
  }

  /** The turn of generation `gen` is still the one running here. */
  private ownsTurn(gen: number): boolean {
    return this.gen === gen && this.rt.turnActive;
  }

  /**
   * Loads the thread for generation `gen`'s start; whether that start may still go (`dispatchable`).
   * A failure once its turn is over here (ended, stopped, replaced) ends nothing, as in `dispatchStart`.
   */
  private async loadedFor(gen: number): Promise<boolean> {
    try {
      await this.ensureLoaded();
    } catch (err) {
      if (this.ownsTurn(gen)) throw err;
      this.log('the thread failed to load after its turn was over; it ends nothing', errMsg(err));
      return false;
    }
    return this.dispatchable(gen);
  }

  /**
   * A start is about to go while one stopped before its turn was told apart (`strayStart`) is not
   * settled: the thread's store says which turn that was, so the two are never told apart by the order
   * their turns show themselves in (neither answer may name one). Nothing of ours went out since, so
   * the newest turn it lists, unless it ended here, is that start's: stopped if it runs, remembered as
   * ended either way. Listing as newest a turn that ended here after that start (a turn of ours that
   * began after it: turns run one at a time), it made none. Listing none, or only turns from before it,
   * says nothing (it may not be stored yet), nor does a store that cannot say: false then.
   */
  private async settleStray(): Promise<boolean> {
    const turns = await this.storedTurns();
    // Told apart meanwhile (its turn showed itself, or ended).
    if (this.strayStart === undefined) return true;
    if (!turns) return false;
    const newest = turns.find((t) => typeof t?.id === 'string' && !!t.id);
    if (newest && !this.doneTurns.includes(newest.id)) {
      if (newest.status === 'inProgress') this.stopStray(newest.id);
      else {
        this.endedTurn(newest.id);
        this.strayStart = undefined;
      }
      return true;
    }
    if (!newest || this.strayBefore?.has(newest.id)) return false;
    this.strayStart = undefined;
    return true;
  }

  /**
   * A start (generation `gen`) is about to go while a stopped start's turn is unsettled: not told apart
   * (`strayStart`), or told apart and not over (`strayStopping`). It waits, the store asked again a few
   * times (`strayRecheckMs`), until that turn shows itself (then it is stopped), ends, or the store says
   * how it stands. Codex runs one turn at a time, so nothing of ours goes while that turn may run. A
   * start whose answer names its own turn (`idless` false) need not wait for a turn not told apart: its
   * answer tells the two apart (`tookStart`). One whose answer may name none (a command) does; when the
   * store, asked every time, lists nothing after the stopped start and no turn of it showed itself, that
   * start made none, and it goes. A stop (or anything that ends this generation) ends the wait at once.
   */
  private async awaitStray(gen: number, idless: boolean) {
    const rt = this.rt;
    const before = rt.meta.activity;
    const waitLine = 'Waiting for the stopped turn to end';
    let attempt = 0;
    let shown = false;
    let told = false;
    try {
      while (this.dispatchable(gen)) {
        let wait: number | undefined;
        if (this.strayStopping) {
          const id = this.strayStopping;
          const stored = (await this.storedTurns())?.find((t) => t?.id === id);
          if (!this.dispatchable(gen)) return;
          if (this.strayStopping !== id) continue;
          if (stored?.status && stored.status !== 'inProgress') {
            this.strayStopping = undefined;
            continue;
          }
          // Still running by the store, or not known: asked again a few times, then only its end (or the thread idle) ends the wait.
          wait = this.strayRecheckMs[attempt++];
          if (wait === undefined && !told) {
            told = true;
            rt.notice('info', 'Codex has not ended the stopped turn', 'This message goes once it ends. Stop to cancel it.');
          }
        } else if (this.strayStart !== undefined) {
          if ((await this.settleStray()) || !this.dispatchable(gen)) continue;
          if (!idless) return;
          wait = this.strayRecheckMs[attempt++];
          if (wait === undefined) {
            this.log('a stopped start never showed a turn and the store lists none after it; the next start goes');
            this.strayStart = undefined;
            return;
          }
        } else return;
        if (!shown) {
          shown = true;
          rt.update({ activity: waitLine });
        }
        await this.strayPause(wait);
      }
    } finally {
      if (shown && rt.turnActive && this.gen === gen && rt.meta.activity === waitLine) rt.update({ activity: before });
    }
  }

  /** Waits `ms` (none: until woken) or until `strayWake` is called. */
  private strayPause(ms: number | undefined) {
    return new Promise<void>((resolve) => {
      let timer: NodeJS.Timeout | undefined;
      const done = () => {
        clearTimeout(timer);
        if (this.strayWake === done) this.strayWake = undefined;
        resolve();
      };
      if (ms !== undefined) timer = setTimeout(done, ms);
      this.strayWake = done;
    });
  }

  /** The thread's latest few turns as its store has them (newest first); undefined when it cannot say. */
  private async storedTurns(threadId = this.threadId): Promise<Turn[] | undefined> {
    // Asked of the app-server that runs the thread (never one started for this).
    if (!this.loaded || this.provider.sessions.get(this.threadId) !== this) return undefined;
    try {
      const rpc = await this.provider.client();
      const r = await rpc.request<{ data?: Turn[] }>('thread/turns/list', { threadId, limit: IDLE_LOOKUP_TURNS, sortDirection: 'desc', itemsView: 'notLoaded' }, 10_000);
      return Array.isArray(r?.data) ? r.data : undefined;
    } catch (err) {
      this.log('thread/turns/list failed', errMsg(err));
      return undefined;
    }
  }

  /** The turn held as `strayMaybe` is the stopped start's: interrupted (or, already ended, remembered as ended), never taken for one here. */
  private dropMaybe() {
    const maybe = this.strayMaybe;
    const ended = this.strayMaybeEnd;
    this.strayMaybe = this.strayMaybeEnd = undefined;
    if (!maybe) return;
    if (!ended) return this.stopStray(maybe);
    this.strayStart = undefined;
    this.endedTurn(maybe);
  }

  /** Whether turn `id`, showing itself now, is the one a stopped start began (`strayStart`): then it is interrupted, never taken for a turn here. */
  private strayOf(id: string): boolean {
    if (this.strayStart === undefined) return false;
    if (this.rt.turnActive && this.turnId === id) return false;
    // A start of ours waits to go until that turn is told apart: nothing of ours runs, so this is it.
    if (this.startWaits()) {
      this.stopStray(id);
      return true;
    }
    if (!this.strayPending()) return false;
    // A start of ours is out: its answer tells which turn is its own (`tookStart`).
    if (this.turnStarting && !this.turnId) {
      // A second one while the first is held: the first showed itself first, so it is the stopped
      // start's (turns run one at a time), and this one is the running start's own.
      if (this.strayMaybe && this.strayMaybe !== id) {
        this.dropMaybe();
        return false;
      }
      this.strayMaybe = id;
      return true;
    }
    this.stopStray(id);
    return true;
  }

  /**
   * Interrupts on the server the turn a stopped start began. Its news is nobody's here from now on
   * (`doneTurns`), but it is not over until Codex says so (`strayStopping`): the next start waits for that.
   */
  private stopStray(id: string) {
    this.strayStart = undefined;
    this.endedTurn(id);
    this.strayStopping = id;
    this.strayWake?.();
    this.interruptStray(id);
  }

  private interruptStray(id: string) {
    const threadId = this.threadId;
    void this.provider
      .client()
      .then((rpc) => rpc.request('turn/interrupt', { threadId, turnId: id }, 15_000))
      .catch((err) => this.log('turn/interrupt of a stopped start failed', errMsg(err)));
  }

  /** The stopped start's turn being stopped is over by Codex's word: a start waiting for it goes. */
  private strayOver() {
    this.strayStopping = undefined;
    this.strayWake?.();
  }

  /**
   * Whether the turn of generation `gen` (captured when it began, before any await) may still go to
   * Codex: the session open, the turn still the running one, and no stop asked for it. A stop that
   * came while the thread reloaded has ended the turn here already; one that came while the start
   * was about to go is ended by interrupt() once the start returns without a turn id.
   */
  private dispatchable(gen: number): boolean {
    return !this.closed && this.rt.turnActive && this.gen === gen && !this.interrupting && !this.rt.stopRequested;
  }

  private resetTurnState(userItemId?: string) {
    this.gen++;
    this.sawActive = false;
    this.idleSeen = false;
    this.interrupting = false;
    this.threadIdle = false;
    this.uncertain = false;
    this.uncertainTold = false;
    this.strayMaybe = this.strayMaybeEnd = undefined;
    clearTimeout(this.idleTimer);
    this.turnId = undefined;
    this.turnUserId = userItemId;
    this.turnErrors.clear();
    this.compactSeen = false;
    this.turnTokens = { input: 0, output: 0 };
    this.reasoningSource.clear();
  }

  private async steerOrQueue(item: UserItem, input: UserInput[], check?: () => void, report = false) {
    if (this.turnStarting) await this.turnStarting.catch(() => {});
    check?.();
    // A turn the user is stopping drops input steered into it: the message waits instead (the bridge
    // hands it back to the queue when the turn ends).
    const turn = this.turnId;
    let wrote = false;
    let attempted = false;
    // Another chat's agent's message is never steered (core/self-control.ts): it waits here for the turn's end.
    const fromAgent = !!agentOrigin(this.rt.get<UserItem>(item.id)?.text ?? item.text);
    if (turn && this.rt.turnActive && this.loaded && !this.rt.stopRequested && !fromAgent) {
      const card = this.rt.get<UserItem>(item.id);
      try {
        const rpc = await this.provider.client();
        check?.();
        // The person waits for a reply: the agent is told to answer first (after their words; the
        // conversation shows only what they wrote, and a transcript read back drops the note).
        if (this.turnId !== turn || !this.rt.turnActive || this.rt.stopRequested) throw new Error('The turn changed before the steer.');
        if (card && this.rt.get(item.id) !== card) return this.finishInput(item, false);
        if (card) this.rt.pendingNativeInputs.add(card);
        this.receipts.get(item)?.issueReport?.();
        attempted = true;
        await rpc.request('turn/steer', { threadId: this.threadId, input: report || item.until || agentOrigin(card?.text ?? item.text) || agentOrigin(item.text) ? input : [...input, { type: 'text', text: STEER_FIRST_BLOCK, text_elements: [] } as UserInput], expectedTurnId: turn }, 30_000, () => { wrote = true; });
        if (!report && this.turnId === turn && this.rt.turnActive) {
          this.rt.releaseDelegates();
          // Concurrent steers can be acknowledged out of order. Keep the latest accepted card.
          const latest = this.rt.items.findLast(i => i.id === item.id || i.id === this.turnUserId);
          this.turnUserId = latest?.id ?? item.id;
        }
        this.finishInput(item, true);
        if (card && this.rt.get(item.id) === card) this.rt.patch<UserItem>(item.id, { state: 'sent', awaitingNativeReceipt: undefined });
        return;
      } catch (err) {
        if (report) {
          this.finishInput(item, false, !attempted || err instanceof UnissuedRpcError ? true : undefined);
          return;
        }
        if (card && wrote && !(err instanceof RpcError && typeof err.code === 'number')) {
          this.finishInput(item, false);
          this.rt.returnUnwritten([item.id], 'Codex wrote the steer but its receipt is unknown. Check the conversation before sending again.');
          return;
        }
        // Its sender may no longer act: that is the answer (the guard's own error), never a wait in the queue.
        if (check && !passes(check)) check();
        this.log('turn/steer failed; queueing', errMsg(err));
      } finally {
        if (card) this.rt.pendingNativeInputs.delete(card);
      }
    }
    // The bridge took it back in the meantime (the turn ended first): it goes out from the queue.
    if (this.takenBack(item)) return this.finishInput(item, false);
    if (report) { this.finishInput(item, false, true); return; }
    if (!this.rt.turnActive && this.rt.stopRequested) {
      this.finishInput(item, false);
      return this.rt.returnUnwritten([item.id], 'Stopped before Codex could take the steer.');
    }
    if (!this.rt.turnActive) return this.startTurn([item], input, check);
    this.queue.push({ item, input, ...(check ? { check } : {}) });
  }

  /** A message that waited in the timeline and is gone from it: the bridge put it back in its queue (or it was deleted). */
  private takenBack(item: UserItem) {
    return item.state === 'queued' && !this.rt.get(item.id);
  }

  private drainQueue() {
    if (!this.queue.length || this.rt.turnActive || this.closed) return;
    // Messages the bridge took back (the turn was stopped or failed before they were taken) go out from its queue, not twice.
    // One whose sender may no longer act (a phone removed while it waited) never goes, and leaves the chat.
    const q = this.queue.splice(0).filter((x) => {
      if (this.takenBack(x.item)) {
        this.finishInput(x.item, false);
        return false;
      }
      if (!x.check || passes(x.check)) return true;
      this.finishInput(x.item, false);
      if (x.item.phoneSender) {
        this.rt.returnUntaken({ ids: new Set([x.item.id]) });
        this.rt.queueReason(x.item.id, 'This phone is no longer paired. Send again from the desktop.');
      } else this.rt.remove(x.item.id);
      this.rt.notice('info', 'A message from a removed phone was not sent');
      return false;
    });
    if (!q.length) return;
    void this.startTurn(
      q.map((x) => x.item),
      q.flatMap((x) => x.input),
      () => { for (const entry of q) entry.check?.(); },
    ).catch((err) => {
      for (const { item } of q) this.finishInput(item, false);
      this.rt.returnUnwritten(q.map(entry => entry.item.id), errMsg(err));
      this.rt.notice('error', 'Could not send the queued message', errMsg(err));
      if (this.rt.turnActive) this.completeTurn({ status: 'failed', error: errMsg(err) });
    });
  }

  private async runCommand(item: UserItem, name: 'compact' | 'review', args?: string, check?: () => void) {
    const rt = this.rt;
    if (rt.turnActive) {
      rt.returnUnwritten([item.id], `/${name} can only run while Codex is idle.`);
      rt.notice('info', `/${name} can only run while Codex is idle`);
      return;
    }
    rt.beginTurn(name === 'compact' ? 'Compacting context' : 'Reviewing');
    this.resetTurnState(item.id);
    // As for a message: the command's generation before the first await, checked right before it goes.
    const gen = this.gen;
    if (this.optionsDirty) await this.reloadForOptions();
    if (!(await this.loadedFor(gen))) {
      rt.returnUnwritten([item.id], 'The turn ended before Codex loaded the command.');
      return;
    }
    // Started as a message is (`dispatchStart`): a Stop meanwhile waits for the answer and stops the real command.
    const target: ReviewTarget = args ? { type: 'custom', instructions: args } : { type: 'uncommittedChanges' };
    const sent =
      name === 'compact'
        ? await this.dispatchStart(gen, 'thread/compact/start', { threadId: this.threadId }, check)
        : await this.dispatchStart(gen, 'review/start', { threadId: this.threadId, target, delivery: 'inline' }, check);
    if (sent) rt.taken(item.id);
    else rt.returnUnwritten([item.id], 'Codex did not confirm the command started.');
    // The server named no turn for this command and none showed itself in a while: how it went is not
    // known, so nothing is recorded (this command's turn only). It stays open and says so, the queue
    // held, until its turn shows itself and ends, or the person stops it.
    if (!sent || this.gen !== gen || !rt.turnActive || this.turnId) return;
    clearTimeout(this.commandTimer);
    this.commandTimer = setTimeout(() => {
      if (this.gen === gen && rt.turnActive && !this.turnId) this.unsure();
    }, this.commandMs);
  }

  async interrupt() {
    const rt = this.rt;
    if (!rt.turnActive) return;
    // The turn this stop is for, and its thread, before any await: its own end may come while its start
    // is out, and the person may begin (and stop) a newer turn before the start answers. That one is
    // never this stop's.
    const gen = this.gen;
    const threadId = this.threadId;
    const ours = () => rt.turnActive && this.gen === gen;
    this.interrupting = true;
    // A start waiting for a stopped start's turn (`awaitStray`) gives up now and never goes; that turn,
    // told apart and still not over, is asked to stop again.
    if (this.strayStopping && this.startWaits()) this.interruptStray(this.strayStopping);
    this.strayWake?.();
    if (this.turnStarting) await this.turnStarting.catch(() => {});
    if (!ours()) return;
    // Its turn id, if any, is its own start's answer (`tookStart` takes one only for its generation).
    if (!this.turnId || !this.loaded) {
      // Its start went out and named no turn (a command's answer carries none): that turn is stopped when it shows itself.
      if (this.loaded && this.dispatched === this.gen) {
        this.strayStart = Date.now();
        this.strayBefore = new Set(this.doneTurns);
      }
      if (!rt.awaitingQuitResult) this.completeTurn({ status: 'interrupted' });
      return;
    }
    const turnId = this.turnId;
    let failed: string | undefined;
    try {
      const rpc = await this.provider.client();
      await rpc.request('turn/interrupt', { threadId, turnId }, 15_000);
    } catch (err) {
      failed = errMsg(err) || 'turn/interrupt failed';
      this.log('turn/interrupt failed', failed);
    }
    // turn/completed (status "interrupted") often lands before the request returns; then a safety net
    // armed now would end the person's next turn, and the one that turn's own stop armed is its own.
    if (!ours() || this.turnId !== turnId || rt.awaitingQuitResult) return;
    clearTimeout(this.interruptTimer);
    // Whether it stopped is not known: what the thread has of exactly this turn says, never a timer.
    if (failed !== undefined) return this.stopUnconfirmed(gen, turnId, failed);
    // turn/completed normally follows. When it does not, the stop was taken but the turn may still be
    // winding down: what the thread has of exactly this turn says how it stands, never the timer.
    this.interruptTimer = setTimeout(() => {
      if (ours() && this.turnId === turnId) void this.stopUnconfirmed(gen, turnId).catch((err) => this.log('stop check failed', errMsg(err)));
    }, this.interruptMs);
  }

  /**
   * A Stop whose end has not come: its turn/interrupt failed (`why`), or was taken and no turn/completed
   * followed. Whether the turn stopped is not known, and the agent may work on, so nothing ends it by a
   * guess. The thread's store says how exactly this turn stands: ended, it ends as stored; running, or
   * not known, it stays open (its own end or the thread going idle settles it). A failed interrupt is
   * said at once, to stop it again; a taken one is asked about again a few times (`idleRecheckMs`), the
   * turn shown as stopping, and then said.
   */
  private async stopUnconfirmed(gen: number, turnId: string, why?: string, attempt = 0) {
    const rt = this.rt;
    const ours = () => rt.turnActive && this.gen === gen && this.turnId === turnId && !this.closed;
    const stored = (await this.storedTurns())?.find((t) => t?.id === turnId);
    if (!ours()) return;
    if (stored?.status && stored.status !== 'inProgress') return this.completeTurn({ status: stored.status, error: stored.error?.message, durationMs: stored.durationMs });
    // A delegate has no separate chat Stop button. Retry its exact turn once if the server still sees it working.
    if (attempt === 0 && stored?.status === 'inProgress' && rt.id.startsWith('sub-')) {
      try {
        const rpc = await this.provider.client();
        if (!ours()) return;
        await rpc.request('turn/interrupt', { threadId: this.threadId, turnId }, 15_000);
        why = undefined;
      } catch (err) { why = errMsg(err); }
      if (!ours()) return;
    }
    if (why !== undefined) {
      rt.notice('error', stored ? 'Codex did not stop' : 'Codex did not confirm the stop', why);
      return;
    }
    if (attempt === 0) rt.update({ activity: 'Stopping' });
    const wait = this.idleRecheckMs[attempt];
    clearTimeout(this.interruptTimer);
    if (wait !== undefined) {
      this.interruptTimer = setTimeout(() => {
        if (ours()) void this.stopUnconfirmed(gen, turnId, undefined, attempt + 1).catch((err) => this.log('stop check failed', errMsg(err)));
      }, wait);
      return;
    }
    rt.notice('info', 'Codex has not stopped this turn yet', 'Stop it again, or wait for it to end.');
  }

  /**
   * Closes the running turn: settles items, adds the TurnItem, ends the turn, drains the queue.
   * `hold`: how it ended is not known (the thread went idle and neither its end nor the thread said
   * more): it ends, but nothing queued goes out by itself.
   */
  private completeTurn(t: { status: Turn['status']; error?: string; durationMs?: number | null; hold?: boolean; id?: string }) {
    const rt = this.rt;
    clearTimeout(this.interruptTimer);
    clearTimeout(this.commandTimer);
    clearTimeout(this.idleTimer);
    if (!rt.turnActive) return;
    this.threadIdle = false;
    this.uncertain = false;
    const ended = t.id ?? this.turnId;
    if (ended) this.endedTurn(ended);
    this.abortPrompts();
    if (t.status === 'interrupted') {
      rt.settle('cancelled');
      rt.notice('interrupted', 'Interrupted');
    } else {
      rt.settle(t.status === 'failed' ? 'error' : 'cancelled');
    }
    const error = t.status === 'failed' ? (t.error ?? this.errorOf(ended) ?? 'Turn failed') : undefined;
    const inTok = this.turnTokens.input;
    const outTok = this.turnTokens.output;
    rt.add<TurnItem>({
      type: 'turn',
      durationMs: t.durationMs ?? (rt.turnStartedAt ? Date.now() - rt.turnStartedAt : 0),
      inputTokens: inTok > 0 ? inTok : undefined,
      outputTokens: outTok > 0 ? outTok : undefined,
      stopReason: t.status,
      error,
    });
    rt.update({ usage: { ...rt.meta.usage, turns: rt.meta.usage.turns + 1 } });
    this.turnId = undefined;
    this.gen++;
    rt.endTurn(error, t.hold ? { hold: true } : undefined);
    if (!t.hold) this.drainQueue();
  }

  /** Remembers a turn that ended (a few, newest last). */
  private endedTurn(id: string) {
    if (this.doneTurns.includes(id)) return;
    this.doneTurns.push(id);
    if (this.doneTurns.length > 16) this.doneTurns.shift();
  }

  /** The error that ended turn `turnId`: one naming it, or one naming no turn while this turn ran. */
  private errorOf(turnId: string | undefined): string | undefined {
    return (turnId ? this.turnErrors.get(turnId) : undefined) ?? this.turnErrors.get('');
  }

  /**
   * The thread is idle with this turn open: its own end gets a moment (it normally lands with the
   * idle), then it is ended from what is known. `attempt`: rechecks of a stale answer made so far.
   */
  private armIdleEnd(wait = THREAD_IDLE_GRACE_MS, attempt = 0) {
    clearTimeout(this.idleTimer);
    const gen = this.gen;
    const turnId = this.turnId;
    const seen = this.statusSeen;
    if (!turnId) return;
    this.threadIdle = true;
    this.idleTimer = setTimeout(() => void this.idleEnd(gen, turnId, seen, attempt).catch((err) => this.log('idle end failed', errMsg(err))), wait);
  }

  /**
   * Ends a turn whose turn/completed never came, with what is known: an error that ended it, a stop
   * asked for, else the outcome the thread has stored for exactly this turn. `seen`: the thread's news
   * when the idle was armed; anything newer (the thread active again, another idle, news of the turn's
   * own work) makes this probe moot, whatever it answers. A stored "still running", a lookup that
   * failed, or one that names no such turn, while the thread stays idle, is asked again a few times
   * (IDLE_RECHECK_MS); after that how the turn ended is not known (`unsure`): nothing is recorded, and
   * it stays open with its prompts, the queue held, until its own end comes or the person stops it.
   */
  private async idleEnd(gen: number, turnId: string, seen: number, attempt: number) {
    const rt = this.rt;
    const current = () => rt.turnActive && this.gen === gen && this.turnId === turnId && !this.turnStarting && !this.closed && this.statusSeen === seen;
    if (!current() || rt.awaitingQuitResult) return;
    const failed = this.errorOf(turnId);
    if (failed) return this.completeTurn({ status: 'failed', error: failed });
    if (this.interrupting || rt.stopRequested) return this.completeTurn({ status: 'interrupted' });
    const stored = (await this.storedTurns())?.find(t => t.id === turnId);
    if (!current() || rt.awaitingQuitResult) return;
    // Known by now (an error or a stop came while the thread was asked).
    const late = this.errorOf(turnId);
    if (late) return this.completeTurn({ status: 'failed', error: late });
    if (this.interrupting || rt.stopRequested) return this.completeTurn({ status: 'interrupted' });
    // Its own stored end: that is how it ended.
    if (stored?.status && stored.status !== 'inProgress') return this.completeTurn({ status: stored.status, error: stored.error?.message, durationMs: stored.durationMs });
    // Still running by the store, or not known, while the thread says idle: its end (or newer news)
    // normally comes; else it is asked again, a few times, and then left unsure.
    const wait = this.idleRecheckMs[attempt];
    if (wait !== undefined) return this.armIdleEnd(wait, attempt + 1);
    return this.unsure(turnId);
  }

  /**
   * How the running turn ended is not known: idle by the thread while its store says it runs (or
   * cannot say) every time it was asked, or a command whose turn never showed itself. Nothing is
   * guessed: the turn stays open (its prompts, its id, the queue held behind it) and says so, until
   * its own end comes (honoured as any end), newer news of it, or the person stops it.
   */
  private unsure(turnId?: string) {
    this.log(`${turnId ? `the thread stays idle while turn ${turnId} has no stored end` : 'the command named no turn and none showed itself'}; it stays open until it ends or is stopped`);
    this.uncertain = true;
    this.rt.update({ activity: 'Waiting for Codex' });
    if (this.uncertainTold) return;
    this.uncertainTold = true;
    this.rt.notice('info', 'Codex has not said how this turn ended', 'Queued messages wait until it does or you stop the turn.');
  }

  /**
   * News of the running turn's own work (an item, a delta, its plan): it is alive. An idle probe out
   * now is moot; while the thread last said idle, the probe is asked again later, from the start.
   */
  private alive(turnId: unknown) {
    if (!this.rt.turnActive || typeof turnId !== 'string' || !turnId || turnId !== this.turnId) return;
    this.statusSeen++;
    if (this.uncertain) {
      this.uncertain = false;
      this.rt.update({ activity: 'Thinking' });
    }
    if (this.threadIdle) this.armIdleEnd();
  }

  // ── notifications ──

  onNotification(method: string, p: any) {
    if (this.closed) return;
    const rt = this.rt;
    switch (method) {
      case 'turn/started': {
        const turn = (p as TurnNotification).turn;
        // Late news of a turn that ended already.
        if (turn?.id && this.doneTurns.includes(turn.id)) return;
        // The turn of a start stopped before its id was known: stopped too, never a turn here.
        if (turn?.id && this.strayOf(turn.id)) return;
        if (!rt.turnActive) {
          // A turn Sable did not start (Remote Control, the Codex app): the agent's own for Sable's tools.
          rt.beginTurn('Thinking', { agent: true });
          this.resetTurnState();
        }
        if (turn?.id) this.turnId = turn.id;
        this.sawActive = true;
        this.idleSeen = false;
        this.threadIdle = false;
        if (this.uncertain) {
          this.uncertain = false;
          rt.update({ activity: 'Thinking' });
        }
        // Newer news than any idle probe out now.
        this.statusSeen++;
        return;
      }
      case 'turn/completed': {
        const turn = (p as TurnNotification).turn;
        // The end of a stopped start's turn being stopped: over now, and a start waiting for it goes.
        if (turn?.id && turn.id === this.strayStopping) return this.strayOver();
        // A turn that ended already (late, or ended from an idle): never the running turn's end, also while
        // the next turn is still starting and has no id yet.
        if (turn?.id && this.doneTurns.includes(turn.id)) return;
        if (this.turnId && turn?.id && turn.id !== this.turnId) return; // another turn's
        const end = { status: turn?.status ?? 'completed', error: turn?.error?.message, durationMs: turn?.durationMs };
        // No id of ours yet while a stopped start's turn is not told apart: the end of the turn held, or
        // of one not seen before, settles nothing by a guess. With a start of ours out it is that turn's
        // or the start's own, and waits for the start's answer to say which (`tookStart`); with none out
        // it is the stopped start's (it began first; the running turn's own has not shown itself), as
        // while a start of ours waits to go until that turn is told apart.
        const waits = this.strayStart !== undefined && this.startWaits();
        if (turn?.id && !this.turnId && (turn.id === this.strayMaybe || (!this.strayMaybe && (waits || this.strayPending())))) {
          if (this.turnStarting && !waits) {
            this.strayMaybe = turn.id;
            this.strayMaybeEnd = end;
          } else {
            this.strayStart = undefined;
            this.endedTurn(turn.id);
            this.strayWake?.();
          }
          return;
        }
        if (rt.awaitingQuitResult && rt.turnActive && turn?.id) {
          for (const item of turn.items ?? []) if (item.type === 'agentMessage') this.onItem({ threadId: this.threadId, turnId: turn.id, item }, true);
        }
        return this.completeTurn({ ...end, id: turn?.id });
      }
      case 'thread/status/changed': {
        // The thread's own word that nothing runs: a turn whose turn/completed never came (or was
        // dropped as another turn's) must not keep the chat busy. turn/completed normally lands with
        // it and carries the real outcome, so it gets a moment first. Any newer status makes an idle
        // probe already out moot (statusSeen): the thread active again must not have its turn closed.
        clearTimeout(this.idleTimer);
        this.statusSeen++;
        const type = p?.status?.type;
        // Idle after a stopped start's turn was told apart and asked to stop: that turn is over.
        if (type === 'idle' && this.strayStopping) this.strayOver();
        if (type === 'active') {
          this.sawActive = true;
          this.idleSeen = false;
          this.threadIdle = false;
          if (this.uncertain && rt.turnActive) {
            this.uncertain = false;
            rt.update({ activity: 'Thinking' });
          }
          return;
        }
        if (type !== 'idle' || !rt.turnActive) return;
        if (this.turnStarting) {
          // turn/start is still out. An idle after this turn showed itself is its end (a fast turn):
          // looked at once the start returns. One before is the thread's state from before it began.
          if (this.sawActive) this.idleSeen = true;
          return;
        }
        this.armIdleEnd();
        return;
      }
      case 'item/started':
        this.alive(p?.turnId);
        return this.onItem(p as ItemNotification, false);
      case 'item/completed':
        this.alive(p?.turnId);
        return this.onItem(p as ItemNotification, true);
      case 'item/agentMessage/delta':
        this.alive(p?.turnId);
        return this.onTextDelta(p as ItemDeltaNotification, 'text');
      case 'item/reasoning/summaryTextDelta':
        this.alive(p?.turnId);
        return this.onReasoningDelta(p as ItemDeltaNotification, 'summary');
      case 'item/reasoning/textDelta':
        this.alive(p?.turnId);
        return this.onReasoningDelta(p as ItemDeltaNotification, 'content');
      case 'item/reasoning/summaryPartAdded': {
        this.alive(p?.turnId);
        const id = `${p.turnId}:${p.itemId}`;
        const it = rt.get<ThinkingItem>(id);
        if (it?.text && this.reasoningSource.get(id) !== 'content') rt.delta(id, 'text', '\n\n');
        return;
      }
      case 'item/commandExecution/outputDelta':
      case 'item/fileChange/outputDelta': {
        const d = p as ItemDeltaNotification;
        this.alive(d?.turnId);
        return rt.delta(`${d.turnId}:${d.itemId}`, 'output', d.delta);
      }
      case 'item/fileChange/patchUpdated': {
        const d = p as FileChangePatchUpdatedNotification;
        this.alive(d?.turnId);
        const id = `${d.turnId}:${d.itemId}`;
        const it = rt.get<ToolItem>(id);
        if (it?.type !== 'tool') return;
        rt.promote?.(it);
        rt.patch<ToolItem>(id, {
          detail: { ...it.detail, path: d.changes?.[0]?.path ?? it.detail.path },
          input: { changes: changeRecords(d.changes) },
          result: { ...it.result, diff: changesToDiffs(d.changes) },
        });
        return;
      }
      case 'turn/plan/updated':
        this.alive(p?.turnId);
        return rt.setTodos(mapPlan(p as TurnPlanUpdatedNotification));
      case 'thread/tokenUsage/updated': {
        const u = (p as ThreadTokenUsageUpdatedNotification).tokenUsage;
        if (!u?.total) return;
        if (rt.turnActive) {
          // Per-turn counts: delta of the thread total; on the first update after a resume
          // there is no baseline, so use the last request's usage.
          const prev = this.lastTotal;
          this.turnTokens.input += Math.max(0, prev ? u.total.inputTokens - prev.inputTokens : (u.last?.inputTokens ?? 0));
          this.turnTokens.output += Math.max(0, prev ? u.total.outputTokens - prev.outputTokens : (u.last?.outputTokens ?? 0));
        }
        this.lastTotal = u.total;
        rt.update({
          usage: {
            ...rt.meta.usage,
            inputTokens: u.total.inputTokens,
            outputTokens: u.total.outputTokens,
            cacheReadTokens: u.total.cachedInputTokens,
            contextTokens: u.last?.totalTokens ?? rt.meta.usage.contextTokens,
            contextWindow: u.modelContextWindow ?? rt.meta.usage.contextWindow,
          },
        });
        return;
      }
      case 'thread/compacted':
        // Deprecated duplicate of the contextCompaction item.
        if (!this.compactSeen) {
          this.compactSeen = true;
          rt.notice('compact', 'Context compacted');
        }
        return;
      case 'error': {
        const e = p as ErrorNotification;
        const msg = e.error?.message ?? 'Codex error';
        // An error belongs to the turn it names: late news of a turn that ended already is never the
        // running turn's (nor shown in it), also while the next turn/start is out with no id yet.
        const tid = typeof e.turnId === 'string' ? e.turnId : '';
        if (tid && this.doneTurns.includes(tid)) {
          this.log('error of turn', tid, 'after it ended:', msg);
          return;
        }
        if (!e.willRetry) this.turnErrors.set(tid, msg);
        // Refused for the sign-in: no notice per request; the bridge asks again and says it once (auth-gate.ts).
        if (!e.willRetry && codexSignInRefused((e.error as { codexErrorInfo?: unknown } | undefined)?.codexErrorInfo, msg)) return void noteAuthFailure(rt.id, undefined, undefined, this.provider.scope('chat'), this.provider.attached.get(this)?.pid);
        // Refused at a plan limit ("You've hit your usage limit…"): a limit notice the bridge can act on.
        const info = (e.error as { codexErrorInfo?: unknown } | undefined)?.codexErrorInfo;
        if (!e.willRetry && (info === 'usageLimitExceeded' || /usage limit/i.test(msg))) {
          const full = this.provider.fullWindow(rt.meta.model ?? '');
          const owner = rt.turnActive && (!tid || !this.turnId || this.turnId === tid) ? this.turnUserId : undefined;
          rt.add<NoticeItem>({ type: 'notice', variant: 'error', text: msg, detail: e.error?.additionalDetails ?? undefined, limit: { resetsAt: full?.resetsAt, window: full?.label, ...(owner ? { origin: 'user', userItemId: owner } : {}) } });
          return;
        }
        rt.notice(e.willRetry ? 'retry' : 'error', msg, e.error?.additionalDetails ?? undefined);
        return;
      }
      case 'warning': {
        // Codex's warnings about its own setup (unknown config.toml keys, sent again for every
        // thread) are not part of the conversation: once per app run, to the agent's status in
        // Settings › Agents. Only a warning about this thread's work stays in the timeline.
        const w = p as WarningNotification;
        if (isSetupWarning(w)) return void this.provider.noteWarning(w.message);
        const n = warningNotice(w.message, shownWarnings);
        if (n) rt.notice('info', n.text, n.detail);
        return;
      }
      case 'model/rerouted': {
        // By the model's name where the agent's list knows it: a raw id never stands in the conversation.
        const named = (id: unknown) => (typeof id === 'string' && id ? rt.caps?.models.find((m) => m.id === id)?.name ?? id : undefined);
        return void rt.notice('model', `Switched to ${named(p.toModel) ?? 'another model'}`, p.fromModel ? `Rerouted from ${named(p.fromModel)}` : undefined);
      }
      case 'serverRequest/resolved':
        this.prompts.get(String(p.requestId))?.abort();
        return;
      default:
        return; // unknown / uninteresting notifications are ignored
    }
  }

  /** A finished call of Codex's own sub-agent tools: what it says of each receiver goes to the spawn step that shows it. */
  private noteReceivers(item: Extract<ThreadItem, { type: 'collabAgentToolCall' }>, id: string) {
    this.adoptReceivers(item);
    if (item.tool === 'spawnAgent' && item.status === 'completed') {
      for (const tid of item.receiverThreadIds ?? []) {
        this.receivers.set(tid, id);
        this.provider.receivers.set(tid, this);
        if (this.rt.id.startsWith('sub-') && !receiverStatus(item.agentsStates?.[tid]?.status)) this.receiverState(tid, 'running');
        const early = this.provider.earlyTurns.get(tid);
        if (early) {
          this.receiverTurns.set(tid, early);
          this.provider.earlyTurns.delete(tid);
          if (!receiverStatus(item.agentsStates?.[tid]?.status)) this.receiverState(tid, 'running');
        }
      }
    }
    for (const [tid, state] of Object.entries(item.agentsStates ?? {})) if (state) this.receiverState(tid, receiverStatus(state.status));
  }

  /**
   * A message to, or a resume of, a sub-agent this run does not know (its spawn was before Sable or the
   * app-server restarted, so its tie to its step was lost and the step reads Stopped): the thread is tied
   * to its spawn step again, found by the receivers the step recorded, so the row works again while it
   * does, as a Claude Code sub-agent resumed under a new task finds its old row.
   */
  private adoptReceivers(item: Extract<ThreadItem, { type: 'collabAgentToolCall' }>) {
    if (item.tool === 'spawnAgent') return;
    for (const tid of item.receiverThreadIds ?? []) {
      if (this.receivers.has(tid) || this.provider.receivers.has(tid)) continue;
      const step = this.rt.items.findLast((i): i is ToolItem => i.type === 'tool' && i.name === 'spawnAgent' && i.kind === 'agent' && i.status === 'done'
        && Array.isArray((i.input as { receivers?: unknown } | undefined)?.receivers) && ((i.input as { receivers: unknown[] }).receivers).includes(tid));
      if (!step) continue;
      this.receivers.set(tid, step.id);
      this.provider.receivers.set(tid, this);
      const early = this.provider.earlyTurns.get(tid);
      if (early) {
        this.receiverTurns.set(tid, early);
        this.provider.earlyTurns.delete(tid);
        this.receiverState(tid, 'running');
      }
    }
  }

  /**
   * News of a sub-agent's own thread: a turn started or ended, its thread closed, unloaded or failed.
   * A turn's end is not the receiver's: Codex may send it a follow-up, which works again under the
   * same spawn step, so the thread stays tied to it until the thread itself goes (review wave 8, #28).
   */
  onReceiverNews(tid: string, method: string, p: any) {
    // A sub-agent refused at a plan limit: its spawn step stops at the limit, and the chat says it once.
    if (method === 'error' && !p?.willRetry && (p?.error?.codexErrorInfo === 'usageLimitExceeded' || /usage limit/i.test(String(p?.error?.message ?? '')))) {
      const spawn = this.receivers.get(tid);
      const full = this.provider.fullWindow();
      if (spawn) this.rt.limitInBackground({ stepId: spawn, window: full?.label, resetsAt: full?.resetsAt });
      return;
    }
    if (method === 'thread/status/changed' && p?.status?.type === 'idle' && this.receiverLive.has(tid)) {
      this.receiverIdle.add(tid);
      if (!this.receiverProbes.has(tid)) this.probeReceiverIdle(tid);
      return;
    }
    const currentTurn = this.receiverTurns.get(tid);
    if (method === 'turn/completed' && currentTurn && p?.turn?.id && p.turn.id !== currentTurn) return;
    if (this.receiverIdle.has(tid) && method.startsWith('item/') && (!currentTurn || p?.turnId === currentTurn)) {
      this.probeReceiverIdle(tid);
    }
    if (method === 'item/started' || method === 'item/completed') this.receiverItem(tid, p as ItemNotification, method === 'item/completed');
    // The receiver's running turn, so a limit can stop it for real (`stopBackgroundWork`).
    if (method === 'turn/started' && typeof p?.turn?.id === 'string') this.receiverTurns.set(tid, p.turn.id);
    else if (method === 'turn/completed' || method === 'thread/closed') this.receiverTurns.delete(tid);
    if (method === 'turn/started') this.receiverState(tid, 'running');
    else if (method === 'turn/completed') this.receiverState(tid, p?.turn?.status === 'failed' ? 'failed' : p?.turn?.status === 'interrupted' ? 'stopped' : 'done');
    else if (method === 'thread/closed') this.receiverState(tid, 'stopped', true);
    else if (method === 'thread/status/changed' && p?.status?.type === 'systemError') this.receiverState(tid, 'failed');
    else if (method === 'thread/status/changed' && p?.status?.type === 'notLoaded') this.receiverState(tid, 'stopped', true);
    else if (method === 'thread/status/changed' && p?.status?.type === 'active') {
      // Activity after idle can be a new run whose turn/started never reached us.
      if (this.receiverIdle.has(tid)) this.receiverTurns.delete(tid);
      this.receiverState(tid, 'running');
    }
  }

  /**
   * A sub-agent's own step (its command, edit, search, thinking, report), shown under the spawn step
   * that started it, as a Claude Code sub-agent's steps stand under its Agent step: the Agents tab
   * counts them and says what the agent does now ("Run the tests", "Editing 2 files"). Streamed
   * words are not followed (a step at its start and its end), so a busy receiver costs two writes a step.
   */
  private receiverItem(tid: string, n: ItemNotification, completed: boolean) {
    const spawn = this.receivers.get(tid);
    const item = n?.item;
    if (!spawn || !item || typeof item.id !== 'string' || this.rt.get(spawn)?.type !== 'tool') return;
    const id = receiverStepId(spawn, tid, n.turnId, item.id);
    const existing = this.rt.get(id);
    const d = draftItem(item, { streaming: !completed });
    if (!d) return;
    const words = d.type === 'text' || d.type === 'thinking';
    if (!existing) {
      if (completed && words && !d.text.trim()) return;
      if (d.type === 'tool' && d.kind === 'bash' && (d as ToolItem).output === undefined) (d as ToolItem).output = '';
      this.rt.add({ ...d, id, parentId: spawn, ts: item.startedAtMs ?? Date.now() } as TimelineItem);
      return;
    }
    if (completed && words && !d.text.trim() && !(existing as TextItem).text?.trim()) return void this.rt.remove(id);
    const patch = { ...d } as Record<string, unknown>;
    delete patch.type;
    delete patch.ts;
    if (words && !d.text) delete patch.text;
    if (d.type === 'tool' && patch.output === undefined) delete patch.output;
    if (d.type === 'tool' && existing.type === 'tool' && existing.status === 'awaiting' && !completed) delete patch.status;
    this.rt.patch(id, patch as Partial<TimelineItem>);
  }

  /** A receiver that ended (or whose process went): its steps still in flight end with it. */
  private settleReceiverSteps(spawn: string, tid?: string) {
    const prefix = tid === undefined ? `${spawn}>` : `${spawn}>${tid}:`;
    for (const i of this.rt.items) {
      if (i.parentId !== spawn || !i.id.startsWith(prefix)) continue;
      if ((i.type === 'text' || i.type === 'thinking') && i.streaming) this.rt.patch(i.id, { streaming: false } as Partial<TimelineItem>);
      else if (i.type === 'tool' && (i.status === 'running' || i.status === 'pending' || i.status === 'awaiting')) this.rt.patch<ToolItem>(i.id, { status: 'cancelled', endedAt: Date.now() });
    }
  }

  /** `gone`: the receiver's thread closed or unloaded; nothing more comes of it. */
  private receiverState(tid: string, state: AgentBackground | undefined, gone = false) {
    const spawn = this.receivers.get(tid);
    if (!spawn || !state) return;
    if (state !== 'running') this.settleReceiverSteps(spawn, tid);
    this.receiverIdle.delete(tid);
    clearTimeout(this.receiverProbes.get(tid));
    this.receiverProbes.delete(tid);
    if (state !== 'running') this.receiverTurns.delete(tid);
    if (state === 'running') this.receiverLive.add(tid);
    else this.receiverLive.delete(tid);
    if (!this.receiverLive.size) this.receiversDone?.();
    if (gone) {
      this.receivers.delete(tid);
      if (this.provider.receivers.get(tid) === this) this.provider.receivers.delete(tid);
    }
    // A spawn with several receivers works while any of them does.
    const live = [...this.receivers].some(([t, s]) => s === spawn && this.receiverLive.has(t));
    const shown: AgentBackground = live ? 'running' : state;
    const item = this.rt.get<ToolItem>(spawn);
    if (item?.type !== 'tool' || item.status !== 'done') return;
    const was = item.result?.agent?.background;
    // An end is news only of one that was working (a spawn whose agent was done at once never was).
    if (was === shown || (shown !== 'running' && was !== 'running')) return;
    this.rt.patch<ToolItem>(spawn, { result: { ...item.result, agent: { ...item.result?.agent, background: shown } } });
  }
  private receiverIdle = new Set<string>();
  private receiverProbes = new Map<string, NodeJS.Timeout>();
  private probeReceiverIdle(tid: string, wait = THREAD_IDLE_GRACE_MS, attempt = 0) {
    clearTimeout(this.receiverProbes.get(tid));
    const turn = this.receiverTurns.get(tid);
    const timer = setTimeout(async () => {
      const turns = await this.storedTurns(tid);
      if (this.receiverProbes.get(tid) !== timer) return;
      const stored = turn ? turns?.find(t => t.id === turn) : undefined;
      if (stored?.status === 'completed' || stored?.status === 'failed' || stored?.status === 'interrupted') {
        this.receiverState(tid, stored.status === 'completed' ? 'done' : stored.status === 'failed' ? 'failed' : 'stopped');
      } else if (this.idleRecheckMs[attempt] !== undefined) {
        this.probeReceiverIdle(tid, this.idleRecheckMs[attempt], attempt + 1);
      } else {
        this.receiverProbes.delete(tid);
        this.rt.notice('info', 'Codex has not confirmed the receiver’s last turn');
      }
    }, wait);
    this.receiverProbes.set(tid, timer);
  }
  private receiverLive = new Set<string>();
  private receiversDone?: (lost?: boolean) => void;

  private receiverWaitMs = 10 * 60_000;
  waitForReceivers(): Promise<void> | undefined {
    if (!this.receiverLive.size) return;
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.receiversDone = undefined;
        reject(new Error('Codex receiver completion was not confirmed before the deadline.'));
      }, this.receiverWaitMs);
      this.receiversDone = lost => queueMicrotask(() => {
        if (!lost && this.receiverLive.size) return;
        clearTimeout(timer);
        this.receiversDone = undefined;
        if (lost) reject(new Error('The Codex process ended while its receivers were working.'));
        else resolve();
      });
    });
  }

  async interruptReceivers() { await this.stopBackgroundWork(); }
  /** Each working receiver's running turn (thread id → turn id). */
  private receiverTurns = new Map<string, string>();

  /**
   * At a plan limit: every sub-agent still working is stopped for real (its turn interrupted on the
   * app-server), so nothing goes on on the account at its limit. A turn id not seen yet is asked of
   * the app-server. `failed`: the spawn steps one of whose sub-agents could not be stopped (review
   * wave 17, #6): they keep working, and the bridge says so.
   */
  async stopBackgroundWork(only?: string | boolean): Promise<{ failed: string[] }> {
    // At a limit the bridge says here whether Sable stops them by itself (as to Claude Code's session): that names no step.
    const live = [...this.receiverLive].filter((tid) => typeof only !== 'string' || this.receivers.get(tid) === only);
    const spawnsOf = (tids: string[]) => [...new Set(tids.map((t) => this.receivers.get(t)).filter((x): x is string => !!x))];
    if (!live.length) return { failed: [] };
    let rpc: CodexRpc;
    try {
      rpc = await this.provider.client();
    } catch {
      return { failed: spawnsOf(live) };
    }
    const turnOf = async (tid: string): Promise<string | undefined> => {
      const known = this.receiverTurns.get(tid);
      if (known) return known;
      try {
        const r = await rpc.request<{ data?: Turn[] }>('thread/turns/list', { threadId: tid, limit: 1, sortDirection: 'desc', itemsView: 'notLoaded' }, 10_000);
        const t = r.data?.[0];
        return t && (t.status as string) === 'inProgress' ? t.id : undefined;
      } catch {
        return undefined;
      }
    };
    const failed: string[] = [];
    await Promise.all(
      live.map(async (tid) => {
        const turnId = await turnOf(tid);
        const ok = turnId
          ? await rpc.request('turn/interrupt', { threadId: tid, turnId }, 10_000).then(
              () => true,
              (err) => (this.log('turn/interrupt of a sub-agent failed', errMsg(err)), false),
            )
          : false;
        if (!ok) failed.push(tid);
      }),
    );
    return { failed: spawnsOf(failed) };
  }

  /** The person stops one spawn's sub-agents (`ProviderSession.stopWork`): their turns interrupted, nothing else. */
  async stopWork(itemId: string): Promise<boolean> {
    if (![...this.receiverLive].some((tid) => this.receivers.get(tid) === itemId)) return false;
    return !(await this.stopBackgroundWork(itemId)).failed.length;
  }

  /** The sub-agents' app-server is gone, or this chat lets go of them: their steps work no more here. */
  private dropReceivers(processEnded = false) {
    const spawns = new Set(this.receivers.values());
    for (const spawn of spawns) this.settleReceiverSteps(spawn);
    for (const tid of this.receivers.keys()) if (this.provider.receivers.get(tid) === this) this.provider.receivers.delete(tid);
    this.receivers.clear();
    for (const timer of this.receiverProbes.values()) clearTimeout(timer);
    this.receiverProbes.clear();
    this.receiverIdle.clear();
    const lost = processEnded && this.receiverLive.size > 0;
    this.receiverLive.clear();
    this.receiversDone?.(lost);
    this.receiversDone = undefined;
    this.receiverTurns.clear();
    if (processEnded || spawns.size) this.rt.stopBackground(processEnded ? undefined : i => spawns.has(i.id));
  }

  private onItem(n: ItemNotification, completed: boolean) {
    const rt = this.rt;
    const item = n.item;
    if (!item) return;
    if (item.type === 'userMessage') {
      const start = this.startInput;
      if (start && start.gen === this.gen && this.dispatched === start.gen && n.turnId === this.turnId && isDeepStrictEqual(item.content, start.input)) start.received();
      return;
    }
    const id = `${n.turnId}:${item.id}`;
    const existing = rt.get(id);
    if (completed && item.type === 'dynamicToolCall') rt.delegateReceipt(id, item.contentItems);
    if (existing?.type === 'tool' && (existing.delegateDeliveryId || existing.delegateReport)) return;
    if (item.type === 'fileChange' && existing?.type === 'tool') rt.promote?.(existing);
    if (item.type === 'contextCompaction' && completed) {
      if (this.compactSeen) return;
      this.compactSeen = true;
    }
    if (!completed) {
      const act = activityFor(item);
      if (act) rt.update({ activity: act });
      if (item.type === 'collabAgentToolCall') this.adoptReceivers(item);
      const d = draftItem(item, { streaming: true });
      if (!d) return;
      if (!existing) {
        if (d.type === 'tool' && d.kind === 'bash' && (d as ToolItem).output === undefined) (d as ToolItem).output = '';
        rt.add({ ...d, id, ts: item.startedAtMs ?? Date.now() } as TimelineItem);
      } else if (d.type === 'tool' && existing.type === 'tool') {
        // Created early by an approval request: fill in details, keep the awaiting state.
        const { status, output, ...rest } = d as ToolItem;
        rt.patch<ToolItem>(id, existing.status === 'awaiting' ? rest : { ...rest, status });
      }
      return;
    }
    const d = draftItem(item, { streaming: false });
    if (!d) return;
    // An empty reply (Codex often ends a turn with one right after a widget): nothing to show.
    if (d.type === 'text' && !d.text.trim() && !(existing as TextItem | undefined)?.text?.trim()) {
      if (existing) rt.remove(id);
      return;
    }
    if (!existing) {
      if (d.type === 'thinking' && !d.text) return;
      rt.add({ ...d, id, ts: item.startedAtMs ?? Date.now() } as TimelineItem);
    } else {
      if (d.type === 'thinking' && !d.text && !(existing as ThinkingItem).text) return rt.remove(id);
      const patch = { ...d } as Record<string, unknown>;
      delete patch.type;
      delete patch.ts;
      if ((d.type === 'text' || d.type === 'thinking') && !d.text) delete patch.text;
      if (d.type === 'tool' && patch.output === undefined) delete patch.output;
      rt.patch(id, patch as Partial<TimelineItem>);
    }
    if (item.type === 'collabAgentToolCall') this.noteReceivers(item, id);
    if (rt.turnActive && d.type === 'tool') rt.update({ activity: 'Thinking' });
  }

  private onTextDelta(d: ItemDeltaNotification, _field: 'text') {
    const id = `${d.turnId}:${d.itemId}`;
    if (!this.rt.get(id)) this.rt.add<TextItem>({ id, type: 'text', text: '', streaming: true });
    this.rt.delta(id, 'text', d.delta);
  }

  private onReasoningDelta(d: ItemDeltaNotification, source: 'summary' | 'content') {
    const id = `${d.turnId}:${d.itemId}`;
    const current = this.reasoningSource.get(id);
    if (current && current !== source) return; // summary and raw content both stream; show one
    this.reasoningSource.set(id, source);
    if (!this.rt.get(id)) this.rt.add<ThinkingItem>({ id, type: 'thinking', text: '', streaming: true });
    this.rt.delta(id, 'text', d.delta);
  }

  // ── server requests (approvals & questions) ──

  /**
   * The chat is in Full access now. Codex fixes a turn's approval policy when the turn starts, so a turn
   * begun in another mode keeps asking after the switch: those asks are answered at once, as Claude
   * Code's are in Bypass (the switch itself answered the ones already waiting, app.ts).
   */
  private fullAccess(): boolean {
    // Chosen from a phone during this work: its asks still wait (`SessionRuntime.dangerHeld`).
    return this.rt.answersAtOnce(preset(this.rt.meta.mode).approval === 'never');
  }

  /** What Full access answers to each kind of ask: allowed once (a later switch back asks again). */
  private allowAtOnce(method: string, p: any): unknown {
    switch (method) {
      case 'item/commandExecution/requestApproval':
      case 'item/fileChange/requestApproval': {
        const id = p?.turnId && p?.itemId ? `${p.turnId}:${p.itemId}` : '';
        if (id) this.afterDecision(id, true);
        return { decision: 'accept' };
      }
      case 'item/permissions/requestApproval': {
        const granted: PermissionsRequestApprovalResponse['permissions'] = {};
        if (p?.permissions?.network) granted.network = p.permissions.network;
        if (p?.permissions?.fileSystem) granted.fileSystem = p.permissions.fileSystem;
        return { permissions: granted, scope: 'turn' };
      }
      default:
        return { decision: 'approved' };
    }
  }

  async onRequest(method: string, p: any, reqId: RequestId): Promise<unknown> {
    const ac = new AbortController();
    const key = String(reqId);
    this.prompts.set(key, ac);
    try {
      if (ASKS.has(method) && this.fullAccess()) return this.allowAtOnce(method, p);
      switch (method) {
        case 'item/commandExecution/requestApproval':
          return await this.approveCommand(p as CommandExecutionRequestApprovalParams, ac.signal);
        case 'item/fileChange/requestApproval':
          return await this.approveFileChange(p as FileChangeRequestApprovalParams, ac.signal);
        case 'item/permissions/requestApproval':
          return await this.approvePermissions(p as PermissionsRequestApprovalParams, ac.signal);
        case 'item/tool/requestUserInput':
          return await this.askUser(p as ToolRequestUserInputParams, ac.signal);
        case 'item/tool/call': {
          // The Browser tab tools ask the session's window (and the user, for pages that are not local).
          const op = browserOp(typeof p?.tool === 'string' ? p.tool : undefined);
          if (op) return await browserDynamicAnswer(this.rt, op, p?.arguments, ac.signal);
          // The Android device tools run in the bridge (and ask before touching a real phone).
          const dop = deviceOp(typeof p?.tool === 'string' ? p.tool : undefined);
          if (dop) return await deviceDynamicAnswer(this.rt, dop, p?.arguments, ac.signal);
          // A fact for the user's profile: Sable merges it (and refuses secrets).
          if (isProfileTool(typeof p?.tool === 'string' ? p.tool : undefined)) return profileDynamicAnswer(this.provider.rememberAboutUser(p?.arguments));
          // Work the agent started outside its tools: Sable watches the process it names.
          if (!p?.namespace && isTrackTool(typeof p?.tool === 'string' ? p.tool : undefined)) return trackDynamicAnswer(this.provider.trackWork(this.rt, p?.arguments, p.turnId && p.callId ? `${p.turnId}:${p.callId}` : undefined));
          // The Disk cleaner's tools: this chat's own thread only; they read and propose, never move.
          const disk = p?.namespace ? undefined : diskToolOf(typeof p?.tool === 'string' ? p.tool : undefined);
          if (disk) {
            const own = typeof p?.threadId === 'string' && !!this.threadId && p.threadId === this.threadId;
            if (!own || !this.rt.meta.disk || !this.provider.ctx.diskTool) return diskDynamicAnswer({ ok: false, text: 'The disk tools work only in the Disk cleaner chat.' });
            return diskDynamicAnswer(await this.provider.ctx.diskTool(this.rt, disk, p?.arguments));
          }
          // The plan windows of the chat's account: answered from the reading Sable holds.
          if (!p?.namespace && isLimitsTool(typeof p?.tool === 'string' ? p.tool : undefined)) return limitsDynamicAnswer(await this.provider.usageLimits(this.rt));
          // Sable's own tools: the bridge reads and changes the app for this chat (and asks the person where it must).
          const self = selfCallOf(p?.tool, p?.namespace);
          if (self) {
            // Only this chat's own thread acts: a sub-agent's thread, or a call that names none, only reads.
            const own = typeof p?.threadId === 'string' && !!this.threadId && p.threadId === this.threadId;
            if (!own && self !== 'sable_read') return selfDynamicAnswer({ ok: false, text: 'A sub-agent only reads Sable (sable_read). Nothing was changed: leave the change to the main agent.' });
            return selfDynamicAnswer(await this.provider.selfControl(this.rt, self, p?.arguments, p.turnId && p.callId ? `${p.turnId}:${p.callId}` : undefined, ac.signal));
          }
          // A sub-agent from the other agent (Claude Code): it runs nested under this call's step.
          const agent = agentOfTool(typeof p?.tool === 'string' ? p.tool : undefined);
          if (agent) return await this.runDelegate(agent, p?.arguments, ac.signal, p.turnId && p.callId ? `${p.turnId}:${p.callId}` : undefined);
          // Client-defined tools (show_widget): the timeline already shows the call as the widget.
          return dynamicToolAnswer(p);
        }
        case 'execCommandApproval':
          return await this.legacyExec(p as ExecCommandApprovalParams, ac.signal);
        case 'applyPatchApproval':
          return await this.legacyPatch(p as ApplyPatchApprovalParams, ac.signal);
        case 'mcpServer/elicitation/request':
          this.rt.notice('info', `MCP server "${p.serverName}" asked for input`, `${p.message ?? ''}\nSable cannot answer MCP elicitations yet; it was declined.`.trim());
          return { action: 'decline', content: null, _meta: null };
        default:
          throw new RpcError(`Sable does not support ${method}`, -32601);
      }
    } finally {
      this.prompts.delete(key);
    }
  }

  /** Ensures a ToolItem exists for the approval and marks it awaiting. */
  private gate(id: string, fallback: Omit<ToolItem, 'id' | 'ts' | 'type' | 'status'>): ToolItem {
    const existing = this.rt.get<ToolItem>(id);
    if (existing?.type === 'tool') {
      this.rt.patch<ToolItem>(id, { status: 'awaiting' });
      return existing;
    }
    return this.rt.add<ToolItem>({ ...fallback, id, type: 'tool', status: 'awaiting' });
  }

  private afterDecision(id: string, allowed: boolean) {
    const it = this.rt.get<ToolItem>(id);
    if (it?.type === 'tool' && it.status === 'awaiting') {
      this.rt.patch<ToolItem>(id, allowed ? { status: 'running' } : { status: 'denied', endedAt: Date.now() });
    }
    if (this.rt.turnActive) this.rt.update({ activity: allowed ? (it ? firstLine(`Running ${it.title}`, 70) : 'Working') : 'Thinking' });
  }

  /** Runs a sub-agent of `agent` for this session under the call's step; its final answer is the tool's result. */
  private async runDelegate(agent: ProviderId, args: unknown, signal: AbortSignal, stepId?: string) {
    const answer = (text: string, ok: boolean) => ({ contentItems: [{ type: 'inputText' as const, text }], success: ok });
    const call = readAgentCall(agent, args);
    if (!call) return answer('The task is empty: say what the sub-agent should do in `prompt`.', false);
    const run = this.provider.ctx.runAgent;
    if (!run) return answer('Sub-agents are not available here.', false);
    const mine = (it: ToolItem) => agentOfTool(it.name) === agent;
    // The call's step usually exists already; give it a moment when the request came first.
    let step = stepId ?? claimStep(this.rt, mine);
    if (!step) {
      await new Promise((r) => setTimeout(r, 250));
      step = claimStep(this.rt, mine);
    }
    const r = await run(this.rt, call, step, signal);
    return answer(r.text, r.ok);
  }

  private async approveCommand(p: CommandExecutionRequestApprovalParams, signal: AbortSignal) {
    const id = `${p.turnId}:${p.itemId}`;
    const raw = p.command ?? '';
    const command = unwrapCommand(raw);
    const stdin = p.kind === 'writeStdin';
    const item = this.gate(id, {
      name: 'shell',
      kind: 'bash',
      title: stdin ? 'Send input to a running command' : commandTitle(raw, p.commandActions),
      detail: { command, cwd: p.cwd ?? undefined },
      input: { command: raw, cwd: p.cwd },
      output: '',
    });
    this.rt.update({ activity: 'Waiting for approval' });
    const amend = p.proposedExecpolicyAmendment?.length ? p.proposedExecpolicyAmendment : null;
    const options: PermissionOption[] = [
      { id: 'accept', label: 'Allow once', tone: 'allow' },
      { id: 'acceptForSession', label: 'Allow for this session', tone: 'always' },
    ];
    // Named by the command itself, not the shell that wraps it (the rule saved is Codex's own, whole).
    if (amend) options.push({ id: 'amend', label: `Always allow “${innerCommand(amend) || amend.join(' ')}”`, hint: 'Saves a rule; matching commands run without asking', tone: 'always' });
    options.push({ id: 'decline', label: 'Decline', hint: 'Codex continues without running it', tone: 'deny' }, { id: 'cancel', label: 'Decline and stop', hint: 'Ends the turn', tone: 'deny' });
    // The destination a network approval opens is part of what it allows, beside any words of Codex's own.
    const scope = compactScope({ hosts: p.networkApprovalContext?.host ? [p.networkApprovalContext.host] : [] });
    const reason = scope ? withScope(p.reason, scope) : (p.reason ?? undefined);
    const answer = await this.rt.requestPermission(
      {
        itemId: id,
        toolName: 'shell',
        kind: 'bash',
        title: stdin ? 'Send input to a running command?' : 'Run this command?',
        description: item.title,
        detail: { command: command || (item.detail.command ?? ''), cwd: p.cwd ?? item.detail.cwd },
        reason,
        ...(scope ? { scope } : {}),
        options,
        allowFeedback: false,
      },
      signal,
    );
    let decision: CommandExecutionApprovalDecision;
    switch (answer?.optionId) {
      case 'accept':
        decision = 'accept';
        break;
      case 'acceptForSession':
        decision = 'acceptForSession';
        break;
      case 'amend':
        decision = amend ? { acceptWithExecpolicyAmendment: { execpolicy_amendment: amend } } : 'accept';
        break;
      case 'decline':
        decision = 'decline';
        break;
      default:
        decision = 'cancel';
    }
    this.afterDecision(id, decision !== 'decline' && decision !== 'cancel');
    return { decision };
  }

  private async approveFileChange(p: FileChangeRequestApprovalParams, signal: AbortSignal) {
    const id = `${p.turnId}:${p.itemId}`;
    const item = this.gate(id, { name: 'apply_patch', kind: 'edit', title: 'Edit files', detail: {} });
    this.rt.update({ activity: 'Waiting for approval' });
    // Its whole scope: the files of the change as Codex sent them (a moved one by both ends, whether or
    // not its lines change: `changeScope`) and the folder a session grant reaches. An approval that came
    // before its change does not know the files yet: desktop only.
    const diff = item.result?.diff;
    const files = changeScope(item.input);
    const scope = compactScope({
      roots: p.grantRoot ? [p.grantRoot] : [],
      files: files ?? [],
      ...(files?.length ? {} : { unknown: true as const }),
    })!;
    const answer = await this.rt.requestPermission(
      {
        itemId: id,
        toolName: 'apply_patch',
        kind: item.kind,
        title: `${item.title}?`,
        description: item.detail.path,
        detail: item.detail,
        diff,
        reason: withScope(p.reason, scope),
        scope,
        options: [
          { id: 'accept', label: 'Allow once', tone: 'allow' },
          { id: 'acceptForSession', label: 'Allow edits for this session', tone: 'always' },
          { id: 'decline', label: 'Decline', hint: 'Codex continues without this change', tone: 'deny' },
          { id: 'cancel', label: 'Decline and stop', hint: 'Ends the turn', tone: 'deny' },
        ],
        allowFeedback: false,
      },
      signal,
    );
    const map: Record<string, FileChangeApprovalDecision> = { accept: 'accept', acceptForSession: 'acceptForSession', decline: 'decline' };
    const decision: FileChangeApprovalDecision = (answer && map[answer.optionId]) || 'cancel';
    this.afterDecision(id, decision === 'accept' || decision === 'acceptForSession');
    return { decision };
  }

  private async approvePermissions(p: PermissionsRequestApprovalParams, signal: AbortSignal): Promise<PermissionsRequestApprovalResponse> {
    // Everything it grants (it is granted whole): network, then each path to write and to read, one per
    // line. A part Sable cannot name (another kind of access) leaves it to the desktop.
    const fsys = p.permissions?.fileSystem;
    const net = p.permissions?.network;
    const named = (o: object | null | undefined, keys: string[]) => !!o && Object.entries(o).some(([k, v]) => !keys.includes(k) && v !== null && v !== undefined && v !== false && !(Array.isArray(v) && !v.length));
    const scope: PermissionScope = compactScope({
      hosts: net?.enabled ? ['*'] : [],
      write: fsys?.write ?? [],
      read: fsys?.read ?? [],
      ...(named(fsys, ['read', 'write']) || named(net, ['enabled']) ? { unknown: true as const } : {}),
    }) ?? { unknown: true };
    this.rt.update({ activity: 'Waiting for approval' });
    const answer = await this.rt.requestPermission(
      {
        toolName: 'permissions',
        kind: 'other',
        title: 'Grant additional permissions?',
        description: withScope(undefined, scope) ?? 'Codex asked for more sandbox access',
        detail: { cwd: p.cwd },
        reason: p.reason ?? undefined,
        scope,
        options: [
          { id: 'turn', label: 'Allow for this turn', tone: 'allow' },
          { id: 'session', label: 'Allow for this session', tone: 'always' },
          { id: 'deny', label: 'Decline', tone: 'deny' },
        ],
        allowFeedback: false,
      },
      signal,
    );
    if (this.rt.turnActive) this.rt.update({ activity: 'Thinking' });
    if (answer?.optionId === 'turn' || answer?.optionId === 'session') {
      const granted: PermissionsRequestApprovalResponse['permissions'] = {};
      if (p.permissions?.network) granted.network = p.permissions.network;
      if (p.permissions?.fileSystem) granted.fileSystem = p.permissions.fileSystem;
      return { permissions: granted, scope: answer.optionId };
    }
    return { permissions: {}, scope: 'turn' };
  }

  private async askUser(p: ToolRequestUserInputParams, signal: AbortSignal): Promise<ToolRequestUserInputResponse> {
    const questions: Question[] = (p.questions ?? []).map((q) => ({
      question: q.question,
      header: q.header || undefined,
      multiSelect: false,
      options: (q.options ?? []).map((o) => ({ label: o.label, description: o.description || undefined })),
    }));
    const answers = await this.rt.ask(questions, `${p.turnId}:${p.itemId}`, signal);
    const out: ToolRequestUserInputResponse = { answers: {} };
    for (const q of p.questions ?? []) out.answers[q.id] = { answers: answers?.[q.question] ?? answers?.[q.id] ?? [] };
    return out;
  }

  private async legacyExec(p: ExecCommandApprovalParams, signal: AbortSignal): Promise<{ decision: ReviewDecision }> {
    const command = (p.command ?? []).join(' ');
    const answer = await this.rt.requestPermission(
      {
        toolName: 'shell',
        kind: 'bash',
        title: 'Run this command?',
        description: unwrapCommand(command),
        detail: { command: unwrapCommand(command), cwd: p.cwd },
        reason: p.reason ?? undefined,
        options: [
          { id: 'approved', label: 'Allow once', tone: 'allow' },
          { id: 'approved_for_session', label: 'Allow for this session', tone: 'always' },
          { id: 'denied', label: 'Decline', tone: 'deny' },
        ],
        allowFeedback: true,
      },
      signal,
    );
    if (answer?.optionId === 'approved' || answer?.optionId === 'approved_for_session') return { decision: answer.optionId };
    if (answer?.optionId === 'denied') return { decision: { denied: { rejection: answer.message || 'The user declined this command.' } } };
    return { decision: 'abort' };
  }

  private async legacyPatch(p: ApplyPatchApprovalParams, signal: AbortSignal): Promise<{ decision: ReviewDecision }> {
    // Each file by both ends when the patch moves it, and the folder a session grant reaches.
    const moved = (c: unknown): string | undefined => {
      const o = c && typeof c === 'object' ? (c as Record<string, unknown>) : {};
      const u = o.update && typeof o.update === 'object' ? (o.update as Record<string, unknown>) : o;
      const to = u.move_path ?? u.movePath;
      return typeof to === 'string' && to ? to : undefined;
    };
    const changes = Object.entries(p.fileChanges ?? {}).map(([from, c]) => {
      const to = moved(c);
      return to && to !== from ? { path: to, from } : { path: from };
    });
    const files = changes.map((f) => f.path);
    const scope = compactScope({ roots: p.grantRoot ? [p.grantRoot] : [], files: changes, ...(changes.length ? {} : { unknown: true as const }) })!;
    const answer = await this.rt.requestPermission(
      {
        toolName: 'apply_patch',
        kind: 'edit',
        title: files.length === 1 ? `Edit ${path.basename(files[0])}?` : `Edit ${files.length} files?`,
        description: changes.map(fileLine).join('\n'),
        detail: { path: files[0] },
        reason: withScope(p.reason, scope),
        scope,
        options: [
          { id: 'approved', label: 'Allow once', tone: 'allow' },
          { id: 'approved_for_session', label: 'Allow for this session', tone: 'always' },
          { id: 'denied', label: 'Decline', tone: 'deny' },
        ],
        allowFeedback: true,
      },
      signal,
    );
    if (answer?.optionId === 'approved' || answer?.optionId === 'approved_for_session') return { decision: answer.optionId };
    if (answer?.optionId === 'denied') return { decision: { denied: { rejection: answer.message || 'The user declined this change.' } } };
    return { decision: 'abort' };
  }
}

/** A Codex error that refuses the sign-in (`unauthorized`, a refresh token spent or refused). */
export function codexSignInRefused(info: unknown, message: string): boolean {
  if (info === 'unauthorized') return true;
  return /refresh token (?:was already used|could not be refreshed|has expired|is invalid)|access token could not be refreshed|refresh_token_reused|log ?in again|sign in again|401 Unauthorized/i.test(message);
}
