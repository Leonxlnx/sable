/**
 * Claude Code kept current (server/services/agent-updates.ts, the owner 21 Dec: Opus 5.6 and Sonnet 5.6
 * were out and the app's own Claude Code 2.1.325 knew neither). Sable fetches the Agent SDK's platform
 * package of npm's latest SDK, believes it only when its binary says the Claude Code version npm named,
 * and starts every NEW Claude Code process from it (`claudeBinary()`); a Sable update that ships as new a
 * version retires the copy. A fake npm (a script that lays out the platform package with a fake binary
 * whose "--version" is its content) and real temp folders. No network, no real CLI.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentUpdate, ModelInfo } from '@shared/protocol';
import { AgentUpdater, fetchCopy, shownName, updatedWords, type AgentUpdateHost } from '../server/services/agent-updates';
import { claudeBinary, claudeIn, ownClaudeInUse, useOwnClaude } from '../server/providers/claude';

const PKG = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`;
const EXE = process.platform === 'win32' ? 'claude.exe' : 'claude';
const FAKE_NPM = `
const fs = require('fs'); const path = require('path');
const a = process.argv.slice(2);
const prefix = a[a.indexOf('--prefix') + 1];
const spec = a.find((x) => x.startsWith('@anthropic-ai/'));
const at = spec.lastIndexOf('@');
const name = spec.slice(0, at);
if (process.env.FAKE_NPM === 'fail') { console.error('npm error code E404'); console.error('npm error 404 Not Found - GET https://registry.npmjs.org/' + name); process.exit(1); }
const pkg = path.join(prefix, 'node_modules', ...name.split('/'));
fs.mkdirSync(pkg, { recursive: true });
fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name, version: spec.slice(at + 1) }));
fs.writeFileSync(path.join(pkg, process.env.FAKE_EXE), process.env.FAKE_CLAUDE_VERSION);
`;

let dir: string;
let npm: { node: string; cli: string };
const versionOf = async (exe: string) => readFileSync(exe, 'utf8').trim() || undefined;
const root = () => path.join(dir, 'data', 'agents', 'claude');
const shipped = () => path.join(dir, 'app', EXE);

beforeEach(() => {
  dir = mkdtempSync(path.join(process.env.TEMP ?? process.env.TMP ?? '.', 'claude-copies-'));
  const cli = path.join(dir, 'fake-npm-cli.js');
  writeFileSync(cli, FAKE_NPM);
  npm = { node: process.execPath, cli };
  vi.stubEnv('FAKE_EXE', EXE);
  vi.stubEnv('FAKE_NPM', 'ok');
  vi.stubEnv('FAKE_CLAUDE_VERSION', '2.1.360');
  vi.stubEnv('SABLE_CLAUDE_BIN', shipped());
  useOwnClaude(null);
});
afterEach(() => {
  useOwnClaude(null);
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

const opus = (v: string, isDefault = false): ModelInfo => ({ id: 'opus', name: 'Opus', description: `Opus ${v} · For complex work and everyday tasks`, isDefault, picker: true });

function world(over: Partial<AgentUpdateHost> = {}, latestIs = '2.1.360', shippedIs: string | undefined = '2.1.354') {
  const toasts: string[] = [];
  const fetches: string[] = [];
  const states: AgentUpdate[] = [];
  const host: AgentUpdateHost = {
    globalVersion: async () => shippedIs,
    useOwn: (copy) => useOwnClaude(copy),
    ownInUse: () => ownClaudeInUse(),
    latest: async () => latestIs,
    fetch: async (v, started) => {
      fetches.push(v);
      return fetchCopy(root(), v, { npm, versionOf, started, spec: `${PKG}@0.3.360`, exeIn: claudeIn, agent: 'Claude Code' });
    },
    halted: () => false,
    models: async (fresh) => [opus(fresh ? '5.7' : '5.6', true)],
    announce: () => {},
    toast: (t) => toasts.push(t),
    auto: () => true,
    ...over,
  };
  return { host, toasts, fetches, states };
}
const updaters: AgentUpdater[] = [];
const make = (w: ReturnType<typeof world>) => {
  const u = new AgentUpdater('claude', w.host, (s) => w.states.push(s), { supported: true, root: root(), firstMs: 1e9, name: 'Claude Code', exeIn: claudeIn });
  updaters.push(u);
  return u;
};
afterEach(() => {
  while (updaters.length) updaters.pop()!.dispose();
});

describe("Sable's own copy of Claude Code", () => {
  it('fetches the platform package of a newer Claude Code, verified by its binary; new processes start from it', async () => {
    expect(claudeBinary()).toBe(shipped());
    const w = world();
    const s = await make(w).run(false);
    expect(s).toMatchObject({ status: 'idle', current: '2.1.360', source: 'own' });
    expect(readdirSync(root())).toEqual(['2.1.360']);
    const exe = path.join(root(), '2.1.360', 'node_modules', '@anthropic-ai', `claude-agent-sdk-${process.platform}-${process.arch}`, EXE);
    expect(ownClaudeInUse()?.exe).toBe(exe);
    expect(claudeBinary()).toBe(exe);
    // The alias row 'opus' now runs Opus 5.7: that is what came with it.
    expect(w.toasts).toEqual(['Claude Code updated to 2.1.360. Opus 5.7 is in the model menu.']);
  });

  it('a binary that answers another version is not believed, and the shipped copy stays in use', async () => {
    vi.stubEnv('FAKE_CLAUDE_VERSION', '2.1.100');
    const s = await make(world()).run(false);
    expect(s).toMatchObject({ status: 'error', error: 'The new version did not start.', current: '2.1.354' });
    expect(readdirSync(root())).toEqual([]);
    expect(claudeBinary()).toBe(shipped());
  });

  it('a failed download says why and leaves nothing behind', async () => {
    vi.stubEnv('FAKE_NPM', 'fail');
    const s = await make(world()).run(false);
    expect(s.status).toBe('error');
    expect(s.error).toMatch(/^npm: 404 Not Found/);
    expect(readdirSync(root())).toEqual([]);
    expect(claudeBinary()).toBe(shipped());
  });

  it('the copy on disk is in use from the start; a Sable update that ships as new a version retires it', async () => {
    await make(world()).run(false);
    useOwnClaude(null);
    const u = make(world({}, '2.1.360', '2.1.360'));
    // On start, before any look: the newest copy on disk.
    expect(claudeBinary()).toContain(path.join('2.1.360', 'node_modules'));
    const s = await u.run(false);
    expect(s).toMatchObject({ status: 'idle', current: '2.1.360', source: 'global' });
    expect(claudeBinary()).toBe(shipped());
    expect(readdirSync(root())).toEqual([]);
  });

  it('up to date with what the app ships: nothing is fetched', async () => {
    const w = world({}, '2.1.354');
    expect(await make(w).run(false)).toMatchObject({ status: 'idle', current: '2.1.354', source: 'global' });
    expect(w.fetches).toEqual([]);
    expect(claudeBinary()).toBe(shipped());
  });

  it("names an alias row by the model it runs, a versioned row by its own name", () => {
    expect(shownName(opus('5.6'))).toBe('Opus 5.6');
    expect(shownName({ id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra' })).toBe('GPT-6.3 Astra');
    expect(shownName({ id: 'x', name: 'Custom', description: 'A long description with 1 number that is no model name at all' })).toBe('Custom');
    expect(updatedWords('Claude Code', '2.1.360', [opus('5.6')], [opus('5.6')])).toBe('Claude Code updated to 2.1.360.');
  });
});
