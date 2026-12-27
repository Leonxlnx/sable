import type {
  UserItem,
  Capabilities,
  ContextBreakdown,
  Effort,
  HistoryEntry,
  McpServerInfo,
  ProviderId,
  ProviderInfo,
  RateLimit,
  BridgeEvent,
  SessionOptions,
  AppSettings,
  ResetOutcome,
} from '../../shared/protocol';
import type { SessionRuntime } from '../core/runtime';
import type { AgentCall } from './agent-tool';
import type { ProfileAccess } from '../services/profile';
import type { TitlePrompt } from '../core/titles';
import type { SelfTool } from './self-tool';
import type { DiskTool } from './disk-tool';

/** The account a provider instance serves. One instance exists per (provider, account) in use. */
export interface AccountContext {
  id: string;
  /**
   * The account's own config folder, managed by Sable. Absent for the built-in default
   * account, which uses the CLI's own config exactly as before.
   */
  dir?: string;
}

export interface ProviderContext {
  journal?: import('../core/auth-journal').AuthJournal;
  closing?: () => boolean;
  dormant?: (provider: ProviderId) => boolean;
  /** Events from this instance; the app tags auth and limit events with the account id. */
  emit: (event: BridgeEvent) => void;
  log: (...args: unknown[]) => void;
  /** Absent means the built-in default account. */
  account?: AccountContext;
  /** The app's current settings (read when an agent process starts). Absent in bare tests. */
  settings?: () => AppSettings;
  /** Agents a session can hand work to as sub-agents (installed and signed in, as last known); read when an agent process starts. */
  otherAgents?: () => ProviderId[];
  /** The user's profile: its prompt text and the remember_about_user tool (see services/profile.ts). Absent in bare tests. */
  profile?: () => ProfileAccess;
  /** The Customize chat's brief (`services/custom.ts`), appended to the prompt of a session with `SessionMeta.custom` only. */
  customBrief?: () => string;
  /** The Disk cleaner's brief (`services/disk.ts`), appended to the prompt of a session with `SessionMeta.disk` only. */
  diskBrief?: () => string;
  /** `disk_scan` / `disk_propose` for `rt` (`disk-tool.ts`): only in the Disk cleaner chat; reads and proposes, never moves. */
  diskTool?: (rt: SessionRuntime, tool: DiskTool, args: unknown) => Promise<{ ok: boolean; text: string }>;
  /** Runs a sub-agent of another agent for `rt`, nested under the tool step `itemId` (see `agent-tool.ts`). */
  runAgent?: (rt: SessionRuntime, call: AgentCall, itemId: string | undefined, signal?: AbortSignal) => Promise<{ ok: boolean; text: string }>;
  /** `track_work` for `rt`: a process the agent started outside its tools, watched from now on (see `track-tool.ts`, `core/track.ts`). `itemId`: the call's own step. */
  trackWork?: (rt: SessionRuntime, args: unknown, itemId: string | undefined) => { ok: boolean; text: string };
  /** `usage_limits` for `rt`: the plan windows of its account and the agent's other accounts, from the reading Sable holds (see `limits-tool.ts`). */
  usageLimits?: (rt: SessionRuntime) => Promise<{ ok: boolean; text: string }>;
  /** Sable's own tools for `rt` (`sable_read`, `sable_chats`, `sable_accounts`, `sable_app`; see `self-tool.ts`, `core/self-control.ts`). `itemId`: the call's own step. */
  selfControl?: (rt: SessionRuntime, tool: SelfTool, args: unknown, itemId: string | undefined, signal?: AbortSignal) => Promise<{ ok: boolean; text: string }>;
  /** A window of the desktop shows this chat now (`app.onScreen`). Absent in bare tests: taken as shown. */
  onScreen?: (sessionId: string) => boolean;
}

/** How a message goes to the agent (`ProviderSession.send`). */
export interface SendOptions {
  /** Start of the unmodified card text in Sable's composed prompt (used for transcript block boundaries). */
  personalOffset?: number;
  /** The person explicitly interrupted work to have this message answered. */
  steerNow?: boolean;
  /** The input is the person's own message (not Sable's: a report, a lost-work wake, an `/until` round). */
  personal?: boolean;
  /** A delegate reported to the parent. This input belongs to Sable. */
  delegateReport?: boolean;
  /** Throws when the sender may no longer act: asked right before the message goes. */
  check?: () => void;
  /** Synchronous durable transition immediately before offering this report to the native transport. */
  issueReport?: () => void;
  /** Called once when the agent confirms delivery of this specific input. */
  taken?: () => void;
  /** A legacy result ended the input without enough evidence to retry it safely. */
  uncertain?: () => void;
  /** Release this send's reserved handover when delivery is abandoned. Idempotent. */
  release?: (unissued?: true) => void;
}

/** A live connection between one SessionRuntime and the provider's agent process. */
export interface ProviderSession {
  /**
   * Delivers a user message. A personal timeline card starts queued. The adapter marks it
   * sent when the provider confirms the input
   * (`rt.taken`). A `steered` item goes to the running agent now, to be taken at its next step.
   * `opts.check`: called right before the message goes to the agent (after any wait of the adapter's
   * own, as Codex loading its thread); it throws when the sender may no longer act (a phone removed
   * meanwhile), and then nothing goes and `send` rejects with that error.
   */
  send(item: UserItem, opts?: SendOptions): Promise<void>;
  /** Recheck held input and deferred process changes when the last delegate releases its handle. */
  delegateEnded?(): void;
  /** Native thread identifier before a report becomes this handle's first input. */
  delegateDestination?(): string | undefined;
  /** Latest native message preceding this report, to identify a partial transcript on restart. */
  delegateCheckpoint?(): string | undefined;
  /** Delegated native work can continue after its root turn ends. */
  waitForReceivers?(): Promise<void> | undefined;
  interruptReceivers?(): Promise<void>;
  terminateDelegate?(): Promise<void>;
  /** Recall still-unread steers from the provider queue. Only confirmed withdrawals may be sent again. */
  recallSteers?(itemId: string, check: () => void, signal?: AbortSignal, automatic?: boolean): Promise<string[]>;
  interruptSteer?(signal: AbortSignal): Promise<void>;
  /** The steps a waiting message waits on go on in the background, so the agent reads the message at once and nothing is cut. False when none of them can. */
  makeWay?(signal: AbortSignal): Promise<boolean>;
  wasWithdrawn?(itemId: string): boolean;
  stillQueued?(uuid: string): boolean;
  interrupt(): Promise<void>;
  /**
   * Stops one piece of work by its step and nothing else (`session.stopAgent`): a sub-agent or
   * workflow, a background command or monitor. True once the agent confirmed the stop (or nothing of
   * it runs here any more), false when it did not; the turn and every other task go on. Bounded.
   * Absent: this agent cannot stop one piece of its work.
   */
  stopWork?(itemId: string): Promise<boolean>;
  /** A window began or stopped showing this chat (`app.onScreen`). */
  screenChanged?(): void;
  setModel(model: string): Promise<void>;
  setEffort(effort: Effort): Promise<void>;
  setMode(mode: string): Promise<void>;
  setFast?(fast: boolean): Promise<void>;
  /** The session's speed (`rt.meta.speed` already holds it): `standard` or a `SpeedInfo` id of its model. */
  setSpeed?(speed: string): Promise<void>;
  /** Claude Code ultracode on or off (`rt.meta.ultracode` already holds it). */
  setUltracode?(on: boolean): Promise<void>;
  rewind?(itemId: string, restoreFiles: boolean): Promise<{ ok: boolean; message?: string }>;
  /**
   * The agent's own fork at the end of the turn holding `itemId`: the new provider session id
   * (resumable), or null when it cannot (Sable then starts from a summary). The source stays as it is.
   */
  fork?(itemId: string): Promise<string | null>;
  context?(): Promise<ContextBreakdown | null>;
  mcp?(): Promise<McpServerInfo[]>;
  /**
   * Applies changed capabilities (`rt.meta.options` already holds them). Options that need a
   * new agent process restart it when idle and wait for the turn to end otherwise.
   */
  setOptions?(options: SessionOptions): Promise<void>;
  /** Releases the agent process. The session can be re-opened (resumed) later. */
  close(reason?: 'move' | 'switch' | 'limit' | 'close' | 'quit'): Promise<void>;
  /**
   * What still runs in the agent's process, as the agent says it: a turn (one Sable began or one the
   * agent began by itself), background sub-agents, background commands and monitors (ambient tasks are
   * nobody's work and never counted), when the oldest of those commands began, and when a wake-up
   * the agent scheduled is due (only when it can be read for certain). Absent: nothing is known
   * (treat as none). Move guards include serving tasks. An update reads only working commands.
   */
  liveWork?(purpose?: 'move' | 'update' | 'wake'): { turn: boolean; agents: number; commands: number; oldestCommandAt?: number; newestCommandAt?: number; wakeAt?: number; notificationUntil?: number };
  /**
   * Resolves when the agent's process has exited after `close()`; rejects when it has not within the
   * provider's bound (then its transcript may still be written).
   */
  exited?(): Promise<void>;
}

export interface DelegateReceipts {
  ids: Set<string>;
  /** An active native turn can still be committing an issued input. */
  settled: boolean;
}

export interface Provider {
  readonly id: ProviderId;
  readonly name: string;
  /** A dedicated process when its lifetime must be independent of other chats. */
  forDelegate?(): Provider;
  terminateOpeningDelegate?(): Promise<void>;
  delegateReceipts?(session: string, cwd: string, after: string | undefined, wanted: import('../core/delegate-result').WantedReceipts, signal?: AbortSignal): Promise<DelegateReceipts>;
  info(force?: boolean): Promise<ProviderInfo>;
  login(): Promise<void>;
  cancelLogin(): Promise<void>;
  /** A code the browser showed instead of returning to the app ("code#state"): finishes the sign-in in progress. */
  submitLoginCode?(code: string): Promise<void>;
  logout(): Promise<void>;
  /** Capabilities before a session exists (used by the home composer). */
  caps(cwd?: string): Promise<Capabilities>;
  /** Personal inputs already recorded in the native transcript, matched by their issued UUID. */
  steerReceipts?(session: string, cwd: string, issued: Set<string>): Promise<string[]>;
  /**
   * Plan limits. Emits `limits.updated` with `meta` when it actually read them; returns the last
   * known ones otherwise. `force`: the user asked (the agent may start a short process to read them).
   * `'fresh'`: as `force`, past the agent's own throttles: a reading taken after this call began (a
   * reset's reading after its dialog closed).
   */
  limits(force?: boolean | 'fresh'): Promise<RateLimit[]>;
  /**
   * Spends one of the account's reset credits (only on the user's confirmed click), then reads
   * the limits again. Present only for agents that report resets. `key` makes a retry idempotent.
   */
  useReset?(key: string): Promise<ResetOutcome>;
  /**
   * How to open this account's own agent straight into its limit reset dialog, for a console window
   * of its own (`core/reset-console.ts`): the program, its arguments, and the environment the agent
   * runs with for this account; `line`, the same for a person to type in a terminal. Present only for
   * agents whose resets Sable cannot spend itself.
   */
  limitResetCommand?(): { bin: string; args: string[]; env: NodeJS.ProcessEnv; line: string };
  history(cwd?: string, limit?: number): Promise<HistoryEntry[]>;
  /**
   * Binds a runtime to the provider. When `rt.meta.providerSessionId` is set the
   * provider resumes that conversation; if `loadTranscript` is true it must also
   * fill the runtime's timeline from the provider's stored history.
   */
  open(rt: SessionRuntime, opts: { loadTranscript?: boolean; chainFrom?: string }): Promise<ProviderSession>;
  /**
   * Starts an agent process for a session that is about to be created (no prompt is sent, so
   * no tokens). The first session opened with the same choice adopts it. One at a time.
   */
  prewarm?(choice: WarmChoice): Promise<void>;
  /** Stops the warm process, if any. */
  discardWarm?(): Promise<void>;
  /**
   * A chat's title from the agent's smallest model, on this provider's account: one prompt, no
   * tools, nothing kept (core/titles.ts). Resolves to the model's raw answer, or null. `holds`:
   * whether the chat still wants the title, to check right before the prompt goes out.
   */
  quickTitle?(prompt: TitlePrompt, signal: AbortSignal, holds?: () => boolean): Promise<string | null>;
  /** The config folder this account's agent reads and writes (its transcripts live there). */
  configHome?(): string;
  /**
   * Makes a conversation stored under another account of this agent (`fromHome`, that account's
   * `configHome()`) resumable by this one. True when this account can now resume `providerSessionId`.
   */
  adoptConversation?(fromHome: string, providerSessionId: string): Promise<boolean>;
  dispose(): Promise<void>;
}

export interface WarmChoice {
  cwd: string;
  model?: string;
  mode?: string;
  effort?: Effort;
  options?: SessionOptions;
  ultracode?: boolean;
}
