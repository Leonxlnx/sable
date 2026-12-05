/**
 * An account's sign-in as every list shows it: "Checking sign-in" only while a status read runs and
 * never past the bounded wait, then "Not signed in" (with Sign in) or signed in. The CLI is a fake:
 * `cli` answers what a signed-out folder, a hanging status, a folder missing its sign-in file or an
 * unreadable answer would; the browser sign-in is the SDK's dialog, mocked. Nothing real is started.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AccountInfo, BridgeEvent, ProviderInfo } from '@shared/protocol';
import { App } from '../server/app';
import { ClaudeProvider } from '../server/providers/claude';
import { DiskCache } from '../server/core/cache';
import { signedOut } from '@/lib/sign-in';

const sdk = vi.hoisted(() => vi.fn());
vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({ ...(await original<object>()), query: sdk }));
vi.mock('node:child_process', async (original) => ({ ...(await original<object>()), spawn: vi.fn(() => ({ unref() {} })) }));

let dir: string;
const apps: App[] = [];
beforeEach(() => {
  dir = mkdtempSync(path.join(process.env.TEMP!, 'signin-state-'));
  vi.stubEnv('SABLE_LOGIN', 'sdk');
  // The desktop shell's path to the real Claude Code is never named here (nothing is started anyway).
  vi.stubEnv('SABLE_CLAUDE_BIN', path.join(dir, 'no-claude'));
  sdk.mockReset();
});
afterEach(async () => {
  vi.useRealTimers();
  for (const app of apps.splice(0)) await app.dispose();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

/** What the fake CLI's `auth status --json` does, per config folder (the default account's is ''). */
type Status = 'out' | 'in' | 'hang' | 'garbled' | 'missing';
const behaviour = new Map<string, Status>();
let statusReads = 0;

function start(opts: { authWait?: number; info?: number } = {}) {
  const events: BridgeEvent[] = [];
  const app = new App({
    home: dir,
    userHome: dir,
    quiet: true,
    refreshDelays: { authWait: opts.authWait ?? 5_000, info: opts.info, signIn: 10 },
    providers: [
      (ctx) => {
        const p = new ClaudeProvider(ctx);
        const home = () => (p as unknown as { configHome(): string | undefined }).configHome() ?? '';
        Object.assign(p, {
          cli: async (reason: string) => {
            if (reason === 'version') return { code: 0, stdout: '9.9.9' };
            statusReads++;
            const how = behaviour.get(path.basename(home())) ?? 'out';
            if (how === 'hang') return new Promise(() => {});
            if (how === 'garbled') return { code: 1, stdout: 'Something went wrong' };
            if (how === 'in') return { code: 0, stdout: '{"loggedIn":true,"authMethod":"claude.ai","email":"someone@example.dev","subscriptionType":"pro"}' };
            // A folder missing its sign-in file answers as a signed-out one does.
            return { code: 1, stdout: '{"loggedIn":false,"authMethod":"none"}' };
          },
        });
        vi.spyOn(p, 'caps').mockResolvedValue(p.buildCaps(undefined, []));
        return p;
      },
    ],
  });
  apps.push(app);
  app.subscribe((e) => events.push(structuredClone(e)));
  return { app, events };
}

async function addAccount(app: App, how: Status) {
  const { account } = await app.call('account.add', { provider: 'claude' });
  behaviour.set(path.basename(account.dir!), how);
  return account;
}

const rowOf = async (app: App, id: string, force = false) => (await app.providerInfo('claude', force ? id : undefined)).accounts!.find((a) => a.id === id)!;

it('reads a signed-out folder, and one missing its sign-in file, as "Not signed in"', async () => {
  const { app } = start();
  const out = await addAccount(app, 'out');
  const missing = await addAccount(app, 'missing');
  for (const id of [out.id, missing.id]) {
    const row = await rowOf(app, id, true);
    expect(row.auth).toMatchObject({ loggedIn: false });
    expect(row.auth.checking || row.auth.unknown).toBeFalsy();
    expect(signedOut(row.auth)).toBe(true);
  }
});

it('a status that hangs reads as not signed in after the bounded wait, never as checking', async () => {
  const { app } = start({ authWait: 200 });
  const hang = await addAccount(app, 'hang');
  const t0 = Date.now();
  const row = await rowOf(app, hang.id, true);
  expect(Date.now() - t0).toBeLessThan(5_000);
  expect(row.auth.checking).toBeUndefined();
  expect(row.auth).toMatchObject({ loggedIn: false, unknown: true });
  expect(signedOut(row.auth)).toBe(true);
});

it('an answer that is neither in nor out reads as not signed in, and is asked again at the next look', async () => {
  const { app } = start();
  const garbled = await addAccount(app, 'garbled');
  // Nothing this run read before (the add asks at once, before the fake knows the folder).
  await new Promise((r) => setTimeout(r, 1_000));
  Object.assign(app.provider('claude', garbled.id), { infoCache: undefined });
  expect((await rowOf(app, garbled.id, true)).auth).toMatchObject({ loggedIn: false, unknown: true });
  // Signed in meanwhile (by hand, in a terminal): the next look says so.
  behaviour.set(path.basename(garbled.dir!), 'in');
  await new Promise((r) => setTimeout(r, 50));
  expect((await rowOf(app, garbled.id, true)).auth).toMatchObject({ loggedIn: true, plan: 'Pro' });
});

it('an account untouched for hours whose saved row said "checking" is read, not kept as checking for ever', async () => {
  const { app } = start({ authWait: 5_000 }); // past the start-up stagger of a first read (up to 800 ms)
  const stale = await addAccount(app, 'out');
  // Hours old and never used in this run: dormant. Its row was saved mid-read (the crash).
  app.store.state.accounts.find((a) => a.id === stale.id)!.createdAt = Date.now() - 5 * 3600_000;
  const info = await app.providerInfo('claude');
  app.cache.set<ProviderInfo>('info:claude', { ...info, accounts: info.accounts!.map((a): AccountInfo => (a.id === stale.id ? { ...a, auth: { loggedIn: false, checking: true } } : a)) });
  // As after a restart: nothing of this run's reads is in memory.
  (app as unknown as { infoCache: Map<string, unknown> }).infoCache.clear();
  const asked = vi.spyOn(app.provider('claude', stale.id), 'info');
  const row = await rowOf(app, stale.id);
  expect(asked).toHaveBeenCalled();
  expect(row.auth).toMatchObject({ loggedIn: false });
  expect(row.auth.checking).toBeUndefined();
  // A dormant row with a real answer keeps it without asking the CLI again.
  app.cache.set<ProviderInfo>('info:claude', await app.providerInfo('claude'));
  asked.mockClear();
  (app as unknown as { infoCache: Map<string, unknown> }).infoCache.clear();
  expect((await rowOf(app, stale.id)).auth).toMatchObject({ loggedIn: false });
  expect(asked).not.toHaveBeenCalled();
});

it('at start-up a saved "checking" row is asked soon and replaced, not left for the slow refresh', async () => {
  const first = start();
  const acc = await addAccount(first.app, 'out');
  const info = await first.app.providerInfo('claude');
  const folder = first.app.store.dir;
  await first.app.dispose();
  apps.splice(apps.indexOf(first.app), 1);
  // What the crash left on disk: the account's row saved while its read was under way.
  const saved = new DiskCache(folder);
  saved.set<ProviderInfo>('info:claude', { ...info, installed: true, accounts: info.accounts!.map((a): AccountInfo => (a.id === acc.id ? { ...a, auth: { loggedIn: false, checking: true } } : a)) });
  await saved.flush();

  // The slow refresh is a minute away; the unread row is asked within a couple of seconds.
  const { app, events } = start({ info: 60_000 });
  const hello = await app.call('app.hello', {});
  expect(hello.providers.find((p) => p.id === 'claude')!.accounts!.find((a) => a.id === acc.id)!.auth.checking).toBe(true);
  await vi.waitFor(
    () => {
      const last = events.findLast((e) => e.type === 'provider.updated' && e.provider.id === 'claude');
      expect(last?.type === 'provider.updated' && last.provider.accounts?.find((a) => a.id === acc.id)?.auth).toMatchObject({ loggedIn: false, method: 'none' });
    },
    { timeout: 5_000, interval: 50 },
  );
});

it('Sign in from a signed-out row runs the account own sign-in, and the row updates when it ends', async () => {
  const { app, events } = start();
  const acc = await addAccount(app, 'out');
  expect(signedOut((await rowOf(app, acc.id, true)).auth)).toBe(true);
  const dialog = {
    claudeAuthenticate: vi.fn(async () => ({ automaticUrl: 'https://example.invalid/', manualUrl: '' })),
    claudeOAuthWaitForCompletion: async () => {},
    reinitialize: vi.fn(async () => ({ account: { subscriptionType: 'pro', tokenSource: 'oauth', email: 'someone@example.dev' } })),
    close: vi.fn(),
  };
  sdk.mockReturnValueOnce(dialog);
  behaviour.set(path.basename(acc.dir!), 'in');
  await app.call('auth.login', { provider: 'claude', accountId: acc.id });
  await vi.waitFor(() => expect(events.some((e) => e.type === 'provider.updated' && e.provider.accounts?.some((a) => a.id === acc.id && a.auth.loggedIn))).toBe(true), { timeout: 5_000 });
  // The dialog ran with the account's own config folder (CLAUDE_CONFIG_DIR), never the default one.
  const opts = sdk.mock.calls[0][0].options as { env?: Record<string, string> };
  expect(opts.env?.CLAUDE_CONFIG_DIR).toBe(acc.dir);
});

it('a sign-in that fails or is closed reads the status again, so the row says what is so', async () => {
  const { app, events } = start();
  const acc = await addAccount(app, 'out');
  await rowOf(app, acc.id, true);
  let fail!: (e: Error) => void;
  sdk.mockReturnValueOnce({
    claudeAuthenticate: async () => ({ automaticUrl: 'https://example.invalid/' }),
    claudeOAuthWaitForCompletion: () => new Promise((_, reject) => (fail = reject)),
    close: vi.fn(),
  });
  await app.call('auth.login', { provider: 'claude', accountId: acc.id });
  await vi.waitFor(() => expect(fail).toBeTypeOf('function'));
  // The person signed in by hand meanwhile, then the dialog failed.
  behaviour.set(path.basename(acc.dir!), 'in');
  const reads = statusReads;
  fail(new Error('The window was closed'));
  await vi.waitFor(() => expect(events.some((e) => e.type === 'auth.progress' && e.state === 'error')).toBe(true));
  await vi.waitFor(() => expect(statusReads).toBeGreaterThan(reads), { timeout: 5_000 });
  await vi.waitFor(() => expect(events.some((e) => e.type === 'provider.updated' && e.provider.accounts?.some((a) => a.id === acc.id && a.auth.loggedIn))).toBe(true), { timeout: 5_000 });
});

it('the switcher row of an account that is not signed in says so and offers Sign in; checking says checking', async () => {
  const { AccountStatus } = await import('../src/features/accounts/ManyAccounts');
  const out = renderToStaticMarkup(createElement(AccountStatus, {}));
  expect(out).toContain('Not signed in');
  expect(out).toContain('Sign in');
  expect(renderToStaticMarkup(createElement(AccountStatus, { checking: true }))).toContain('Checking sign-in');
  expect(signedOut({ loggedIn: false, unknown: true })).toBe(true);
  expect(signedOut({ loggedIn: false, checking: true })).toBe(false);
}, 20_000);
