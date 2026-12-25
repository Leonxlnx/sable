/**
 * Programs an agent starts in the background open no console windows (server/util/quiet-consoles.ts; the
 * owner, 25 Dec: a black node.exe window over his work again and again. It was a detached server an agent
 * had started, which ran `node --check` for every file). The environment an agent gets, and what the file
 * it names does in a real Node process with and without a console. No program is really started by the
 * processes under test: a recorder stands in for the last step, so nothing can open a window here either.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { QUIET_CONSOLES, quietConsoles, quietConsolesFile, quietProgramsPrompt, requireOption, useQuietConsoles } from '../server/util/quiet-consoles';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(process.env.TEMP ?? process.env.TMP ?? '.', 'quiet consoles-'));
});
afterEach(() => {
  useQuietConsoles(undefined);
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe("an agent's environment", () => {
  const win = { platform: 'win32' };
  const file = () => path.join(dir, 'agents', 'quiet-consoles.cjs');

  it('is left alone until the desktop app turns it on, and on other systems', () => {
    const env = { PATH: 'x' };
    expect(quietConsoles(env, win)).toBe(env);
    expect(quietProgramsPrompt('win32')).toBe('');
    useQuietConsoles(dir);
    expect(quietConsoles(env, { platform: 'darwin' })).toBe(env);
    expect(quietProgramsPrompt('linux')).toBe('');
    expect(existsSync(file())).toBe(false);
  });

  it('names the file, which is written first; a second start changes nothing', () => {
    useQuietConsoles(dir);
    const env = quietConsoles<Record<string, string | undefined>>({ PATH: 'x' }, win);
    expect(env).toEqual({ PATH: 'x', NODE_OPTIONS: requireOption(file()) });
    expect(env.NODE_OPTIONS).toMatch(/^--require "[^"\\]+\/quiet-consoles\.cjs"$/);
    expect(readFileSync(file(), 'utf8')).toBe(QUIET_CONSOLES);
    expect(quietConsoles(env, win)).toBe(env);
    expect(readdirSync(path.join(dir, 'agents'))).toEqual(['quiet-consoles.cjs']);
    expect(quietProgramsPrompt('win32')).toContain('-WindowStyle Hidden');
  });

  it("keeps the person's own options, whatever the case of the name", () => {
    useQuietConsoles(dir);
    expect(quietConsoles({ Node_Options: '--max-old-space-size=8192 ' }, win)).toEqual({ Node_Options: `--max-old-space-size=8192 ${requireOption(file())}` });
  });

  it('an older file is replaced; one that cannot be put in place is never named', () => {
    mkdirSync(path.join(dir, 'agents'));
    writeFileSync(file(), 'old');
    expect(quietConsolesFile(path.join(dir, 'agents'))).toBe(file());
    expect(readFileSync(file(), 'utf8')).toBe(QUIET_CONSOLES);
    writeFileSync(path.join(dir, 'plain'), 'a file where the data folder should be');
    useQuietConsoles(path.join(dir, 'plain'));
    const env = { PATH: 'x' };
    expect(quietConsoles(env, win)).toBe(env);
  });

  it("in Codex's sandbox only from inside the person's profile, which that user can read", () => {
    useQuietConsoles(path.join(dir, 'home', '.sable'));
    const env: Record<string, string | undefined> = { PATH: 'x' };
    expect(quietConsoles(env, { ...win, sandboxed: true, profile: path.join(dir, 'other') })).toBe(env);
    expect(quietConsoles(env, { ...win, sandboxed: true, profile: path.join(dir, 'home') }).NODE_OPTIONS).toContain('quiet-consoles.cjs');
  });
});

/** Stands in for the last step of every start and writes down what it was asked, before the file under test wraps it. */
const RECORDER = `
const cp = require('child_process'), fs = require('fs');
const note = (how, o) => fs.appendFileSync(process.env.QUIET_LOG, JSON.stringify([how, (o && o.windowsHide) ?? null]) + '\\n');
cp.ChildProcess.prototype.spawn = function (o) { note(global.HOW, o); return 0; };
for (const name of ['spawnSync', 'execFileSync', 'execSync']) cp[name] = (...a) => { note(global.HOW, a.slice(1).find((x) => x && typeof x === 'object' && !Array.isArray(x))); return { status: 0 }; };
`;
const PROGRAM = `
import { spawn, spawnSync, execSync, execFileSync, ChildProcess } from 'node:child_process';
import fs from 'node:fs';
const go = (how, f) => { globalThis.HOW = how; f(); };
const last = (file, extra) => new ChildProcess().spawn({ file, args: [file], envPairs: [], stdio: 'ignore', windowsHide: false, ...extra });
const sys = process.env.SystemRoot + '\\\\';
go('spawn', () => last(process.execPath));
go('spawn, by name', () => last('cmd'));
go('spawn, its output into a file', () => last(process.execPath, { stdio: ['ignore', 1, 1] }));
go('spawn, detached', () => last(process.execPath, { detached: true }));
go('spawn, a program with a window', () => last(sys + 'explorer.exe'));
go('spawn, a program with a window by name', () => last('explorer'));
go('spawnSync', () => spawnSync(process.execPath, ['--check'], { input: '' }));
go('spawnSync, no options', () => spawnSync('cmd.exe', ['/c', 'ver']));
go('spawnSync, options alone', () => spawnSync('cmd.exe', { input: '' }));
go('spawnSync, shown on purpose', () => spawnSync('cmd.exe', [], { windowsHide: false }));
go('spawnSync, a program with a window', () => spawnSync(sys + 'explorer.exe', []));
go('execFileSync', () => execFileSync('cmd.exe', ['/c', 'ver']));
go('execSync', () => execSync('ver'));
fs.appendFileSync(process.env.QUIET_LOG, 'end\\n');
`;

/** What a real Node process with the file loaded asks of Windows, by how it started a program. */
async function asked(opts: { detached: boolean }): Promise<Record<string, boolean | null>> {
  const log = path.join(dir, 'log.txt');
  writeFileSync(log, '');
  writeFileSync(path.join(dir, 'recorder.cjs'), RECORDER);
  writeFileSync(path.join(dir, 'program.mjs'), PROGRAM);
  useQuietConsoles(dir);
  const env = quietConsoles({ ...process.env, NODE_OPTIONS: requireOption(path.join(dir, 'recorder.cjs')), QUIET_LOG: log });
  const child = spawn(process.execPath, [path.join(dir, 'program.mjs')], { ...opts, windowsHide: true, stdio: 'ignore', env });
  const code = await new Promise((r) => child.once('exit', r));
  const lines = readFileSync(log, 'utf8').trim().split('\n');
  expect({ code, end: lines.pop() }).toEqual({ code: 0, end: 'end' });
  return Object.fromEntries(lines.map((l) => JSON.parse(l)));
}

describe.runIf(process.platform === 'win32')('a Node process with the file', () => {
  it('without a console starts its console programs hidden, and leaves the others as they are', async () => {
    expect(await asked({ detached: true })).toEqual({
      spawn: true,
      'spawn, by name': true,
      'spawn, its output into a file': true,
      'spawn, detached': false,
      'spawn, a program with a window': false,
      'spawn, a program with a window by name': false,
      spawnSync: true,
      'spawnSync, no options': true,
      'spawnSync, options alone': true,
      'spawnSync, shown on purpose': false,
      'spawnSync, a program with a window': null,
      execFileSync: true,
      execSync: true,
    });
  }, 60_000);

  it('with a console changes nothing: what it starts shares that console', async () => {
    const all = await asked({ detached: false });
    expect(Object.values(all).filter(Boolean)).toEqual([]);
    expect(Object.keys(all)).toHaveLength(13);
  }, 60_000);
});
