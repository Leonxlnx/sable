/**
 * Codex kept current (server/services/agent-updates.ts): the owner (13 Dec) saw no GPT-6.3 Astra in the
 * model menu because his Codex CLI was 0.166.0; an old CLI never lists it. Sable keeps its own copy of a
 * newer Codex and starts new processes from the newest verified binary; nothing of the person's install
 * is touched and no process is closed. A fake npm (a script that writes a fake native binary) and real
 * temp folders; a binary's `--version` is read from the fake file. No network, no real CLI.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentUpdate, ModelInfo } from '@shared/protocol';
import { AgentUpdater, STRICT_SEMVER, copiesIn, failure, fetchCopy, prune, updatedWords, type AgentUpdateHost, type Copy } from '../server/services/agent-updates';
import { codexTarget, ownCodexInUse, resolveCodexCommand, useOwnCodex, vendorIn } from '../server/providers/codex-rpc';

const target = codexTarget()!;
const FAKE_NPM = `
const fs = require('fs'); const path = require('path');
const a = process.argv.slice(2);
const prefix = a[a.indexOf('--prefix') + 1];
const spec = a.find((x) => x.startsWith('@openai/codex@'));
const version = spec.slice('@openai/codex@'.length);
const mode = process.env.FAKE_NPM || 'ok';
if (mode === 'hang') { setTimeout(() => {}, 60000); return; }
if (mode === 'fail') { console.error('npm error code E404'); console.error('npm error 404 Not Found - GET https://registry.npmjs.org/@openai%2fcodex'); process.exit(1); }
const pkg = path.join(prefix, 'node_modules', '@openai', 'codex');
fs.mkdirSync(pkg, { recursive: true });
fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: '@openai/codex', version }));
if (mode === 'noexe') process.exit(0);
const bin = path.join(prefix, 'node_modules', '@openai', process.env.FAKE_PKG, 'vendor', process.env.FAKE_TRIPLE, 'bin');
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(bin, process.env.FAKE_EXE), mode === 'wrong' ? '0.0.1' : version);
`;

let dir: string;
let npm: { node: string; cli: string };
const versionOf = async (exe: string) => readFileSync(exe, 'utf8').trim() || undefined;

beforeEach(() => {
  dir = mkdtempSync(path.join(process.env.TEMP ?? process.env.TMP ?? '.', 'codex-copies-'));
  const cli = path.join(dir, 'fake-npm-cli.js');
  writeFileSync(cli, FAKE_NPM);
  npm = { node: process.execPath, cli };
  vi.stubEnv('FAKE_PKG', target.pkg);
  vi.stubEnv('FAKE_TRIPLE', target.triple);
  vi.stubEnv('FAKE_EXE', target.exe);
  vi.stubEnv('FAKE_NPM', 'ok');
  // A run started from inside Sable has the desktop's own binary here: it would win over every copy.
  vi.stubEnv('SABLE_CODEX_BIN', '');
  useOwnCodex(null);
});
afterEach(() => {
  useOwnCodex(null);
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

const root = () => path.join(dir, 'data', 'agents', 'codex');

describe("Sable's own copy of Codex", () => {
  it('is fetched into a folder of its own, verified by its own binary, and new processes start from it', async () => {
    const got = await fetchCopy(root(), '0.177.4', { npm, versionOf });
    expect(got.ok).toBe(true);
    const copy = (got as { copy: Copy }).copy;
    expect(copy.prefix).toBe(path.join(root(), '0.177.4'));
    expect(readdirSync(root())).toEqual(['0.177.4']);
    // Until it is recorded as current, a new process starts from the person's own CLI.
    expect(resolveCodexCommand(['app-server']).file).not.toBe(copy.exe);
    useOwnCodex(copy);
    const cmd = resolveCodexCommand(['app-server']);
    expect(cmd.file).toBe(copy.exe);
    expect(cmd.env.CODEX_MANAGED_BY_NPM).toBe('1');
    expect(cmd.env.CODEX_MANAGED_PACKAGE_ROOT?.toLowerCase()).toBe(path.join(copy.prefix, 'node_modules', '@openai', 'codex').toLowerCase());
    // The person's own CLI stays readable, and SABLE_CODEX_BIN still wins.
    expect(resolveCodexCommand(['--version'], undefined, { global: true }).file).not.toBe(copy.exe);
    const fixed = path.join(dir, 'fixed.exe');
    writeFileSync(fixed, '');
    vi.stubEnv('SABLE_CODEX_BIN', fixed);
    expect(resolveCodexCommand(['app-server']).file).toBe(fixed);
  });

  it('a failed download leaves the old binary in use and no folder behind', async () => {
    const old = (await fetchCopy(root(), '0.170.0', { npm, versionOf })) as { copy: Copy };
    useOwnCodex(old.copy);
    vi.stubEnv('FAKE_NPM', 'fail');
    const got = await fetchCopy(root(), '0.177.4', { npm, versionOf });
    expect(got).toEqual({ ok: false, error: 'npm: 404 Not Found - GET https://registry.npmjs.org/@openai%2fcodex' });
    expect(readdirSync(root())).toEqual(['0.170.0']);
    expect(resolveCodexCommand(['app-server']).file).toBe(old.copy.exe);
  });

  it('a download that takes too long is stopped and removed', async () => {
    vi.stubEnv('FAKE_NPM', 'hang');
    const got = await fetchCopy(root(), '0.177.4', { npm, versionOf, timeoutMs: 400 });
    expect(got).toEqual({ ok: false, error: 'npm took longer than 10 minutes.' });
    expect(readdirSync(root())).toEqual([]);
  });

  it('a copy whose binary answers another version, or has none, is not believed', async () => {
    vi.stubEnv('FAKE_NPM', 'wrong');
    expect(await fetchCopy(root(), '0.177.4', { npm, versionOf })).toEqual({ ok: false, error: 'The new version did not start.' });
    vi.stubEnv('FAKE_NPM', 'noexe');
    expect(await fetchCopy(root(), '0.177.4', { npm, versionOf })).toEqual({ ok: false, error: 'The download has no Codex for this computer.' });
    expect(readdirSync(root())).toEqual([]);
  });

  it('only a plain x.y.z is fetched or named', async () => {
    for (const v of ['0.177.4', '1.0.0', '10.20.30']) expect(STRICT_SEMVER.test(v)).toBe(true);
    for (const v of ['latest', '0.177.4-alpha.1', '0.177', '../0.1.0', '0.177.4 --global', '01.2.3', 'v1.2.3']) expect(STRICT_SEMVER.test(v)).toBe(false);
    expect(await fetchCopy(root(), '0.177.4; rm -rf x', { npm, versionOf })).toEqual({ ok: false, error: 'npm named no plain version.' });
    expect(existsSync(root())).toBe(false);
  });

  it('keeps the newest copy and the one in use, removes older ones and unfinished temp folders, never through a link', async () => {
    for (const v of ['0.160.0', '0.166.0', '0.170.0', '0.177.4']) await fetchCopy(root(), v, { npm, versionOf });
    mkdirSync(path.join(root(), '.tmp-0.178.0-dead'), { recursive: true });
    writeFileSync(path.join(root(), '.tmp-0.178.0-dead', 'partial'), 'x');
    const outside = path.join(dir, 'outside');
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'keep.txt'), 'mine');
    symlinkSync(outside, path.join(root(), '0.150.0'), 'junction');
    // A copy is about 470 MB on Windows: one is kept, besides the one a running process still uses.
    expect(await prune(root(), '0.160.0')).toBe(3);
    expect(readdirSync(root()).sort()).toEqual(['0.150.0', '0.160.0', '0.177.4']);
    expect(existsSync(path.join(outside, 'keep.txt'))).toBe(true);
    expect(copiesIn(root()).map((c) => c.version)).toEqual(['0.177.4', '0.160.0']);
  });

  it('words', () => {
    expect(failure('npm error code ENOTFOUND')).toBe('npm could not be reached.');
    expect(failure('', true)).toBe('npm took longer than 10 minutes.');
    const astra: ModelInfo = { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', isDefault: true, picker: true };
    const sol: ModelInfo = { id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol', picker: true };
    expect(updatedWords('Codex', '0.177.4', [sol], [astra, sol])).toBe('Codex updated to 0.177.4. GPT-6.3 Astra is in the model menu.');
    expect(updatedWords('Codex', '0.177.4', [sol], [sol])).toBe('Codex updated to 0.177.4.');
  });
});

// ── the updater's rules, with a fake world ──

function world(over: Partial<AgentUpdateHost> = {}, latestIs = '0.177.4', globalIs: string | undefined = '0.166.0') {
  const toasts: string[] = [];
  const fetches: string[] = [];
  const states: AgentUpdate[] = [];
  const host: AgentUpdateHost = {
    globalVersion: async () => globalIs,
    latest: async () => latestIs,
    fetch: async (v, started) => {
      fetches.push(v);
      return fetchCopy(root(), v, { npm, versionOf, started });
    },
    halted: () => false,
    models: async (fresh) => (fresh ? [{ id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', isDefault: true, picker: true }] : []),
    announce: () => {},
    toast: (t) => toasts.push(t),
    auto: () => true,
    useOwn: (copy) => useOwnCodex(copy),
    ownInUse: () => ownCodexInUse(),
    ...over,
  };
  return { host, toasts, fetches, states };
}
const updaters: AgentUpdater[] = [];
const make = (w: ReturnType<typeof world>, supported = true) => {
  const u = new AgentUpdater('codex', w.host, (s) => w.states.push(s), { supported, root: root(), firstMs: 1e9 });
  updaters.push(u);
  return u;
};
afterEach(() => {
  while (updaters.length) updaters.pop()!.dispose();
});

describe('the updater', () => {
  it('fetches a newer version, records it as current and says what came with it; running processes are not touched', async () => {
    const w = world();
    const s = await make(w).run(false);
    expect(s).toMatchObject({ status: 'idle', current: '0.177.4', source: 'own' });
    expect(ownCodexInUse()?.version).toBe('0.177.4');
    expect(w.toasts).toEqual(['Codex updated to 0.177.4. GPT-6.3 Astra is in the model menu.']);
    expect(w.states.map((x) => x.status)).toEqual(['checking', 'getting', 'idle']);
  });

  it('the newest copy on disk is in use from the start; the person\'s newer CLI takes over at the next look', async () => {
    await fetchCopy(root(), '0.170.0', { npm, versionOf });
    const u = make(world({}, '0.177.4', '0.177.4'));
    expect(ownCodexInUse()?.version).toBe('0.170.0');
    const s = await u.run(false);
    expect(ownCodexInUse()).toBeNull();
    expect(s).toMatchObject({ status: 'idle', current: '0.177.4', source: 'global' });
  });

  it('a failed fetch keeps the binary in use, says why, and tries again in 6 hours', async () => {
    vi.stubEnv('FAKE_NPM', 'fail');
    const w = world();
    const s = await make(w).run(false);
    expect(s.status).toBe('error');
    expect(s.latest).toBe('0.177.4');
    expect(s.current).toBe('0.166.0');
    expect(s.error).toMatch(/^npm: 404/);
    expect(s.retryAt! - Date.now()).toBeGreaterThan(5.9 * 3600_000);
    expect(ownCodexInUse()).toBeNull();
    expect(w.toasts).toEqual([]);
  });

  it('does nothing while Sable quits or installs its own update, after dispose, or in a dev bridge', async () => {
    const halted = world({ halted: () => true });
    expect((await make(halted).run(true)).status).toBe('idle');
    expect(halted.fetches).toEqual([]);
    const gone = world();
    const u = make(gone);
    u.dispose();
    await u.run(true);
    expect(gone.fetches).toEqual([]);
    const latest = vi.fn(async () => '0.177.4');
    const dev = world({ latest });
    expect((await make(dev, false).run(true)).status).toBe('unsupported');
    expect(latest).not.toHaveBeenCalled();
  });

  it('with the switch off, looks only when the person asks', async () => {
    const w = world({ auto: () => false });
    const u = make(w);
    await u.run(false);
    expect(w.fetches).toEqual([]);
    await u.run(true);
    expect(w.fetches).toEqual(['0.177.4']);
  });

  it('up to date: nothing is fetched', async () => {
    const w = world({}, '0.166.0');
    expect((await make(w).run(false))).toMatchObject({ status: 'idle', current: '0.166.0', source: 'global' });
    expect(w.fetches).toEqual([]);
  });

  it('the native binary of a copy is found where npm --prefix lays it out', () => {
    expect(vendorIn(path.join(dir, 'nothing'))).toBeNull();
  });
});
