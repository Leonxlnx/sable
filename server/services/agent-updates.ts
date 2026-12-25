import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { lstat, mkdir, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import type { App } from '../app';
import type { AgentUpdate, ModelInfo, ProviderId } from '../../shared/protocol';
import { gptName } from '../../shared/model-name';
import { findProgram } from '../util/which';
import { CodexProvider } from '../providers/codex';
import { ClaudeProvider, claudeIn, ownClaudeInUse, useOwnClaude } from '../providers/claude';
import { ownCodexInUse, resolveCodexCommand, useOwnCodex, vendorIn } from '../providers/codex-rpc';
import { newer } from './update';

/**
 * Codex kept current (the owner, 13 Dec: a new Codex model "sollte eigentlich automatisch" in the model
 * menu; an old CLI never lists it). Sable keeps ITS OWN copy of a newer Codex and touches nothing of
 * the person's: no global install, no admin rights, no file a running codex.exe holds, no process
 * closed.
 *
 * It looks 2 minutes after start, then every 6 hours, and on "Check now" in Settings › About: the
 * version new processes start with (Sable's copy, else the person's own CLI) against npm's latest
 * (a GET of the registry, 10 s, no credentials; a strict x.y.z). A newer one is installed with
 * `npm install --prefix <data>/agents/codex/<temp> @openai/codex@<version>` (10 minutes at most, npm
 * as `node npm-cli.js` beside the trusted `node`, no shell, no install scripts), its own binary must
 * answer `--version` with that version, and only then is the folder renamed to `<version>` and the
 * copy recorded as current (`useOwnCodex`): every NEW Codex process starts from it (codex-rpc.ts
 * `resolveCodexCommand`). Running processes keep their binary and move to the new one when they start
 * again by Sable's own rules (an idle close, an account move, a restart). An account with no process
 * reads its models again at once with the new binary; one whose process runs keeps its list until
 * that process starts again. Only the newest copy is kept (a copy is about 470 MB on Windows), and the one a
 * running process still uses; older ones and unfinished temp folders go
 * (plain folders, never through a link; one a running process still holds stays until a later look).
 * A failed fetch keeps the binary in use and says why; the next try comes in 6 hours. Nothing happens
 * while Sable quits or installs its own update. Dev, standalone and test bridges report
 * `unsupported` and never ask the network (`SABLE_NO_AGENT_UPDATES=1` keeps it so in any run).
 *
 * Claude Code the same way (the owner, 21 Dec, after Opus 5.6 and Sonnet 5.6 came out and the app's own
 * Claude Code 2.1.325 knew neither): the version to beat is the copy the desktop app ships
 * (SABLE_CLAUDE_BIN), never the person's own `claude`. npm's latest `@anthropic-ai/claude-agent-sdk`
 * names the Claude Code it carries (`claudeCodeVersion`); its platform package
 * (`@anthropic-ai/claude-agent-sdk-<platform>-<arch>`, the binary alone, about 370 MB on Windows) is
 * installed the same way into `<data>/agents/claude/<temp>` and must answer `--version` (run on an
 * empty config folder: nothing of an account is read) with that version before it becomes
 * `<data>/agents/claude/<x.y.z>` and every new Claude Code process starts from it (`useOwnClaude`,
 * `claudeBinary()`). A Sable update that ships a version as new or newer retires the copy.
 */

/** Soon after start, so a newer copy is there before the person opens a Codex chat (fetching it took 31 s on a 0.177.4). */
export const FIRST_LOOK_MS = 20_000;
export const EVERY_MS = 6 * 3600_000;
export const FETCH_MS = 10 * 60_000;
const REGISTRY = 'https://registry.npmjs.org/@openai%2fcodex/latest';
const PACKAGE = '@openai/codex';
/** A version Sable fetches and names a folder after: plain x.y.z, nothing else. */
export const STRICT_SEMVER = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const TEMP = /^\.tmp-(.+)$/;

// ── Sable's own copies: <root>/<x.y.z>/ (an npm --prefix install), <root>/.tmp-<x.y.z>-<random>/ while one is fetched ──

export interface Copy {
  version: string;
  prefix: string;
  exe: string;
}

/** The copies under `root` that are whole (named x.y.z, a native binary in place), newest first. */
export function copiesIn(root: string, exeIn: (prefix: string) => string | null | undefined = vendorIn): Copy[] {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return [];
  }
  const out: Copy[] = [];
  for (const name of names) {
    if (!STRICT_SEMVER.test(name)) continue;
    const prefix = path.join(root, name);
    const exe = exeIn(prefix);
    if (exe) out.push({ version: name, prefix, exe });
  }
  return out.sort((a, b) => (newer(a.version, b.version) ? -1 : newer(b.version, a.version) ? 1 : 0));
}

/** npm as `node npm-cli.js` beside the node on the trusted PATH (no shell, no .cmd): undefined where it is not there. */
export function findNpm(): { node: string; cli: string } | undefined {
  const node = findProgram('node');
  if (!node) return undefined;
  const dir = path.dirname(node);
  const cli = [path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'), path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')].find((f) => existsSync(f));
  return cli ? { node, cli } : undefined;
}

function run(file: string, args: string[], ms: number): Promise<{ ok: boolean; output: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: ms, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err && (err as NodeJS.ErrnoException).code ? String((err as NodeJS.ErrnoException).code) : '';
      const output = `${stdout ?? ''}\n${stderr ?? ''}\n${code}`.split('\n').filter((l) => l.trim()).slice(-20).join('\n');
      resolve({ ok: !err, output, timedOut: !!err?.killed });
    });
  });
}

/** Why a fetch failed, in a plain sentence. */
export function failure(output: string, timedOut = false): string {
  if (timedOut) return 'npm took longer than 10 minutes.';
  if (/\b(ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENETUNREACH)\b/i.test(output)) return 'npm could not be reached.';
  if (/\bENOSPC\b/i.test(output)) return 'The disk is full.';
  const line = output.split('\n').map((l) => l.replace(/^npm (ERR!|error)\s*/i, '').trim()).find((l) => l && !/^(code|errno|syscall|path|A complete log)\b/i.test(l));
  return line ? `npm: ${line.slice(0, 120)}` : 'npm did not finish.';
}

const removeTree = (dir: string) => rm(dir, { recursive: true, force: true, maxRetries: 0 }).then(() => true, () => false);

/**
 * Fetches `version` into a fresh folder under `root`: a temp folder renamed into place only once its
 * own binary answers `--version` with that version. Anything else leaves nothing behind.
 */
export async function fetchCopy(
  root: string,
  version: string,
  deps: {
    npm: { node: string; cli: string } | undefined; versionOf: (exe: string) => Promise<string | undefined>; timeoutMs?: number; started?: (temp: string) => void;
    /** What npm installs (default `@openai/codex@<version>`), where the binary lies in it, and the agent's name for errors. */
    spec?: string; exeIn?: (prefix: string) => string | null | undefined; agent?: string;
  },
): Promise<{ ok: true; copy: Copy } | { ok: false; error: string }> {
  if (!STRICT_SEMVER.test(version)) return { ok: false, error: 'npm named no plain version.' };
  if (!deps.npm) return { ok: false, error: 'npm was not found.' };
  const exeIn = deps.exeIn ?? vendorIn;
  const final = path.join(root, version);
  const have = copiesIn(root, exeIn).find((c) => c.version === version);
  if (have) return { ok: true, copy: have };
  const temp = path.join(root, `.tmp-${version}-${randomBytes(4).toString('hex')}`);
  try {
    await mkdir(temp, { recursive: true });
  } catch (err) {
    return { ok: false, error: `The folder for it could not be made (${(err as NodeJS.ErrnoException).code ?? 'error'}).` };
  }
  deps.started?.(temp);
  const fail = async (error: string) => {
    await removeTree(temp);
    return { ok: false as const, error };
  };
  const npm = await run(deps.npm.node, [deps.npm.cli, 'install', '--prefix', temp, deps.spec ?? `${PACKAGE}@${version}`, '--no-audit', '--no-fund', '--ignore-scripts', '--loglevel=error'], deps.timeoutMs ?? FETCH_MS);
  if (!npm.ok) return fail(failure(npm.output, npm.timedOut));
  const exe = exeIn(temp);
  if (!exe) return fail(`The download has no ${deps.agent ?? 'Codex'} for this computer.`);
  if ((await deps.versionOf(exe).catch(() => undefined)) !== version) return fail('The new version did not start.');
  try {
    // A folder of that name that is no whole copy (a crash between npm and here) is ours to replace; a link never is.
    const there = await lstat(final).catch(() => null);
    if (there?.isSymbolicLink()) return fail('The new version could not be put in place.');
    if (there) await removeTree(final);
    await rename(temp, final);
  } catch {
    return fail('The new version could not be put in place.');
  }
  const placed = exeIn(final);
  return placed ? { ok: true, copy: { version, prefix: final, exe: placed } } : fail('The new version could not be put in place.');
}

/**
 * Keeps the newest `keep` copies and the one in use; removes older copies and unfinished temp folders
 * (but `busy`, the one being fetched). Plain folders only: a link (junctions read as links) is never
 * followed or removed, and `rm` removes a link found inside without following it. A folder a running
 * process still holds fails to go and stays for a later look. How many went.
 */
export async function prune(root: string, inUse: string | undefined, keep = 1, busy?: string, exeIn: (prefix: string) => string | null | undefined = vendorIn): Promise<number> {
  let names: string[];
  try {
    names = await readdir(root);
  } catch {
    return 0;
  }
  const kept = new Set(copiesIn(root, exeIn).slice(0, keep).map((c) => c.version));
  if (inUse) kept.add(inUse);
  let gone = 0;
  for (const name of names) {
    const at = path.join(root, name);
    const old = STRICT_SEMVER.test(name) && !kept.has(name);
    const temp = TEMP.test(name) && at !== busy;
    if (!old && !temp) continue;
    const st = await lstat(at).catch(() => null);
    if (!st || st.isSymbolicLink() || !st.isDirectory()) continue;
    if (await removeTree(at)) gone++;
  }
  return gone;
}

/**
 * The name a model row stands as: its own when it carries a version, else the versioned name its
 * description leads with (Claude Code's alias rows: 'opus' says "Opus 5.6 · For complex work …").
 */
export function shownName(m: ModelInfo): string {
  if (/\d/.test(m.name)) return gptName(m.name);
  const head = m.description?.split(' · ')[0]?.trim();
  return head && /\d/.test(head) && head.length <= 40 ? head : m.name;
}

/**
 * The toast once a copy is in place: the version, and the newest model it brought that the menu lists
 * (a new row, or an alias row that now runs a model it did not: 'opus' from Opus 5.5 to Opus 5.6).
 */
export function updatedWords(agent: string, version: string, before: ModelInfo[], after: ModelInfo[]): string {
  const had = new Set(before.map(shownName));
  const fresh = after.filter((m) => !had.has(shownName(m)) && m.picker !== false);
  const lead = fresh.find((m) => m.isDefault) ?? fresh[0];
  return `${agent} updated to ${version}${lead ? `. ${shownName(lead)} is in the model menu.` : '.'}`;
}

// ── the updater ──

/** What the updater needs of the world, so its rules can be tested without npm, the registry or a CLI. */
export interface AgentUpdateHost {
  /** The version new processes start with when Sable has no copy of its own (Codex: the person's own CLI; Claude Code: the copy the app ships); undefined when there is none. */
  globalVersion(): Promise<string | undefined>;
  /** Records Sable's copy as the one new processes start from (null: back to the other). */
  useOwn(copy: Copy | null): void;
  /** Sable's copy new processes start from now, if any. */
  ownInUse(): { version: string } | null;
  /** npm's latest version of the package. */
  latest(): Promise<string>;
  /** Fetches a copy of `version` (`fetchCopy`). */
  fetch(version: string, started: (temp: string) => void): Promise<{ ok: true; copy: Copy } | { ok: false; error: string }>;
  /** Sable quits, or installs its own update: nothing starts now. */
  halted(): boolean;
  /** The models every account lists now; `fresh`: read again by the accounts with no process running. */
  models(fresh: boolean): Promise<ModelInfo[]>;
  /** The agent's info (the version in use) goes to the window again. */
  announce(): void;
  toast(text: string): void;
  /** The automatic updates' switch (`AppSettings.updateAgents`). */
  auto(): boolean;
}

export class AgentUpdater {
  state: AgentUpdate;
  private timer?: NodeJS.Timeout;
  private running?: Promise<AgentUpdate>;
  private disposed = false;
  /** The temp folder of a fetch under way (never pruned). */
  private fetching?: string;

  constructor(
    readonly provider: ProviderId,
    private host: AgentUpdateHost,
    private emit: (state: AgentUpdate) => void,
    private opts: { supported: boolean; root: string; firstMs?: number; everyMs?: number; name?: string; exeIn?: (prefix: string) => string | null | undefined },
  ) {
    this.state = { provider, status: opts.supported ? 'idle' : 'unsupported' };
    if (!opts.supported) return;
    // The newest copy on disk is in use from the first process on (the first look checks it against the version it must beat).
    const own = copiesIn(opts.root, opts.exeIn)[0];
    if (own) {
      host.useOwn(own);
      this.state = { ...this.state, current: own.version, source: 'own' };
    }
    this.arm(opts.firstMs ?? FIRST_LOOK_MS);
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
  }

  private set(patch: Partial<AgentUpdate>) {
    const next = { ...this.state, ...patch } as AgentUpdate;
    for (const k of Object.keys(next) as (keyof AgentUpdate)[]) if (next[k] === undefined) delete next[k];
    this.state = next;
    if (!this.disposed) this.emit({ ...next });
  }

  private arm(ms: number) {
    clearTimeout(this.timer);
    if (this.disposed) return;
    this.timer = setTimeout(() => void this.run(false).catch(() => {}), ms);
    this.timer.unref?.();
  }

  /** Looks now and fetches a newer copy. `asked`: the person's "Check now" (also with the switch off). */
  run(asked: boolean): Promise<AgentUpdate> {
    if (this.state.status === 'unsupported' || this.disposed || this.host.halted()) return Promise.resolve(this.state);
    if (!asked && !this.host.auto()) {
      this.arm(this.opts.everyMs ?? EVERY_MS);
      return Promise.resolve(this.state);
    }
    return (this.running ??= this.look().finally(() => (this.running = undefined)));
  }

  private async look(): Promise<AgentUpdate> {
    const every = this.opts.everyMs ?? EVERY_MS;
    const before = this.state.status === 'error' ? 'error' : 'idle';
    this.set({ status: 'checking' });
    let global: string | undefined;
    let latest: string;
    try {
      global = await this.host.globalVersion().catch(() => undefined);
      latest = await this.host.latest();
      if (!STRICT_SEMVER.test(latest)) throw new Error('not a plain version');
    } catch {
      // Offline, or the registry did not answer: the state stays as it was; the next look is the usual one.
      this.set({ status: before });
      this.arm(every);
      return this.state;
    }
    // The person's own CLI (Claude Code: the app's own copy) caught up with or passed Sable's copy: new processes start from that.
    let own = this.host.ownInUse();
    if (own && global && !newer(own.version, global)) {
      this.host.useOwn(null);
      own = null;
      this.host.announce();
    }
    const current = own?.version ?? global;
    const checkedAt = Date.now();
    if (current && !newer(latest, current)) {
      this.set({ status: 'idle', current, source: own ? 'own' : 'global', latest: undefined, error: undefined, retryAt: undefined, checkedAt });
      // None in use: the last copy goes too (its 310 MB lay on the disk unused for good).
      await prune(this.opts.root, own?.version, own ? 1 : 0, this.fetching, this.opts.exeIn);
      this.arm(every);
      return this.state;
    }
    if (this.disposed || this.host.halted()) return this.state;
    this.set({ status: 'getting', current, source: own ? 'own' : current ? 'global' : undefined, latest, error: undefined, retryAt: undefined, checkedAt });
    const models = await this.host.models(false).catch(() => [] as ModelInfo[]);
    const got = await this.host.fetch(latest, (temp) => (this.fetching = temp));
    this.fetching = undefined;
    if (!got.ok) {
      this.set({ status: 'error', error: got.error, retryAt: Date.now() + every });
      this.arm(every);
      return this.state;
    }
    if (this.disposed || this.host.halted()) return this.state;
    // Recorded as current: new processes start from it; running ones keep theirs until they start again.
    this.host.useOwn(got.copy);
    this.set({ status: 'idle', current: got.copy.version, source: 'own', latest: undefined, error: undefined, retryAt: undefined });
    this.host.announce();
    const after = await this.host.models(true).catch(() => [] as ModelInfo[]);
    this.host.toast(updatedWords(this.opts.name ?? 'Codex', got.copy.version, models, after));
    await prune(this.opts.root, got.copy.version, 1, undefined, this.opts.exeIn);
    this.arm(every);
    return this.state;
  }
}

// ── the real world ──

/** The person's own Codex package's version, read from its package.json where npm installed it (no process). */
function globalPackageVersion(): string | undefined {
  const root = resolveCodexCommand(['--version'], undefined, { global: true }).env.CODEX_MANAGED_PACKAGE_ROOT;
  if (!root) return undefined;
  try {
    const v = (JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version?: unknown }).version;
    return typeof v === 'string' ? v : undefined;
  } catch {
    return undefined;
  }
}

export function registerAgentUpdates(app: App, opts: { supported: boolean; root?: string; claudeRoot?: string }) {
  const supported = opts.supported && process.env.SABLE_NO_AGENT_UPDATES !== '1';
  const root = opts.root ?? path.join(app.store.dir, 'agents', 'codex');
  const codex = () => app.agentProviders('codex').filter((p): p is CodexProvider => p instanceof CodexProvider);
  const base = () => app.provider('codex') as CodexProvider;
  const host: AgentUpdateHost = {
    useOwn: (copy) => useOwnCodex(copy),
    ownInUse: () => ownCodexInUse(),
    async globalVersion() {
      const fromPackage = globalPackageVersion();
      if (fromPackage) return fromPackage;
      const cmd = resolveCodexCommand(['--version'], undefined, { global: true });
      return cmd.shell && !findProgram('codex') ? undefined : base().runVersion(cmd);
    },
    async latest() {
      const res = await fetch(REGISTRY, { headers: { accept: 'application/json', 'user-agent': 'Sable' }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`npm answered ${res.status}`);
      const v = (await res.json()) as { version?: unknown };
      if (typeof v.version !== 'string') throw new Error('npm gave no version');
      return v.version;
    },
    fetch: (version, started) =>
      fetchCopy(root, version, {
        npm: findNpm(),
        versionOf: (exe) => base().runVersion({ file: exe, args: ['--version'], shell: false, env: { ...process.env } }),
        started,
      }),
    halted: () => app.quitting || !!app.updates?.installing,
    async models(fresh) {
      if (fresh) {
        for (const p of codex()) p.forgetVersion();
        // Accounts with no process read their models with the new binary now; the others when their process starts again.
        await app.refreshIdleModels('codex', (p) => !(p as CodexProvider).hasProcess());
      }
      return app.agentModels('codex');
    },
    announce: () => {
      for (const p of codex()) p.forgetVersion();
      void app.reannounce('codex');
    },
    toast: (text) => app.emit({ type: 'toast', level: 'success', text }),
    auto: () => app.store.state.settings.updateAgents !== false,
  };
  const updater = new AgentUpdater('codex', host, (state) => app.emit({ type: 'agentUpdate.state', state }), { supported, root, name: 'Codex' });
  const claude = registerClaudeUpdates(app, { supported, root: opts.claudeRoot ?? path.join(app.store.dir, 'agents', 'claude') });
  app.agentUpdates = claude ? [updater, claude] : [updater];
  app.register('agentUpdate.run', ({ provider }) => {
    const u = app.agentUpdates?.find((x) => x.provider === provider);
    if (!u) return { provider, status: 'unsupported' } as AgentUpdate;
    return u.run(true);
  });
  app.onDispose(() => {
    updater.dispose();
    claude?.dispose();
  });
  return updater;
}

const CLAUDE_REGISTRY = 'https://registry.npmjs.org/@anthropic-ai%2fclaude-agent-sdk/latest';
const claudePackage = () => `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`;

/** `claude --version` of `exe` on an empty config folder (no account's files are read): "2.1.354 (Claude Code)" gives "2.1.354". */
export async function claudeVersionOf(exe: string, ms = 30_000): Promise<string | undefined> {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const cfg = await mkdtemp(path.join(tmpdir(), 'sable-claude-version-'));
  try {
    const out = await new Promise<string | undefined>((resolve) => {
      execFile(exe, ['--version'], { windowsHide: true, timeout: ms, maxBuffer: 1 << 20, env: { ...process.env, CLAUDE_CONFIG_DIR: cfg, ANTHROPIC_API_KEY: '' } },
        (err, stdout) => resolve(err ? undefined : String(stdout)));
    });
    const v = out?.trim().split(/\s+/)[0];
    return v && STRICT_SEMVER.test(v) ? v : undefined;
  } finally {
    await removeTree(cfg);
  }
}

/**
 * Claude Code kept current (see the header): only where the app ships its own copy (SABLE_CLAUDE_BIN),
 * for the platform packages npm has (Windows and macOS on x64 and arm64).
 */
function registerClaudeUpdates(app: App, opts: { supported: boolean; root: string }): AgentUpdater | undefined {
  const shipped = process.env.SABLE_CLAUDE_BIN;
  const supported = opts.supported && !!shipped && existsSync(shipped) && ['win32', 'darwin'].includes(process.platform) && ['x64', 'arm64'].includes(process.arch);
  let shippedVersion: Promise<string | undefined> | undefined;
  // npm's latest SDK and the Claude Code it carries, from the last look (what `fetch` installs).
  let sdkFor = new Map<string, string>();
  const host: AgentUpdateHost = {
    useOwn: (copy) => useOwnClaude(copy),
    ownInUse: () => ownClaudeInUse(),
    globalVersion: () => (shippedVersion ??= shipped ? claudeVersionOf(shipped) : Promise.resolve(undefined)),
    async latest() {
      const res = await fetch(CLAUDE_REGISTRY, { headers: { accept: 'application/json', 'user-agent': 'Sable' }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`npm answered ${res.status}`);
      const v = (await res.json()) as { version?: unknown; claudeCodeVersion?: unknown };
      if (typeof v.version !== 'string' || !STRICT_SEMVER.test(v.version) || typeof v.claudeCodeVersion !== 'string') throw new Error('npm gave no version');
      sdkFor = new Map([[v.claudeCodeVersion, v.version]]);
      return v.claudeCodeVersion;
    },
    fetch: (version, started) => {
      const sdk = sdkFor.get(version);
      if (!sdk) return Promise.resolve({ ok: false as const, error: 'npm named no package for it.' });
      return fetchCopy(opts.root, version, { npm: findNpm(), versionOf: (exe) => claudeVersionOf(exe), started, spec: `${claudePackage()}@${sdk}`, exeIn: claudeIn, agent: 'Claude Code' });
    },
    halted: () => app.quitting || !!app.updates?.installing,
    async models(fresh) {
      // Accounts with no process read their models with the new binary now; the others when their process starts again.
      if (fresh) await app.refreshIdleModels('claude', (p) => !(p as ClaudeProvider).hasProcess());
      return app.agentModels('claude');
    },
    announce: () => void app.reannounce('claude'),
    toast: (text) => app.emit({ type: 'toast', level: 'success', text }),
    auto: () => app.store.state.settings.updateAgents !== false,
  };
  if (!supported) return undefined;
  return new AgentUpdater('claude', host, (state) => app.emit({ type: 'agentUpdate.state', state }), { supported, root: opts.root, name: 'Claude Code', exeIn: claudeIn });
}
