/**
 * The Disk cleaner (N3, `server/services/disk.ts`): the scan's boundaries on a fixture machine under
 * D:\fabletests5.2\tmp (allowed roots only, git-ignored folders only inside projects, no link followed,
 * never Sable's data, an agent's folder, documents or a folder with a running program), the check again
 * right before a move, that no agent tool reaches a move, and the whole flow with the Demo agent:
 * `disk.open` makes the chat, the scan runs with progress, the card's proposal is moved by the person's
 * click and the state says what was freed. Nothing outside the fixture is touched; the real Recycle Bin
 * only ever receives a fixture folder.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BridgeEvent, DiskState, ToolItem } from '@shared/protocol';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';
import { pickScenario } from '../server/providers/demo-scenarios';
import { DISK_TOOLS, diskToolOf, diskToolId } from '../server/providers/disk-tool';
import type { ProviderContext } from '../server/providers/types';
import { DiskCleaner, buildWhy, fixtureRoot, withRealPaths, diskEnvForTests, protectedReason, registerDisk, runDiskTool, setDiskHost, versionAtMost, type DiskEnv, type DiskHost } from '../server/services/disk';
import { WEB_DESK } from '../server/services/web-desk';
import { PHONE_METHODS } from '@shared/protocol';
import { chosen, groupCheck, moveLabel, proposalGroups, selectionBytes, bytesWords, ageWords } from '../src/features/disk/model';

const BASE = existsSync('D:/fabletests5.2/tmp') ? 'D:/fabletests5.2/tmp' : tmpdir();
const roots: string[] = [];
const links: string[] = [];
const apps: App[] = [];

afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose();
  diskEnvForTests(undefined);
  // Links first, by themselves, so no removal below ever walks through one.
  for (const l of links.splice(0)) {
    try {
      if (lstatSync(l).isSymbolicLink()) unlinkSync(l);
    } catch {
      /* gone */
    }
  }
  for (const r of roots.splice(0)) if (path.basename(r).startsWith('ck-n3-')) rmSync(r, { recursive: true, force: true });
});

const MB = 1024 * 1024;
const WEEK = 7 * 24 * 3600_000;

function file(p: string, bytes: number, ageDays = 0) {
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, Buffer.alloc(bytes, 7));
  if (ageDays) {
    const t = new Date(Date.now() - ageDays * 86_400_000);
    utimesSync(p, t, t);
  }
}

function link(target: string, at: string) {
  mkdirSync(path.dirname(at), { recursive: true });
  symlinkSync(target, at, 'junction');
  links.push(at);
}

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: 'pipe' });

/** A small machine: a home with caches and protected folders, two projects, a temp folder, Sable's data. */
function machine() {
  const root = mkdtempSync(path.join(BASE, 'ck-n3-'));
  roots.push(root);
  const home = path.join(root, 'home');
  const local = path.join(home, 'AppData', 'Local');
  const temp = path.join(root, 'temp');
  const data = path.join(root, 'data');
  // Caches in their well-known places.
  file(path.join(local, 'npm-cache', '_cacache', 'content', 'a.bin'), 3 * MB);
  file(path.join(local, 'npm-cache', '_cacache', 'index', 'b.json'), 1000);
  file(path.join(local, 'pnpm', 'store', 'v3', 'files', 'c.bin'), 2 * MB);
  file(path.join(home, '.gradle', 'caches', 'g.jar'), MB);
  // Never: Sable's data, an agent's folder, the person's documents.
  file(path.join(data, 'sessions', 'big.json'), 4 * MB);
  file(path.join(home, '.sable', 'x.json'), 2 * MB);
  file(path.join(home, '.claude', 'projects', 'x.jsonl'), 2 * MB);
  // A link inside a cache that points at an agent's folder: neither followed nor counted.
  link(path.join(home, '.claude'), path.join(local, 'pnpm', 'store', 'v3', 'claude-link'));
  // A project: node_modules and dist ignored, build tracked, release-run holds a running program.
  const app = path.join(root, 'projects', 'app');
  mkdirSync(app, { recursive: true });
  git(app, 'init', '-q');
  writeFileSync(path.join(app, '.gitignore'), 'node_modules/\ndist/\nrelease-run/\n');
  file(path.join(app, 'src', 'index.ts'), 100);
  file(path.join(app, 'build', 'tracked.txt'), 200_000);
  git(app, 'add', '.');
  git(app, 'commit', '-q', '-m', 'fixture');
  file(path.join(app, 'node_modules', 'left-pad', 'index.js'), 5 * MB);
  file(path.join(app, 'node_modules', 'left-pad', 'package.json'), 512);
  file(path.join(app, 'dist', 'app.js'), MB);
  file(path.join(app, 'release-run', 'app.exe'), MB);
  // A second project whose node_modules is a junction to the first's: never offered, never followed.
  // A worktree of the same repository whose node_modules is a junction to the main checkout's: that
  // folder is linked to, so it is never offered (the worktree itself is no project Sable knows).
  const wt = path.join(root, 'projects-wt', 'app-wt');
  git(app, 'worktree', 'add', '-q', wt);
  link(path.join(app, 'node_modules'), path.join(wt, 'node_modules'));
  // Another project with node_modules of its own: offered, but never ticked by default.
  const other = path.join(root, 'projects', 'other');
  mkdirSync(other, { recursive: true });
  git(other, 'init', '-q');
  writeFileSync(path.join(other, '.gitignore'), 'node_modules/\n');
  git(other, 'add', '.');
  git(other, 'commit', '-q', '-m', 'fixture');
  file(path.join(other, 'node_modules', 'pkg', 'index.js'), 2 * MB);
  file(path.join(other, 'node_modules', 'pkg', 'package.json'), 256);
  // A project inside Documents: never looked at.
  const docs = path.join(home, 'Documents', 'paper');
  mkdirSync(docs, { recursive: true });
  git(docs, 'init', '-q');
  writeFileSync(path.join(docs, '.gitignore'), 'node_modules/\n');
  file(path.join(docs, 'node_modules', 'x.js'), MB);
  // Temp: old and new, Sable's own, an installer of a version already installed and a newer one.
  file(path.join(temp, 'old.log'), 400_000, 30);
  file(path.join(temp, 'new.log'), 400_000);
  file(path.join(temp, 'old-dir', 'a.tmp'), 300_000, 20);
  utimesSync(path.join(temp, 'old-dir'), new Date(Date.now() - 20 * 86_400_000), new Date(Date.now() - 20 * 86_400_000));
  file(path.join(temp, 'mixed-dir', 'old.tmp'), 300_000, 20);
  file(path.join(temp, 'mixed-dir', 'new.tmp'), 1000);
  file(path.join(temp, 'sable-dev-home', 'state.json'), 100_000, 30);
  file(path.join(temp, 'sable-update', 'Sable-Setup-0.3.10.exe'), 2 * MB, 10);
  file(path.join(temp, 'sable-update', 'Sable-Setup-0.4.0.exe'), 2 * MB, 10);
  let programs: string[] | null = [path.join(app, 'release-run', 'app.exe')];
  const env: DiskEnv = {
    platform: process.platform,
    home,
    local,
    temp,
    data,
    protect: [path.join(home, '.sable'), path.join(home, '.claude'), path.join(home, '.codex')],
    projects: () => [app, other, docs, data],
    processes: async () => programs,
    drives: () => [],
    bins: () => [],
    version: '0.3.18',
    now: Date.now,
    tempAge: WEEK,
    maxEntries: 200_000,
    maxMs: 30_000,
  };
  return { root, home, local, temp, data, app, wt, other, docs, env, setPrograms: (p: string[] | null) => (programs = p) };
}

/** A Recycle Bin of the fixture's own: every item moved is renamed into `<root>/bin`. */
function fakeBin(root: string): DiskHost & { calls: string[] } {
  const bin = path.join(root, 'bin');
  const calls: string[] = [];
  return {
    calls,
    async trash(p: string) {
      if (!path.resolve(p).startsWith(path.resolve(root))) throw new Error('outside the fixture');
      calls.push(p);
      mkdirSync(bin, { recursive: true });
      renameSync(p, path.join(bin, `${calls.length}-${path.basename(p)}`));
    },
  };
}

function cleaner(m: ReturnType<typeof machine>, host?: DiskHost) {
  const states: DiskState[] = [];
  const c = new DiskCleaner(m.env, { dir: path.join(m.data, 'disk'), emit: (s) => states.push(s), log: () => {}, host: () => host });
  return { c, states };
}

const norm = (p: string) => path.resolve(p).toLowerCase();

describe('the scan', () => {
  it('offers regenerable things in allowed places only, never protected ones, links or running programs', async () => {
    const m = machine();
    const { c, states } = cleaner(m);
    const r = (await c.scan())!;
    const paths = r.entries.map((e) => norm(e.path));
    const has = (p: string) => paths.includes(norm(p));
    expect(has(path.join(m.local, 'npm-cache', '_cacache'))).toBe(true);
    expect(has(path.join(m.local, 'pnpm', 'store'))).toBe(true);
    expect(has(path.join(m.home, '.gradle', 'caches'))).toBe(true);
    expect(has(path.join(m.other, 'node_modules'))).toBe(true);
    expect(has(path.join(m.app, 'dist'))).toBe(true);
    expect(has(path.join(m.temp, 'old.log'))).toBe(true);
    expect(has(path.join(m.temp, 'old-dir'))).toBe(true);
    expect(has(path.join(m.temp, 'sable-update', 'Sable-Setup-0.3.10.exe'))).toBe(true);
    // Never offered.
    expect(has(path.join(m.app, 'build'))).toBe(false); // tracked
    expect(has(path.join(m.app, 'release-run'))).toBe(false); // a program in it runs
    expect(has(path.join(m.app, 'node_modules'))).toBe(false); // a worktree links to it
    expect(has(path.join(m.wt, 'node_modules'))).toBe(false); // a junction, in no known project
    expect(has(path.join(m.docs, 'node_modules'))).toBe(false); // documents
    expect(has(path.join(m.temp, 'new.log'))).toBe(false); // changed this week
    expect(has(path.join(m.temp, 'mixed-dir'))).toBe(false); // something in it changed this week
    expect(has(path.join(m.temp, 'sable-dev-home'))).toBe(false); // Sable's own
    expect(has(path.join(m.temp, 'sable-update', 'Sable-Setup-0.4.0.exe'))).toBe(false); // not installed yet
    for (const p of paths) {
      expect(p.startsWith(norm(m.data))).toBe(false);
      expect(p.includes(`${path.sep}.sable`)).toBe(false);
      expect(p.includes(`${path.sep}.claude`)).toBe(false);
      expect(p.includes(`${path.sep}.git${path.sep}`) || p.endsWith(`${path.sep}.git`)).toBe(false);
    }
    // Sizes from the files themselves; the link inside the pnpm store counts nothing of what it points at.
    const at = (p: string) => r.entries.find((e) => norm(e.path) === norm(p))!;
    expect(at(path.join(m.other, 'node_modules')).bytes).toBe(2 * MB + 256);
    expect(at(path.join(m.other, 'node_modules')).count).toBe(2);
    // A node_modules is offered unticked; nothing else is.
    expect(r.entries.filter((e) => e.optIn).map((e) => norm(e.path))).toEqual([norm(path.join(m.other, 'node_modules'))]);
    expect(at(path.join(m.local, 'pnpm', 'store')).bytes).toBe(2 * MB);
    expect(r.skipped).toBeGreaterThanOrEqual(3);
    // Every entry says why it is safe and what makes it again.
    for (const e of r.entries) expect(e.why.length > 10 && e.regen.length > 10).toBe(true);
    // Progress was published while it ran, and the end with no scan running.
    expect(states.some((s) => s.scanning?.phase === 'Measuring')).toBe(true);
    expect(states.at(-1)!.scanning).toBeUndefined();
    expect(states.at(-1)!.report!.id).toBe(r.id);
  });

  it('reads no running programs as a reason to offer no project build', async () => {
    const m = machine();
    m.setPrograms(null);
    const { c } = cleaner(m);
    const r = (await c.scan())!;
    expect(r.entries.some((e) => e.category === 'builds')).toBe(false);
    expect(r.entries.some((e) => e.category === 'caches')).toBe(true);
  });

  it('keeps names and places it refuses whatever the project says', () => {
    const env = { platform: 'win32' as const, home: 'C:\\Users\\p', data: 'C:\\Users\\p\\.sable', protect: ['C:\\Users\\p\\.claude'] };
    expect(protectedReason('C:\\', env)).toBe('a drive itself');
    expect(protectedReason('C:\\Windows\\Temp', env)).toBe('a system folder');
    expect(protectedReason('C:\\Program Files\\x', env)).toBe('a system folder');
    expect(protectedReason('C:\\Users\\p\\Documents\\x\\node_modules', env)).toBe('your own files');
    expect(protectedReason('C:\\Users\\p\\Downloads', env)).toBe('your own files');
    expect(protectedReason('C:\\Users\\p\\Desktop\\a', env)).toBe('your own files');
    expect(protectedReason('C:\\Users\\p\\.sable\\accounts', env)).toBe("Sable's own data");
    expect(protectedReason('C:\\Users\\p\\.claude', env)).toBe("an agent's or an account's folder");
    expect(protectedReason('C:\\Users', env)).toBeTruthy();
    expect(protectedReason('C:\\Users\\p', env)).toBeTruthy();
    expect(protectedReason('C:\\Users\\p', { ...env, data: 'D:\\sable-data', protect: [] })).toBe('your home folder');
    expect(protectedReason('D:\\work\\app\\.git\\objects', env)).toBe('git’s own data');
    expect(protectedReason('D:\\work\\app\\node_modules', env)).toBeUndefined();
    expect(buildWhy('node_modules')).toBeTruthy();
    expect(buildWhy('release-qa')).toBeTruthy();
    expect(buildWhy('release-sable')).toBeUndefined();
    expect(buildWhy('src')).toBeUndefined();
    expect(buildWhy('.git')).toBeUndefined();
    // The fixture root of a packaged check: only with SABLE_DEMO=1, only an absolute folder that exists.
    expect(fixtureRoot({ SABLE_DISK_ROOT: BASE })).toBeUndefined();
    expect(fixtureRoot({ SABLE_DEMO: '1', SABLE_DISK_ROOT: 'relative/root' })).toBeUndefined();
    expect(fixtureRoot({ SABLE_DEMO: '1', SABLE_DISK_ROOT: path.join(BASE, 'ck-n3-none-such') })).toBeUndefined();
    expect(fixtureRoot({ SABLE_DEMO: '1', SABLE_DISK_ROOT: BASE })).toBe(path.resolve(BASE));
    expect(versionAtMost('0.3.10', '0.3.18')).toBe(true);
    expect(versionAtMost('0.3.18', '0.3.18')).toBe(true);
    expect(versionAtMost('0.4.0', '0.3.18')).toBe(false);
  });
});

describe('a move', () => {
  it('is checked again right before: path, place, link, running program, size', async () => {
    const m = machine();
    const host = fakeBin(m.root);
    const { c } = cleaner(m, host);
    const r = (await c.scan())!;
    const pick = (p: string) => {
      const e = r.entries.find((x) => norm(x.path) === norm(p))!;
      return { id: e.id, path: e.path, bytes: e.bytes };
    };
    const nm = pick(path.join(m.other, 'node_modules'));
    const dist = pick(path.join(m.app, 'dist'));
    const npm = pick(path.join(m.local, 'npm-cache', '_cacache'));
    const pnpm = pick(path.join(m.local, 'pnpm', 'store'));
    const old = pick(path.join(m.temp, 'old.log'));

    // Not as the card showed it: another path or another size under the same id.
    let res = await c.move([{ ...nm, path: path.join(m.home, '.sable') }]);
    expect(res.refused[0].why).toMatch(/path/);
    res = await c.move([{ ...nm, bytes: nm.bytes + 1 }]);
    expect(res.refused[0].why).toMatch(/size/);
    res = await c.move([{ id: 'ffffffffffff', path: nm.path, bytes: nm.bytes }]);
    expect(res.refused[0].why).toMatch(/not in the last scan/);
    // It grew since the scan.
    file(path.join(m.app, 'dist', 'more.js'), 3 * MB);
    res = await c.move([dist]);
    expect(res.refused[0].why).toMatch(/grew/);
    // Replaced by a link since the scan.
    renameSync(npm.path, `${npm.path}-real`);
    link(`${npm.path}-real`, npm.path);
    res = await c.move([npm]);
    expect(res.refused[0].why).toMatch(/link/);
    // Linked to since the scan (a worktree of a known project got a junction to it): never moved.
    link(nm.path, path.join(m.wt, 'mobile', 'node_modules'));
    res = await c.move([nm]);
    expect(res.refused[0].why).toMatch(/links to it/);
    unlinkSync(path.join(m.wt, 'mobile', 'node_modules'));
    // A program in it runs now; the programs could not be read.
    m.setPrograms([path.join(pnpm.path, 'v3', 'tool.exe')]);
    res = await c.move([pnpm]);
    expect(res.refused[0].why).toMatch(/running/);
    // Started through a junction: its real path is inside, and that is what counts.
    link(path.join(pnpm.path, 'v3'), path.join(m.root, 'via-link'));
    m.setPrograms(withRealPaths([path.join(m.root, 'via-link', 'files', 'c.bin')]));
    res = await c.move([pnpm]);
    expect(res.refused[0].why).toMatch(/running/);
    m.setPrograms(null);
    res = await c.move([old]);
    expect(res.refused[0].why).toMatch(/programs/);
    m.setPrograms([]);
    // Something in a temp entry changed this week.
    utimesSync(old.path, new Date(), new Date());
    res = await c.move([old]);
    expect(res.refused[0].why).toMatch(/changed this week/);
    expect(host.calls).toEqual([]);

    // As shown: moved, one at a time, and the state says so.
    res = await c.move([nm, pnpm]);
    expect(res.refused).toEqual([]);
    expect(res.moved.map((x) => x.id)).toEqual([nm.id, pnpm.id]);
    expect(host.calls.map(norm)).toEqual([norm(nm.path), norm(pnpm.path)]);
    expect(existsSync(nm.path)).toBe(false);
    expect(res.state.moved.map((x) => x.id)).toEqual([nm.id, pnpm.id]);
    // Never twice.
    res = await c.move([nm]);
    expect(res.refused[0].why).toMatch(/moved already/);
    // The link inside the pnpm store went with it as a link: what it pointed at is still there.
    expect(existsSync(path.join(m.home, '.claude', 'projects', 'x.jsonl'))).toBe(true);
    // Saved, and read back by the next cleaner.
    const again = new DiskCleaner(m.env, { dir: path.join(m.data, 'disk'), emit: () => {}, log: () => {}, host: () => host });
    expect(again.state.moved.map((x) => x.id)).toEqual([nm.id, pnpm.id]);
  });

  it('refuses everything without the desktop shell, and says why', async () => {
    const m = machine();
    const { c } = cleaner(m);
    const r = (await c.scan())!;
    const e = r.entries[0];
    const res = await c.move([{ id: e.id, path: e.path, bytes: e.bytes }]);
    expect(res.moved).toEqual([]);
    expect(res.refused[0].why).toMatch(/desktop app/);
    expect(c.snapshot().canMove).toBe(false);
    expect(c.snapshot().whyNot).toMatch(/desktop app/);
    expect(existsSync(e.path)).toBe(true);
  });

  it.runIf(process.platform === 'win32')('moves a fixture folder to the real Recycle Bin', async () => {
    const m = machine();
    // The shell's own Recycle Bin, as Electron's shell.trashItem does it, for one fixture folder.
    const recycle: DiskHost = {
      async trash(p: string) {
        if (!path.basename(path.dirname(path.dirname(path.dirname(p)))).startsWith('ck-n3-')) throw new Error('not a fixture');
        const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        execFileSync(ps, ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($env:CK_N3_ITEM, 'OnlyErrorDialogs', 'SendToRecycleBin')`], { env: { ...process.env, CK_N3_ITEM: p }, stdio: 'pipe', timeout: 60_000 });
      },
    };
    const { c } = cleaner(m, recycle);
    const r = (await c.scan())!;
    const dist = r.entries.find((e) => norm(e.path) === norm(path.join(m.app, 'dist')))!;
    const res = await c.move([{ id: dist.id, path: dist.path, bytes: dist.bytes }]);
    expect(res.refused).toEqual([]);
    expect(existsSync(dist.path)).toBe(false);
    expect(existsSync(path.join(m.app, 'src', 'index.ts'))).toBe(true);
  }, 120_000);
});

describe("the agent's tools", () => {
  it('reach no move: scan reads, propose only checks ids', async () => {
    const m = machine();
    diskEnvForTests(() => m.env);
    const home = mkdtempSync(path.join(BASE, 'ck-n3-app-'));
    roots.push(home);
    const app = new App({ home, providers: [(ctx) => new DemoProvider(ctx, { speed: 0 })], quiet: true, userHome: m.home });
    apps.push(app);
    registerDisk(app);
    const host = fakeBin(m.root);
    setDiskHost(app, host);
    const scan = await runDiskTool(app, { disk: true }, 'disk_scan', { fresh: true });
    expect(scan.ok).toBe(true);
    const ids = [...scan.text.matchAll(/^- \[([0-9a-f]{12})\] /gm)].map((x) => x[1]);
    expect(ids.length).toBeGreaterThan(4);
    const proposed = await runDiskTool(app, { disk: true }, 'disk_propose', { ids, note: 'all of it' });
    expect(proposed.ok).toBe(true);
    // Whatever the agent passes, nothing moves.
    for (const args of [{ ids, move: true }, { ids, confirm: true, delete: true }, { ids: ['../../..'], path: m.home }]) await runDiskTool(app, { disk: true }, 'disk_propose', args);
    await runDiskTool(app, { disk: false }, 'disk_scan', {});
    expect(host.calls).toEqual([]);
    expect(existsSync(path.join(m.other, 'node_modules'))).toBe(true);
    // Outside the Disk cleaner chat the tools answer nothing.
    expect((await runDiskTool(app, { disk: false }, 'disk_propose', { ids })).ok).toBe(false);
    // By source: the tools' modules name no move and no Recycle Bin call.
    const src = (f: string) => readFileSync(path.join(__dirname, '..', f), 'utf8');
    for (const f of ['server/providers/disk-tool.ts', 'server/providers/demo-disk.ts']) expect(src(f)).not.toMatch(/\btrash\s*\(|\.move\s*\(|['"]disk\.move['"]|\.call\s*\(\s*['"]disk/);
    expect(runDiskTool.toString()).not.toMatch(/trash|\.move\(/);
    // Never on a phone's allowlist or a browser's.
    for (const method of ['disk.open', 'disk.state', 'disk.scan', 'disk.cancel', 'disk.move'] as const) {
      expect((PHONE_METHODS as readonly string[]).includes(method)).toBe(false);
      expect(WEB_DESK[method].allow).toBe(false);
    }
    // Names: exact, never by how a name ends.
    expect(diskToolOf('disk_scan')).toBe('disk_scan');
    expect(diskToolOf(diskToolId('disk_propose'))).toBe('disk_propose');
    expect(diskToolOf('mcp__other__disk_propose')).toBeUndefined();
    expect(DISK_TOOLS).toEqual(['disk_scan', 'disk_propose']);
  });
});

describe('the whole flow with the Demo', () => {
  it('opens the chat, scans with progress, proposes, and the person moves the selection', async () => {
    const m = machine();
    diskEnvForTests(() => m.env);
    const home = mkdtempSync(path.join(BASE, 'ck-n3-app-'));
    roots.push(home);
    let ctxOf: ProviderContext | undefined;
    const app = new App({
      home,
      providers: [
        (ctx) => {
          if (!ctx.account) ctxOf = ctx;
          return new DemoProvider(ctx, { speed: 0 });
        },
      ],
      quiet: true,
      userHome: m.home,
    });
    apps.push(app);
    registerDisk(app);
    const host = fakeBin(m.root);
    setDiskHost(app, host);
    const events: BridgeEvent[] = [];
    app.subscribe((e) => events.push(e));
    expect(pickScenario('Find what I can clean up on this computer.', 'default', 0).id).toBe('diskClean');
    expect(ctxOf?.diskBrief?.()).toMatch(/never delete/);

    const snap = await app.call('disk.open', { provider: 'demo' });
    expect(snap.session.disk).toBe(true);
    expect(norm(snap.session.cwd).startsWith(norm(home))).toBe(true);
    const rt = app.runtime(snap.session.id);
    const t0 = Date.now();
    let propose: ToolItem | undefined;
    while (!(propose = rt.items.find((i): i is ToolItem => i.type === 'tool' && /disk_propose$/.test(i.name) && i.status === 'done')) || rt.meta.status === 'running') {
      if (Date.now() - t0 > 60_000) throw new Error('the Demo did not propose');
      await new Promise((r) => setTimeout(r, 20));
    }
    const scanStep = rt.items.find((i): i is ToolItem => i.type === 'tool' && /disk_scan$/.test(i.name))!;
    expect(scanStep.kind).toBe('disk');
    expect(propose.kind).toBe('disk');
    expect(events.some((e) => e.type === 'disk.updated' && e.state.scanning?.phase === 'Measuring')).toBe(true);

    // Opened again: the same chat, no second first message.
    const users = rt.items.filter((i) => i.type === 'user').length;
    const again = await app.call('disk.open', {});
    expect(again.session.id).toBe(snap.session.id);
    expect(rt.items.filter((i) => i.type === 'user').length).toBe(users);

    // The card's model over the bridge's state: everything proposed starts chosen but a node_modules,
    // which the Demo proposes too and the card shows unticked.
    const state = await app.call('disk.state', {});
    expect(state.canMove).toBe(true);
    const ids = (propose.input as { ids: string[] }).ids;
    const groups = proposalGroups(state.report, ids);
    expect(groups.map((g) => g.id)).toEqual(['caches', 'builds', 'temp', 'sable']);
    const nodeModules = state.report!.entries.find((e) => norm(e.path) === norm(path.join(m.other, 'node_modules')))!;
    expect(ids).toContain(nodeModules.id);
    const start = chosen(groups, new Map());
    expect(start.has(nodeModules.id)).toBe(false);
    expect(start.size).toBe(ids.length - 1);
    expect(chosen(groups, new Map([[nodeModules.id, true]])).has(nodeModules.id)).toBe(true);
    const sel = selectionBytes(groups, start, new Set());
    expect(sel.items).toBe(ids.length - 1);
    expect(moveLabel(sel.bytes)).toBe(`Move ${bytesWords(sel.bytes)} to the Recycle Bin`);
    // The person unticks the caches and moves the rest as the card has it.
    const keep = new Set(groups[0].entries.map((e) => e.id));
    const picks = new Map([...keep].map((id) => [id, false] as [string, boolean]));
    expect(groupCheck(groups[0], chosen(groups, picks), new Set())).toBe('none');
    const now = chosen(groups, picks);
    const items = groups.flatMap((g) => g.entries).filter((e) => now.has(e.id)).map((e) => ({ id: e.id, path: e.path, bytes: e.bytes }));
    expect(existsSync(nodeModules.path)).toBe(true);
    const res = await app.call('disk.move', { items });
    expect(res.refused).toEqual([]);
    expect(res.moved.length).toBe(items.length);
    for (const i of items) expect(existsSync(i.path)).toBe(false);
    for (const e of groups[0].entries) expect(existsSync(e.path)).toBe(true);
    // The node_modules nobody ticked stays where it is.
    expect(existsSync(nodeModules.path)).toBe(true);
    expect(events.some((e) => e.type === 'disk.updated' && e.state.moved.length === items.length)).toBe(true);
    expect(readdirSync(path.join(m.root, 'bin')).length).toBe(items.length);
    // The agent's tools still reach no move, and the chat runs only on agents that get its brief.
    await expect(app.call('session.switchAgent', { sessionId: snap.session.id, provider: 'opencode' as never })).rejects.toThrow();
  }, 120_000);
});

describe("the card's words", () => {
  it('sizes and ages', () => {
    expect(bytesWords(0)).toBe('0 B');
    expect(bytesWords(1536)).toBe('1.5 KB');
    expect(bytesWords(12.4 * 1024 ** 3)).toBe('12.4 GB');
    expect(bytesWords(999 * 1024 ** 2)).toBe('999 MB');
    expect(bytesWords(1010 * 1024 ** 2)).toBe('0.99 GB'.replace('0.99', '1.0'));
    const now = Date.now();
    expect(ageWords(now - 3 * 86_400_000, now)).toBe('3 days ago');
    expect(ageWords(now - 40 * 86_400_000, now)).toBe('6 weeks ago');
    expect(ageWords(now - 200 * 86_400_000, now)).toBe('7 months ago');
  });
});
