/**
 * The owner (4 Dec, 0.2.66): "wieso alles auf default thinking, sollte nicht passieren, wenn dann
 * high". New chats showed "Opus 5.5 · Default" and ran on the CLI's own default. A chat with no effort
 * of its own now runs at High wherever its model has levels (shared/effort.ts): the bridge gives the
 * chat that level and the agent gets it (Claude Code's `effort` option, Codex's `effort` on
 * turn/start), and the bar names it. The person's own pick wins (the chat's, home's, Settings'). Fake
 * agents only: Claude Code's SDK `query` and Codex's app-server are replaced; no real turns.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Capabilities, Effort, ModelInfo } from '@shared/protocol';
import { DEFAULT_LEVEL, defaultLevel, levelFor, listedModel } from '@shared/effort';
import { App } from '../server/app';
import { ClaudeProvider } from '../server/providers/claude';
import { CodexProvider } from '../server/providers/codex';
import { CodexRpc } from '../server/providers/codex-rpc';

/** Every `query` the Claude Code adapter makes, with its options; each a stream that never ends by itself. */
const sdk = vi.hoisted(() => {
  const calls: { options: Record<string, unknown>; flags: unknown[] }[] = [];
  function fakeQuery(p: { prompt: AsyncIterable<unknown>; options?: Record<string, unknown> }) {
    const call = { options: p.options ?? {}, flags: [] as unknown[] };
    calls.push(call);
    let end!: () => void;
    const ended = new Promise<void>((r) => (end = r));
    void (async () => {
      for await (const _ of p.prompt) {
        /* the messages the adapter writes */
      }
    })();
    const own: Record<string | symbol, unknown> = {
      close: () => end(),
      interrupt: async () => {},
      initializationResult: () => new Promise(() => {}),
      mcpServerStatus: async () => [],
      applyFlagSettings: async (s: unknown) => void call.flags.push(s),
      async *[Symbol.asyncIterator]() {
        await ended;
      },
    };
    // Anything else the adapter asks of a live process answers nothing, at once.
    return new Proxy(own, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' ? async () => undefined : undefined) });
  }
  return { calls, fakeQuery };
});
vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({ ...(await original<object>()), query: (p: never) => sdk.fakeQuery(p) }));

async function until(pred: () => boolean, what: string, ms = 5000) {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

let dir: string;
const cleanups: (() => Promise<void> | void)[] = [];
beforeEach(() => {
  dir = mkdtempSync(path.join(process.env.TEMP ?? process.env.TMP ?? '.', 'effort-default-'));
  vi.stubEnv('SABLE_CLAUDE_BIN', path.join(dir, 'no-claude'));
  sdk.calls.length = 0;
});
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

describe('the default level', () => {
  it('is High where the model has it, else the highest level below it, and none without levels', () => {
    expect(DEFAULT_LEVEL).toBe('high');
    expect(defaultLevel(['low', 'medium', 'high', 'xhigh', 'max'])).toBe('high');
    expect(defaultLevel(['minimal', 'low', 'medium', 'high', 'xhigh'])).toBe('high');
    expect(defaultLevel(['minimal', 'low', 'medium'])).toBe('medium');
    expect(defaultLevel(['xhigh', 'max'])).toBe('xhigh');
    expect(defaultLevel([])).toBeUndefined();
    expect(defaultLevel(undefined)).toBeUndefined();
  });

  it('never replaces a level the person chose that the model offers', () => {
    const opus = { efforts: ['low', 'medium', 'high', 'xhigh', 'max'] as Effort[] };
    expect(levelFor('low', opus)).toBe('low');
    expect(levelFor('max', opus)).toBe('max');
    expect(levelFor(undefined, opus)).toBe('high');
    // A level the model does not offer: its default level.
    expect(levelFor('ultra', opus)).toBe('high');
    expect(levelFor('high', { efforts: undefined })).toBeUndefined();
  });

  it('finds the listed model a chat stands on: its id, the model an alias runs, the default', () => {
    const models: ModelInfo[] = [
      { id: 'default', name: 'Default', resolved: 'claude-opus-5-5', isDefault: true, efforts: ['low', 'high'] },
      { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', efforts: ['low', 'medium', 'high'] },
      { id: 'haiku', name: 'Haiku' },
    ];
    expect(listedModel(models, '')?.id).toBe('default');
    expect(listedModel(models, 'default')?.id).toBe('default');
    expect(listedModel(models, 'claude-opus-5-5')?.id).toBe('default');
    expect(listedModel(models, 'haiku')?.id).toBe('haiku');
    expect(listedModel(models, 'gpt-9')).toBeUndefined();
    expect(listedModel(undefined, 'haiku')).toBeUndefined();
  });

  it('the bar never says "Default" for a model with levels', () => {
    const phrase = readFileSync(path.join(__dirname, '../src/features/composer/Phrase.tsx'), 'utf8');
    expect(phrase).not.toMatch(/'Default'/);
    const choice = readFileSync(path.join(__dirname, '../src/features/composer/choice.ts'), 'utf8');
    expect(choice).toContain('effort = defaultLevel(model.efforts);');
    expect(choice).not.toContain('effort = model.defaultEffort;');
  });
});

// ── Claude Code, through the bridge ──

const CLAUDE_INIT = {
  models: [
    { value: 'default', displayName: 'Default (recommended)', description: 'Opus 5.5', resolvedModel: 'claude-opus-5-5', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] },
    { value: 'sonnet', displayName: 'Sonnet', description: '', resolvedModel: 'claude-sonnet-5-5', supportsEffort: true },
    { value: 'haiku', displayName: 'Haiku', description: 'Haiku 5.5' },
  ],
  commands: [],
  agents: [],
};

function claudeApp() {
  let provider!: ClaudeProvider;
  const app = new App({
    home: path.join(dir, 'home'),
    userHome: dir,
    quiet: true,
    refreshDelays: { caps: 60_000 },
    providers: [
      (ctx) => {
        provider = new ClaudeProvider(ctx);
        Object.assign(provider, {
          cli: async () => ({ code: 0, stdout: '9.9.9' }),
          probe: async () => provider.buildCaps(CLAUDE_INIT, []),
        });
        return provider;
      },
    ],
  });
  cleanups.push(() => app.dispose());
  const cwd = path.join(dir, 'proj');
  mkdirSync(cwd, { recursive: true });
  return { app, cwd, provider: () => provider };
}

/** The options of the chat's own Claude Code process (titles, limits and probes have no `resume` and no permission mode). */
const chatStart = () => sdk.calls.find((c) => 'permissionMode' in c.options);

describe('a new Claude Code chat with no effort chosen', () => {
  it('starts at High, and Claude Code is started with it', async () => {
    const { app, cwd } = claudeApp();
    await app.call('provider.caps', { provider: 'claude', cwd });
    const snap = await app.call('session.create', { provider: 'claude', cwd, mode: 'default', early: true });
    expect(snap.session.effort).toBe('high');
    void app.call('session.send', { sessionId: snap.session.id, text: 'hi' }).catch(() => {});
    await until(() => !!chatStart(), 'the chat\'s process');
    expect(chatStart()!.options.effort).toBe('high');
  });

  it('keeps the person\'s own pick: the chat\'s, then Settings\' default for the agent', async () => {
    const { app, cwd } = claudeApp();
    await app.call('provider.caps', { provider: 'claude', cwd });
    const picked = await app.call('session.create', { provider: 'claude', cwd, mode: 'default', effort: 'max', early: true });
    expect(picked.session.effort).toBe('max');
    await app.call('app.setSettings', { patch: { defaultEfforts: { claude: 'low' } } });
    const set = await app.call('session.create', { provider: 'claude', cwd, mode: 'default', early: true });
    expect(set.session.effort).toBe('low');
    const before = sdk.calls.length;
    void app.call('session.send', { sessionId: set.session.id, text: 'hi' }).catch(() => {});
    const mine = () => sdk.calls.slice(before).find((c) => 'permissionMode' in c.options);
    await until(() => !!mine(), 'the chat\'s process');
    expect(mine()!.options.effort).toBe('low');
  });

  it('gives none to a model without levels', async () => {
    const { app, cwd } = claudeApp();
    await app.call('provider.caps', { provider: 'claude', cwd });
    const snap = await app.call('session.create', { provider: 'claude', cwd, mode: 'default', model: 'haiku', early: true });
    expect(snap.session.effort).toBeUndefined();
    void app.call('session.send', { sessionId: snap.session.id, text: 'hi' }).catch(() => {});
    await until(() => !!chatStart(), 'the chat\'s process');
    expect(chatStart()!.options.effort).toBeUndefined();
  });

  it('gets it once its models are known, and the running agent is told', async () => {
    const { app, cwd, provider } = claudeApp();
    // Nothing known of the account yet: no level to give.
    const snap = await app.call('session.create', { provider: 'claude', cwd, mode: 'default', early: true });
    expect(snap.session.effort).toBeUndefined();
    const rt = app.runtime(snap.session.id);
    void app.call('session.send', { sessionId: rt.id, text: 'hi' }).catch(() => {});
    await until(() => !!chatStart() && !!rt.handle, 'the chat\'s process');
    // The CLI says what it offers (its initialization answer).
    rt.setCaps(provider().buildCaps(CLAUDE_INIT, []) as Capabilities);
    expect(rt.meta.effort).toBe('high');
    await until(() => chatStart()!.flags.some((f) => (f as { effortLevel?: string }).effortLevel === 'high'), 'the effort told to Claude Code');
  });
});

// ── Codex, through the bridge ──

async function codexApp() {
  const home = path.join(dir, 'home');
  const cwd = path.join(dir, 'proj');
  mkdirSync(cwd, { recursive: true });
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  let threads = 0;
  const rpc = {
    request: async (method: string, params: Record<string, unknown>, _timeout?: number, written?: () => void) => {
      calls.push({ method, params });
      written?.();
      // Codex's own default for the thread: medium.
      if (method === 'thread/start') return { thread: { id: `th${++threads}`, model: 'gpt-x', reasoningEffort: 'medium' }, model: 'gpt-x', reasoningEffort: 'medium' };
      if (method === 'thread/resume') return { thread: { id: String(params.threadId), model: 'gpt-x', reasoningEffort: 'medium' }, model: 'gpt-x', reasoningEffort: 'medium' };
      if (method === 'turn/start') return { turn: { id: `turn${threads}` } };
      if (method === 'account/read') return { account: { type: 'apiKey' }, requiresOpenaiAuth: true };
      return {};
    },
  };
  const starts = vi.spyOn(CodexRpc, 'start').mockImplementation(async () => ({ ...rpc, alive: true, close: async () => {} }) as unknown as CodexRpc);
  cleanups.push(() => starts.mockRestore());
  const caps: Capabilities = {
    models: [
      { id: 'gpt-x', name: 'GPT X', isDefault: true, efforts: ['minimal', 'low', 'medium', 'high', 'xhigh'], defaultEffort: 'medium' },
      { id: 'gpt-x-mini', name: 'GPT X Mini', efforts: ['low', 'medium'], defaultEffort: 'low' },
    ],
    modes: [],
    commands: [],
    skills: [],
    agents: [],
    mcpServers: [],
    tools: [],
    skillTrigger: '$',
    features: { steer: true, compact: true },
  } as unknown as Capabilities;
  const app = new App({
    home,
    userHome: dir,
    quiet: true,
    providers: [
      (ctx) => {
        const p = new CodexProvider(ctx);
        const anyP = p as unknown as Record<string, unknown>;
        anyP.version = async () => ({ installed: true, version: '1' });
        anyP.caps = async () => caps;
        return p;
      },
    ],
  });
  cleanups.push(() => app.dispose());
  return { app, cwd, calls };
}

describe('a new Codex chat with no effort chosen', () => {
  it('runs at High, not Codex\'s own medium, and each turn says so', async () => {
    const { app, cwd, calls } = await codexApp();
    await app.call('provider.caps', { provider: 'codex', cwd });
    const snap = await app.call('session.create', { provider: 'codex', cwd, mode: 'default', model: 'gpt-x' });
    expect(snap.session.effort).toBe('high');
    await app.call('session.send', { sessionId: snap.session.id, text: 'hi' });
    await until(() => calls.some((c) => c.method === 'turn/start'), 'the turn');
    expect(calls.find((c) => c.method === 'turn/start')!.params.effort).toBe('high');
    // The thread's own default never replaced the chat's level.
    expect(app.runtime(snap.session.id).meta.effort).toBe('high');
  });

  it('a model whose levels stop below High runs at its highest', async () => {
    const { app, cwd, calls } = await codexApp();
    await app.call('provider.caps', { provider: 'codex', cwd });
    const snap = await app.call('session.create', { provider: 'codex', cwd, mode: 'default', model: 'gpt-x-mini' });
    expect(snap.session.effort).toBe('medium');
    await app.call('session.send', { sessionId: snap.session.id, text: 'hi' });
    await until(() => calls.some((c) => c.method === 'turn/start'), 'the turn');
    expect(calls.find((c) => c.method === 'turn/start')!.params.effort).toBe('medium');
  });

  it('keeps the level the person chose', async () => {
    const { app, cwd, calls } = await codexApp();
    await app.call('provider.caps', { provider: 'codex', cwd });
    const snap = await app.call('session.create', { provider: 'codex', cwd, mode: 'default', model: 'gpt-x', effort: 'low' });
    await app.call('session.send', { sessionId: snap.session.id, text: 'hi' });
    await until(() => calls.some((c) => c.method === 'turn/start'), 'the turn');
    expect(calls.find((c) => c.method === 'turn/start')!.params.effort).toBe('low');
  });
});
