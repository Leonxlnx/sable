import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statfsSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { DiskCategory, DiskCategoryId, DiskDrive, DiskEntry, DiskMoved, DiskMoveResult, DiskReport, DiskState, ProviderId, SessionMeta, SessionSnapshot } from '../../shared/protocol';
import type { App } from '../app';
import { inside } from '../util/which';
import { VERSION } from '../version';
import { runGit } from './git';

/**
 * The Disk cleaner (N3): a read-only, bounded scan of regenerable things in well-known places, and
 * the person's own click that moves chosen items to the Recycle Bin.
 *
 * What the scan looks at, and nothing else:
 *  - package-manager caches in their well-known folders (npm, pnpm's store, Yarn, pip, Gradle, NuGet,
 *    Electron's downloads);
 *  - build outputs and `node_modules` inside the project folders Sable knows, only folders git reports
 *    as ignored (`git ls-files --others --ignored --directory`), never tracked files, never `.git`,
 *    never a folder that is itself a checkout (a worktree);
 *  - the person's temp folder: entries whose newest file is older than a week (never Sable's own);
 *  - Sable's leftovers: update installers of a version already installed;
 *  - the Recycle Bin's size and each drive's free space, for information only.
 * Never inside Sable's data, an agent's config folder or an account's folder, never system folders,
 * never documents, pictures, desktop or downloads, never through a link or junction (a link is neither
 * followed nor counted), and never a folder that holds a program running now.
 *
 * Sizes are measured in a worker thread (`SIZE_WORKER`, self-contained: it runs from its source text),
 * bounded by entries and time, cancellable. Nothing here deletes: `move` hands one path at a time to the
 * desktop shell's `DiskHost.trash` (Electron's `shell.trashItem`), after checking it again right
 * before. A dev or standalone bridge has no host, and the card says so. No agent tool reaches `move`.
 */

/** What only the desktop shell can do. */
export interface DiskHost {
  /** Moves one file or folder to the Recycle Bin (never a permanent delete). */
  trash(file: string): Promise<void>;
}

export interface DiskEnv {
  platform: NodeJS.Platform;
  /** The person's home folder. */
  home: string;
  /** Windows' %LOCALAPPDATA% (absent elsewhere). */
  local?: string;
  /** The person's temp folder. */
  temp: string;
  /** Sable's data folder (never scanned). */
  data: string;
  /** Other folders never scanned (agents' config folders, account folders). */
  protect: string[];
  /** The project folders Sable knows (each checkout's top). */
  projects: () => string[];
  /** Absolute paths of the programs running now; null when they could not be read. */
  processes: () => Promise<string[] | null>;
  /** Drive roots to report the free space of. */
  drives: () => string[];
  /** Folders that hold the Recycle Bin, sized for information. */
  bins: () => string[];
  /** The app's version (an installer of this version or older is no longer needed). */
  version: string;
  now: () => number;
  /** A temp entry counts when its newest file is older than this (ms). */
  tempAge: number;
  /** Bounds of one scan. */
  maxEntries: number;
  maxMs: number;
}

const WEEK = 7 * 24 * 3600_000;

export function defaultEnv(o: { data: string; protect?: string[]; projects: () => string[]; version: string }): DiskEnv {
  const platform = process.platform;
  const home = os.homedir();
  const local = platform === 'win32' ? process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local') : undefined;
  return {
    platform,
    home,
    local,
    temp: os.tmpdir(),
    data: o.data,
    protect: [
      path.join(home, '.sable'),
      path.join(home, '.claude'),
      path.join(home, '.codex'),
      ...[process.env.CLAUDE_CONFIG_DIR, process.env.CODEX_HOME, process.env.SABLE_HOME].filter((d): d is string => !!d),
      ...(o.protect ?? []),
    ],
    projects: o.projects,
    processes: () => runningPrograms(platform),
    drives: () => driveRoots(platform),
    bins: () => binFolders(platform, home),
    version: o.version,
    now: Date.now,
    tempAge: WEEK,
    maxEntries: 3_000_000,
    maxMs: 120_000,
  };
}

// ─────────────────────────────── where to look ───────────────────────────────

export interface Candidate {
  category: DiskCategoryId;
  path: string;
  label: string;
  why: string;
  regen: string;
  project?: string;
  /** A file rather than a folder (an installer, a temp file). */
  file?: boolean;
}

export const CATEGORY: Record<DiskCategoryId, { label: string; why: string }> = {
  caches: { label: 'Package caches', why: 'Package managers download these again when needed.' },
  builds: { label: 'Project builds', why: 'Ignored by git. A build or an install makes them again.' },
  temp: { label: 'Temporary files', why: 'Nothing in them changed for over a week.' },
  sable: { label: "Sable's leftovers", why: 'Installers of a version already installed.' },
};
const ORDER: DiskCategoryId[] = ['caches', 'builds', 'temp', 'sable'];

/** The package-manager caches this platform keeps in well-known places (whether they exist is checked later). */
export function cachePlaces(env: Pick<DiskEnv, 'platform' | 'home' | 'local'>): Candidate[] {
  const h = env.home;
  const c = (label: string, p: string, regen: string): Candidate => ({ category: 'caches', path: p, label, why: CATEGORY.caches.why, regen });
  if (env.platform === 'win32') {
    const l = env.local ?? path.join(h, 'AppData', 'Local');
    return [
      c('npm cache', path.join(l, 'npm-cache', '_cacache'), 'npm downloads packages again on the next install.'),
      c('pnpm store', path.join(l, 'pnpm', 'store'), 'pnpm fills its store again on the next install; files already linked into projects stay.'),
      c('Yarn cache', path.join(l, 'Yarn', 'Cache'), 'Yarn downloads packages again on the next install.'),
      c('pip cache', path.join(l, 'pip', 'Cache'), 'pip downloads packages again on the next install.'),
      c('Gradle caches', path.join(h, '.gradle', 'caches'), 'Gradle downloads dependencies again on the next build.'),
      c('NuGet packages', path.join(h, '.nuget', 'packages'), 'dotnet restore downloads them again.'),
      c('NuGet cache', path.join(l, 'NuGet', 'v3-cache'), 'NuGet downloads again what it needs.'),
      c('Electron downloads', path.join(l, 'electron', 'Cache'), 'Electron downloads its runtime again for the next install.'),
      c('electron-builder downloads', path.join(l, 'electron-builder', 'Cache'), 'electron-builder downloads its tools again for the next build.'),
    ];
  }
  const mac = env.platform === 'darwin';
  return [
    c('npm cache', path.join(h, '.npm', '_cacache'), 'npm downloads packages again on the next install.'),
    c('pnpm store', mac ? path.join(h, 'Library', 'pnpm', 'store') : path.join(h, '.local', 'share', 'pnpm', 'store'), 'pnpm fills its store again on the next install.'),
    c('Yarn cache', mac ? path.join(h, 'Library', 'Caches', 'Yarn') : path.join(h, '.cache', 'yarn'), 'Yarn downloads packages again on the next install.'),
    c('pip cache', mac ? path.join(h, 'Library', 'Caches', 'pip') : path.join(h, '.cache', 'pip'), 'pip downloads packages again on the next install.'),
    c('Gradle caches', path.join(h, '.gradle', 'caches'), 'Gradle downloads dependencies again on the next build.'),
    c('NuGet packages', path.join(h, '.nuget', 'packages'), 'dotnet restore downloads them again.'),
    c('Electron downloads', mac ? path.join(h, 'Library', 'Caches', 'electron') : path.join(h, '.cache', 'electron'), 'Electron downloads its runtime again for the next install.'),
  ];
}

/** Folder names inside a project that are build output or installed packages, when git ignores them. */
const BUILD_NAMES: Record<string, string> = {
  node_modules: 'An install makes it again (npm, pnpm or yarn install).',
  dist: 'The next build makes it again.',
  'dist-electron': 'The next build makes it again.',
  build: 'The next build makes it again.',
  out: 'The next build makes it again.',
  '.next': 'The next Next.js build makes it again.',
  '.nuxt': 'The next Nuxt build makes it again.',
  '.svelte-kit': 'The next SvelteKit build makes it again.',
  '.turbo': 'Turborepo fills its cache again.',
  '.parcel-cache': 'Parcel fills its cache again.',
  '.vite': 'Vite fills its cache again.',
  '.cache': 'The tool that made it fills it again.',
  coverage: 'The next test run with coverage makes it again.',
  target: 'The next cargo or Maven build makes it again.',
  __pycache__: 'Python compiles it again.',
  '.pytest_cache': 'The next pytest run makes it again.',
  '.gradle': 'Gradle makes it again on the next build.',
};
/** `release`, `release-qa`: packaged builds a person can make again. */
const RELEASE = /^release([-_.][\w.-]+)?$/i;

/**
 * Release folders a person runs an installed copy from: never offered, running or not (`release-sable`
 * holds the copy of Sable its owner uses every day; the running-program check covers it only while it runs).
 */
const NEVER_BUILDS = new Set(['release-sable']);

/** Why `name` (a folder's last part) is build output, or undefined. */
export function buildWhy(name: string): string | undefined {
  if (NEVER_BUILDS.has(name.toLowerCase())) return undefined;
  if (Object.hasOwn(BUILD_NAMES, name)) return BUILD_NAMES[name];
  if (RELEASE.test(name)) return 'A packaged build: the next release build makes it again.';
  return undefined;
}

// ─────────────────────────────── what is never offered ───────────────────────────────

const fold = (platform: NodeJS.Platform, p: string) => (platform === 'win32' ? path.win32.resolve(p).toLowerCase() : path.resolve(p));

/** The folders inside the home folder that hold the person's own files. */
const PERSONAL = ['Documents', 'Pictures', 'Desktop', 'Downloads', 'Music', 'Videos', 'OneDrive', 'iCloud Drive', 'Dropbox'];

/** Why `p` is never offered or touched, or undefined. Pure: names and places only. */
export function protectedReason(p: string, env: Pick<DiskEnv, 'platform' | 'home' | 'data' | 'protect'>): string | undefined {
  const pl = env.platform;
  const at = fold(pl, p);
  const root = pl === 'win32' ? path.win32.parse(at).root : '/';
  if (at === fold(pl, root)) return 'a drive itself';
  if (inside(env.data, p, pl) || inside(p, env.data, pl)) return "Sable's own data";
  for (const d of env.protect) if (inside(d, p, pl) || inside(p, d, pl)) return "an agent's or an account's folder";
  for (const d of PERSONAL) if (inside(path.join(env.home, d), p, pl)) return 'your own files';
  if (fold(pl, p) === fold(pl, env.home) || inside(p, env.home, pl)) return 'your home folder';
  if (pl === 'win32') {
    const sys = ['Windows', 'Program Files', 'Program Files (x86)', 'ProgramData', '$Recycle.Bin', 'System Volume Information', 'Recovery'];
    for (const d of sys) if (inside(path.win32.join(root, d), p, pl)) return 'a system folder';
  } else {
    for (const d of ['/System', '/Library', '/usr', '/bin', '/sbin', '/etc', '/var', '/opt', '/Applications', '/private']) if (inside(d, p, pl)) return 'a system folder';
  }
  const parts = at.split(/[\\/]+/);
  if (parts.includes('.git')) return 'git’s own data';
  return undefined;
}

/** The first running program inside `p`, if any. */
export function runningInside(p: string, programs: readonly string[], platform: NodeJS.Platform): string | undefined {
  return programs.find((exe) => !!exe && inside(p, exe, platform));
}

/** A path whose every part is what it says: no link or junction on the way, and itself not a link. */
export function noLink(p: string): boolean {
  try {
    if (lstatSync(p).isSymbolicLink()) return false;
    const real = realpathSync.native(p);
    return fold(process.platform, real) === fold(process.platform, p);
  } catch {
    return false;
  }
}

// ─────────────────────────────── finding candidates ───────────────────────────────

/** A project's ignored folders that are build output: one `git ls-files` per project, bounded. */
export async function projectBuilds(project: string): Promise<Candidate[]> {
  const r = await runGit(project, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'], { timeoutMs: 20_000, maxBytes: 8_000_000 });
  if (r.code !== 0 || r.timedOut) return [];
  const out: Candidate[] = [];
  for (const rel of r.stdout.split('\0')) {
    if (!rel.endsWith('/')) continue;
    const parts = rel.slice(0, -1).split('/');
    const name = parts[parts.length - 1];
    if (parts.includes('.git')) continue;
    const why = buildWhy(name);
    if (!why) continue;
    // Inside another build folder (node_modules/x/dist): the outer one is the entry.
    if (parts.slice(0, -1).some((p) => buildWhy(p))) continue;
    out.push({ category: 'builds', path: path.join(project, ...parts), label: name, why: CATEGORY.builds.why, regen: why, project });
  }
  return out;
}

/** Whether git still ignores `p` and tracks nothing inside it (asked again right before a move). */
export async function stillIgnored(project: string, p: string): Promise<boolean> {
  const rel = path.relative(project, p).split(path.sep).join('/');
  if (!rel || rel.startsWith('..')) return false;
  const ig = await runGit(project, ['check-ignore', '-q', '--', rel], { timeoutMs: 10_000 });
  if (ig.code !== 0) return false;
  const tracked = await runGit(project, ['ls-files', '-z', '--', rel], { timeoutMs: 10_000, maxBytes: 4096 });
  return tracked.code === 0 && tracked.stdout.length === 0;
}

/** The temp folder's own entries (files and folders), not Sable's. */
export function tempPlaces(env: Pick<DiskEnv, 'temp'>): Candidate[] {
  let names: import('node:fs').Dirent[];
  try {
    names = readdirSync(env.temp, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: Candidate[] = [];
  for (const d of names) {
    if (d.isSymbolicLink() || /^sable/i.test(d.name)) continue;
    if (!d.isDirectory() && !d.isFile()) continue;
    out.push({ category: 'temp', path: path.join(env.temp, d.name), label: d.name, why: CATEGORY.temp.why, regen: 'Nothing needs it: programs make new temporary files when they need them.', file: d.isFile() });
  }
  return out;
}

/** "1.2.3" compared as numbers; NaN parts as 0. */
export function versionAtMost(a: string, b: string): boolean {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0;
  }
  return true;
}

/** Update installers already installed: files in `<temp>/sable-update` named for a version at most the running one. */
export function sablePlaces(env: Pick<DiskEnv, 'temp' | 'version'>): Candidate[] {
  const dir = path.join(env.temp, 'sable-update');
  let names: import('node:fs').Dirent[];
  try {
    names = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: Candidate[] = [];
  for (const d of names) {
    if (!d.isFile()) continue;
    const v = /(\d+\.\d+\.\d+)/.exec(d.name)?.[1];
    if (!v || !versionAtMost(v, env.version)) continue;
    out.push({ category: 'sable', path: path.join(dir, d.name), label: `Installer ${v}`, why: CATEGORY.sable.why, regen: 'Not needed: this version or a newer one is installed.', file: true });
  }
  return out;
}

// ─────────────────────────────── the machine ───────────────────────────────

/** Absolute paths of running programs (null when they cannot be read: then nothing is moved). */
export function runningPrograms(platform: NodeJS.Platform): Promise<string[] | null> {
  return new Promise((resolve) => {
    // Each as written and as it really is: a program started through a junction (a worktree's
    // node_modules) runs from the folder the junction points at.
    const done = (err: Error | null, out: string) => resolve(err ? null : withRealPaths(out.split(/\r?\n/).map((s) => s.trim()).filter((s) => path.isAbsolute(s))));
    if (platform === 'win32') {
      const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      // CIM answers in about a second; Get-Process reads each process's modules and took over 30 s.
      execFile(ps, ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process -Property ExecutablePath | ForEach-Object { $_.ExecutablePath }'], { timeout: 45_000, windowsHide: true, maxBuffer: 16_000_000 }, (err, out) => done(err, String(out)));
    } else execFile('/bin/ps', ['-axo', 'comm='], { timeout: 20_000, maxBuffer: 16_000_000 }, (err, out) => done(err, String(out)));
  });
}

/** The paths with the real path of each added where it differs (links and junctions resolved). */
export function withRealPaths(list: string[]): string[] {
  const out = new Set(list);
  for (const p of list) {
    try {
      out.add(realpathSync.native(p));
    } catch {
      /* gone meanwhile */
    }
  }
  return [...out];
}

export function driveRoots(platform: NodeJS.Platform): string[] {
  if (platform !== 'win32') return ['/'];
  const out: string[] = [];
  for (let c = 67; c <= 90; c++) {
    const root = `${String.fromCharCode(c)}:\\`;
    try {
      statfsSync(root);
      out.push(root);
    } catch {
      /* no such drive */
    }
  }
  return out;
}

function binFolders(platform: NodeJS.Platform, home: string): string[] {
  if (platform === 'win32') return driveRoots(platform).map((r) => path.join(r, '$Recycle.Bin'));
  return platform === 'darwin' ? [path.join(home, '.Trash')] : [path.join(home, '.local', 'share', 'Trash')];
}

export function readDrives(roots: string[]): DiskDrive[] {
  const out: DiskDrive[] = [];
  for (const root of roots) {
    try {
      const s = statfsSync(root);
      const total = Number(s.blocks) * Number(s.bsize);
      if (total > 0) out.push({ root, free: Number(s.bavail) * Number(s.bsize), total });
    } catch {
      /* gone meanwhile */
    }
  }
  return out;
}

// ─────────────────────────────── measuring, off the main thread ───────────────────────────────

export interface SizeTarget {
  path: string;
  /** Walk on through permission errors silently (the Recycle Bin). */
  quiet?: boolean;
}
export interface SizeResult {
  bytes: number;
  count: number;
  newest: number;
  partial: boolean;
  missing: boolean;
}

/**
 * The worker's whole source: it must stay self-contained (it runs from its text). Walks each target with
 * lstat, never through a link or junction (neither followed nor counted), within the entry and time
 * bounds, posting progress about every 120 ms.
 */
const SIZE_WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const { targets, maxEntries, deadline } = workerData;
let seen = 0;
let last = Date.now();
for (let i = 0; i < targets.length; i++) {
  const t = targets[i];
  const r = { bytes: 0, count: 0, newest: 0, partial: false, missing: false };
  let top;
  try { top = fs.lstatSync(t.path); } catch { r.missing = true; }
  if (top && top.isSymbolicLink()) r.missing = true;
  else if (top && !top.isDirectory()) { r.bytes = top.size; r.count = 1; r.newest = top.mtimeMs; }
  else if (top) {
    r.newest = top.mtimeMs;
    const stack = [t.path];
    while (stack.length) {
      if (seen >= maxEntries || Date.now() > deadline) { r.partial = true; break; }
      const dir = stack.pop();
      let list;
      try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const d of list) {
        seen++;
        if (d.isSymbolicLink()) continue;
        const p = path.join(dir, d.name);
        if (d.isDirectory()) {
          let ds;
          try { ds = fs.lstatSync(p); } catch { continue; }
          if (!ds.isSymbolicLink() && ds.isDirectory()) stack.push(p);
          continue;
        }
        let s;
        try { s = fs.lstatSync(p); } catch { continue; }
        if (s.isSymbolicLink()) continue;
        r.bytes += s.size;
        r.count++;
        if (s.mtimeMs > r.newest) r.newest = s.mtimeMs;
      }
      const now = Date.now();
      if (now - last > 120) { last = now; parentPort.postMessage({ type: 'progress', index: i, bytes: r.bytes }); }
    }
  }
  parentPort.postMessage({ type: 'done', index: i, result: r });
}
parentPort.postMessage({ type: 'end' });
`;

/** A running measure: its results, its progress, and how to stop it. */
export interface Measure {
  done: Promise<SizeResult[]>;
  cancel(): void;
}

/** `onProgress(done, bytes)`: targets finished, and bytes counted so far in targets that are not `quiet`. */
export function measure(targets: SizeTarget[], o: { maxEntries: number; maxMs: number; onProgress?: (done: number, bytes: number) => void }): Measure {
  const results: SizeResult[] = targets.map(() => ({ bytes: 0, count: 0, newest: 0, partial: true, missing: false }));
  if (!targets.length) return { done: Promise.resolve(results), cancel() {} };
  const worker = new Worker(SIZE_WORKER, { eval: true, workerData: { targets, maxEntries: o.maxEntries, deadline: Date.now() + o.maxMs }, resourceLimits: { maxOldGenerationSizeMb: 256 } });
  worker.unref();
  let finish!: (r: SizeResult[]) => void;
  const done = new Promise<SizeResult[]>((resolve) => (finish = resolve));
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    finish(results);
    void worker.terminate();
  };
  let counted = 0;
  worker.on('message', (m: { type: string; index: number; bytes?: number; result?: SizeResult }) => {
    if (m.type === 'progress') o.onProgress?.(m.index, counted + (targets[m.index]?.quiet ? 0 : m.bytes ?? 0));
    else if (m.type === 'done' && m.result) {
      results[m.index] = m.result;
      if (!targets[m.index]?.quiet && !m.result.missing) counted += m.result.bytes;
      o.onProgress?.(m.index + 1, counted);
    } else if (m.type === 'end') end();
  });
  worker.on('error', end);
  worker.on('exit', end);
  return { done, cancel: end };
}

// ─────────────────────────────── the scan ───────────────────────────────

export const entryId = (category: DiskCategoryId, p: string) => createHash('sha1').update(`${category}\0${process.platform === 'win32' ? p.toLowerCase() : p}`).digest('hex').slice(0, 12);

/** Places in a checkout where a worktree links to another checkout's folder. */
function linksIn(dir: string, out: Set<string>) {
  let list: import('node:fs').Dirent[];
  try {
    list = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const d of list) {
    const at = path.join(dir, d.name);
    if (d.isSymbolicLink()) {
      try {
        out.add(realpathSync.native(at));
      } catch {
        /* a dangling link */
      }
    } else if (d.isDirectory() && d.name !== '.git' && d.name !== 'node_modules') {
      // One level down: `mobile/node_modules` and the like.
      const inner = path.join(at, 'node_modules');
      try {
        if (lstatSync(inner).isSymbolicLink()) out.add(realpathSync.native(inner));
      } catch {
        /* none */
      }
    }
  }
}

/**
 * Folders another folder links to: every link or junction at the top of each known project and each
 * worktree of its repository (`git worktree list`), and their `node_modules` one level down, resolved.
 * Read at scan time and again before a move.
 */
export async function linkedTargets(projects: string[]): Promise<string[]> {
  const places = new Set<string>();
  for (const p of projects) {
    places.add(path.resolve(p));
    if (!existsSync(path.join(p, '.git'))) continue;
    const r = await runGit(p, ['worktree', 'list', '--porcelain'], { timeoutMs: 10_000, maxBytes: 1_000_000 });
    if (r.code === 0) for (const line of r.stdout.split(/\r?\n/)) if (line.startsWith('worktree ')) places.add(path.resolve(line.slice(9).trim()));
  }
  const out = new Set<string>();
  for (const w of places) linksIn(w, out);
  return [...out];
}

export interface ScanProgress {
  phase: string;
  done: number;
  total: number;
  bytes: number;
}

/** Everything that may be offered, with what was left out counted. */
export async function findCandidates(env: DiskEnv, programs: string[] | null, linked: readonly string[] = []): Promise<{ list: Candidate[]; skipped: number; places: number }> {
  const raw: Candidate[] = [];
  raw.push(...cachePlaces(env));
  const projects = [...new Set(env.projects().map((p) => path.resolve(p)))];
  for (const p of projects) {
    if (protectedReason(p, env)) continue;
    if (!existsSync(path.join(p, '.git'))) continue;
    raw.push(...(await projectBuilds(p)));
  }
  raw.push(...tempPlaces(env));
  raw.push(...sablePlaces(env));
  const list: Candidate[] = [];
  let skipped = 0;
  const seen = new Set<string>();
  for (const c of raw) {
    const key = fold(env.platform, c.path);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!existsSync(c.path)) continue;
    const why = refusal(c, env, programs, linked);
    if (why) {
      skipped++;
      continue;
    }
    list.push(c);
  }
  return { list, skipped, places: projects.length + cachePlaces(env).length + 2 };
}

/** Why a candidate is never offered (pure but for the look at the file system: links, checkouts). `linked`: folders another folder links to (`linkedTargets`). */
export function refusal(c: Candidate, env: DiskEnv, programs: string[] | null, linked: readonly string[] = []): string | undefined {
  // The temp folder and the update folder live under the home folder on Windows: only their own entries are allowed there.
  const tempOwn = c.category === 'temp' && fold(env.platform, path.dirname(c.path)) === fold(env.platform, env.temp);
  const sableOwn = c.category === 'sable' && fold(env.platform, path.dirname(c.path)) === fold(env.platform, path.join(env.temp, 'sable-update'));
  const cacheOwn = c.category === 'caches' && cachePlaces(env).some((k) => fold(env.platform, k.path) === fold(env.platform, c.path));
  const buildOwn = c.category === 'builds' && !!c.project && inside(c.project, c.path, env.platform) && !!buildWhy(path.basename(c.path));
  if (!tempOwn && !sableOwn && !cacheOwn && !buildOwn) return 'not in an allowed place';
  const prot = protectedReason(c.path, env);
  if (prot) return prot;
  if (!noLink(c.path)) return 'a link or junction';
  // A folder another folder links to (the main checkout's node_modules every worktree links to): never.
  if (linked.some((t) => inside(c.path, t, env.platform) || inside(t, c.path, env.platform))) return 'another folder links to it';
  if (!c.file && existsSync(path.join(c.path, '.git'))) return 'a checkout of its own';
  if (programs === null) return c.category === 'builds' ? 'running programs could not be read' : undefined;
  const exe = runningInside(c.path, programs, env.platform);
  if (exe) return 'a program in it is running';
  return undefined;
}

/** The report from what was measured. */
export function makeReport(o: { env: DiskEnv; list: Candidate[]; sizes: SizeResult[]; skipped: number; places: number; started: number; bin?: SizeResult[]; partial?: boolean }): DiskReport {
  const now = o.env.now();
  const entries: DiskEntry[] = [];
  let skipped = o.skipped;
  o.list.forEach((c, i) => {
    const s = o.sizes[i];
    if (!s || s.missing || s.bytes <= 0) return;
    // A temp entry counts only when nothing in it changed for the age bound (a walk cut short proves nothing).
    if (c.category === 'temp' && (s.partial || now - s.newest < o.env.tempAge)) {
      skipped++;
      return;
    }
    entries.push({ id: entryId(c.category, c.path), category: c.category, path: c.path, label: c.label, bytes: s.bytes, count: s.count, ...(s.newest ? { newest: Math.round(s.newest) } : {}), why: c.why, regen: c.regen, ...(c.project ? { project: c.project } : {}), ...(s.partial ? { partial: true } : {}), ...(c.category === 'builds' && path.basename(c.path).toLowerCase() === 'node_modules' ? { optIn: true } : {}) });
  });
  entries.sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category) || b.bytes - a.bytes);
  const categories: DiskCategory[] = [];
  for (const id of ORDER) {
    const mine = entries.filter((e) => e.category === id);
    if (!mine.length) continue;
    categories.push({ id, label: CATEGORY[id].label, why: CATEGORY[id].why, bytes: mine.reduce((n, e) => n + e.bytes, 0), count: mine.reduce((n, e) => n + e.count, 0), entries: mine.length });
  }
  const bin = o.bin?.length ? { bytes: o.bin.reduce((n, b) => n + (b.missing ? 0 : b.bytes), 0), count: o.bin.reduce((n, b) => n + (b.missing ? 0 : b.count), 0) } : undefined;
  return {
    id: createHash('sha1').update(`${now}\0${entries.length}`).digest('hex').slice(0, 10),
    at: now,
    ms: now - o.started,
    drives: readDrives(o.env.drives()),
    categories,
    entries,
    ...(bin ? { bin } : {}),
    places: o.places,
    skipped,
    ...(o.partial || entries.some((e) => e.partial) ? { partial: true } : {}),
  };
}

// ─────────────────────────────── the service ───────────────────────────────

const PHASE = { find: 'Looking in the known places', measure: 'Measuring' };

export class DiskCleaner {
  state: DiskState;
  private running?: { measure?: Measure; cancelled: boolean; promise: Promise<DiskReport | undefined> };
  private file: string;

  constructor(
    private env: DiskEnv,
    private o: { dir: string; emit: (state: DiskState) => void; log: (...a: unknown[]) => void; host?: () => DiskHost | undefined },
  ) {
    this.file = path.join(o.dir, 'state.json');
    this.state = { moved: [], canMove: false };
    try {
      const saved = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<DiskState>;
      if (saved.report && Array.isArray(saved.report.entries)) this.state.report = saved.report;
      if (Array.isArray(saved.moved)) this.state.moved = saved.moved.slice(-400);
    } catch {
      /* none yet */
    }
  }

  /** The state with what this bridge can do now. */
  snapshot(): DiskState {
    const host = this.o.host?.();
    return { ...this.state, canMove: !!host, ...(host ? {} : { whyNot: 'Moving to the Recycle Bin needs the desktop app.' }) };
  }

  private publish() {
    this.o.emit(this.snapshot());
  }

  private save() {
    try {
      mkdirSync(this.o.dir, { recursive: true });
      const { report, moved } = this.state;
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ report: report ? { ...report, entries: report.entries.slice(0, 600) } : undefined, moved: moved.slice(-400) }));
      renameSync(tmp, this.file);
    } catch (err) {
      this.o.log('disk: the state could not be saved:', (err as Error).message);
    }
  }

  get scanning() {
    return !!this.running;
  }

  /** Runs a scan, or joins the one running. Resolves with the report (undefined when cancelled before any). */
  scan(): Promise<DiskReport | undefined> {
    if (this.running) return this.running.promise;
    const run: { measure?: Measure; cancelled: boolean; promise: Promise<DiskReport | undefined> } = { cancelled: false, promise: Promise.resolve(undefined) };
    this.running = run;
    const started = this.env.now();
    const progress = (p: ScanProgress) => {
      this.state = { ...this.state, scanning: { ...p, startedAt: started } };
      this.publish();
    };
    run.promise = (async () => {
      try {
        progress({ phase: PHASE.find, done: 0, total: 0, bytes: 0 });
        const programs = await this.env.processes();
        const linked = await linkedTargets(this.env.projects());
        const { list, skipped, places } = await findCandidates(this.env, programs, linked);
        if (run.cancelled) return undefined;
        const bins = this.env.bins().filter((b) => existsSync(b));
        const targets: SizeTarget[] = [...list.map((c) => ({ path: c.path })), ...bins.map((b) => ({ path: b, quiet: true }))];
        progress({ phase: PHASE.measure, done: 0, total: targets.length, bytes: 0 });
        let lastEmit = 0;
        const m = measure(targets, {
          maxEntries: this.env.maxEntries,
          maxMs: this.env.maxMs,
          onProgress: (done, bytes) => {
            const t = Date.now();
            if (t - lastEmit < 150 && done < targets.length) return;
            lastEmit = t;
            progress({ phase: PHASE.measure, done: Math.min(done, targets.length), total: targets.length, bytes });
          },
        });
        run.measure = m;
        const all = await m.done;
        if (run.cancelled) return undefined;
        const report = makeReport({ env: this.env, list, sizes: all.slice(0, list.length), skipped, places, started, bin: all.slice(list.length), partial: all.slice(0, list.length).some((s) => s.partial) });
        this.state = { ...this.state, report, scanning: undefined };
        this.save();
        return report;
      } catch (err) {
        this.o.log('disk: the scan failed:', (err as Error).message);
        return undefined;
      } finally {
        if (this.running === run) this.running = undefined;
        this.state = { ...this.state, scanning: undefined };
        this.publish();
      }
    })();
    return run.promise;
  }

  cancel() {
    const r = this.running;
    if (!r) return;
    r.cancelled = true;
    r.measure?.cancel();
  }

  /**
   * The person's click: each item as the card showed it, checked again right before it moves (same
   * path as the report's entry, still allowed, not a link, no running program in it, size within what
   * was shown), then moved to the Recycle Bin by the desktop shell, one at a time.
   */
  async move(items: { id: string; path: string; bytes: number }[]): Promise<DiskMoveResult> {
    const host = this.o.host?.();
    const refused: { id: string; why: string }[] = [];
    const moved: DiskMoved[] = [];
    if (!host) return { state: this.snapshot(), moved, refused: items.map((i) => ({ id: i.id, why: 'Moving to the Recycle Bin needs the desktop app.' })) };
    if (this.running) return { state: this.snapshot(), moved, refused: items.map((i) => ({ id: i.id, why: 'A scan is running.' })) };
    const programs = await this.env.processes();
    for (const item of items.slice(0, 500)) {
      const why = await this.check(item, programs);
      if (why) {
        refused.push({ id: item.id, why });
        continue;
      }
      const entry = this.state.report!.entries.find((e) => e.id === item.id)!;
      try {
        await host.trash(entry.path);
        const m: DiskMoved = { id: entry.id, path: entry.path, bytes: entry.bytes, at: this.env.now() };
        moved.push(m);
        this.state = { ...this.state, moved: [...this.state.moved, m].slice(-400) };
        this.publish();
      } catch (err) {
        refused.push({ id: item.id, why: `It could not be moved: ${(err as Error).message}` });
      }
    }
    this.save();
    this.publish();
    return { state: this.snapshot(), moved, refused };
  }

  /** Why one item may not move now, or undefined. */
  async check(item: { id: string; path: string; bytes: number }, programs: string[] | null): Promise<string | undefined> {
    const entry = this.state.report?.entries.find((e) => e.id === item.id);
    if (!entry) return 'It is not in the last scan.';
    if (this.state.moved.some((m) => m.id === entry.id && m.path === entry.path && m.at >= (this.state.report?.at ?? 0))) return 'It was moved already.';
    if (fold(this.env.platform, entry.path) !== fold(this.env.platform, item.path) || entry.id !== entryId(entry.category, item.path)) return 'Its path is not the one the scan found.';
    if (typeof item.bytes !== 'number' || item.bytes !== entry.bytes) return 'Its size is not the one the card showed.';
    if (programs === null) return 'Sable could not read which programs run now.';
    const cand: Candidate = { category: entry.category, path: entry.path, label: entry.label, why: entry.why, regen: entry.regen, ...(entry.project ? { project: entry.project } : {}) };
    try {
      cand.file = !lstatSync(entry.path).isDirectory();
    } catch {
      return 'It is gone.';
    }
    const linked = await linkedTargets([...new Set([...this.env.projects(), ...(entry.project ? [entry.project] : [])])]);
    const why = refusal(cand, this.env, programs, linked);
    if (why) return `Left where it is: ${why}.`;
    if (entry.category === 'builds' && (!entry.project || !(await stillIgnored(entry.project, entry.path)))) return 'Git no longer ignores it, or tracks something in it.';
    // Measured again: never more than was shown (a little growth of a cache is fine), and temp still old.
    const [now] = await measure([{ path: entry.path }], { maxEntries: this.env.maxEntries, maxMs: 30_000 }).done;
    if (now.missing) return 'It is gone.';
    if (now.partial) return 'It is too large to measure again now.';
    if (now.bytes > entry.bytes * 1.02 + 1_048_576) return 'It grew since the scan: scan again first.';
    if (entry.category === 'temp' && this.env.now() - now.newest < this.env.tempAge) return 'Something in it changed this week.';
    return undefined;
  }
}

// ─────────────────────────────── for the agent ───────────────────────────────

export function bytesText(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
}

function ago(ms: number, now: number): string {
  const d = Math.floor((now - ms) / 86_400_000);
  if (d < 1) return 'today';
  if (d === 1) return 'yesterday';
  if (d < 60) return `${d} days ago`;
  return `${Math.round(d / 30)} months ago`;
}

/** The report as the agent reads it: every entry with its id, size, age and why. */
export function reportText(r: DiskReport, moved: DiskMoved[] = []): string {
  const gone = new Set(moved.filter((m) => m.at >= r.at).map((m) => m.id));
  const lines: string[] = [];
  lines.push(`Scan finished ${new Date(r.at).toISOString()} in ${(r.ms / 1000).toFixed(1)} s${r.partial ? ' (cut short at its bound: sizes are at least these)' : ''}.`);
  if (r.drives.length) lines.push(`Free space: ${r.drives.map((d) => `${d.root} ${bytesText(d.free)} free of ${bytesText(d.total)}`).join('; ')}.`);
  if (r.bin) lines.push(`Recycle Bin: ${bytesText(r.bin.bytes)} (information only; Sable never empties it).`);
  const total = r.entries.filter((e) => !gone.has(e.id)).reduce((n, e) => n + e.bytes, 0);
  lines.push(`Regenerable in all: ${bytesText(total)} in ${r.entries.length} items. ${r.skipped} candidates were left out (links, running programs, tracked or protected places).`);
  for (const c of r.categories) {
    lines.push('', `${c.label}: ${bytesText(c.bytes)} in ${c.entries} items. ${c.why}`);
    for (const e of r.entries.filter((x) => x.category === c.id).slice(0, 80)) {
      lines.push(`- [${e.id}] ${e.label} · ${bytesText(e.bytes)} · ${e.count.toLocaleString('en-US')} files${e.newest ? ` · newest ${ago(e.newest, r.at)}` : ''} · ${e.path}${gone.has(e.id) ? ' · already in the Recycle Bin' : ''}${e.optIn ? ' · left unticked on the card: a reinstall takes time' : ''}. ${e.regen}`);
    }
  }
  lines.push('', 'To put a selection in front of the person, call disk_propose with the ids in brackets. Only the person can move items, with the button on the card.');
  return lines.join('\n');
}

// ─────────────────────────────── on the app ───────────────────────────────

/** The Disk cleaner chat's brief, appended to its agent's system prompt (paid for on every turn: short). */
export function diskBrief(): string {
  return [
    '<disk_cleaner>',
    "This is Sable's Disk cleaner chat. You are a calm, precise expert on disk space for this computer. Sable (the desktop app the person uses) scans for you; you never delete anything and never run commands that delete, move or empty anything.",
    'Call disk_scan first (it is read-only and bounded; it reads the last scan when it is recent unless you ask for a fresh one). It lists package caches, build output git ignores in the projects Sable knows, temporary files older than a week and old Sable installers, each with an id, its size and why it is safe, plus the free space of each drive and the Recycle Bin.',
    'Then call disk_propose with the ids worth freeing (the biggest safe wins first; leave out what the person likely needs soon, such as the node_modules of a project they work in today, and say so). Sable shows them on a card where the person ticks what to move and moves it to the Recycle Bin with one click. Nothing you say can move anything.',
    'Answer in a few plain sentences: how much can be freed, where the big part is, what to keep. Sizes as Sable gives them. Never suggest system folders, documents or anything outside the scan.',
    '</disk_cleaner>',
  ].join('\n');
}

const cleaners = new WeakMap<App, DiskCleaner>();
const hosts = new WeakMap<App, DiskHost>();

/** The desktop shell's Recycle Bin (`serve.ts`); none in a dev or standalone bridge. */
export function setDiskHost(app: App, host?: DiskHost) {
  if (host) hosts.set(app, host);
  else hosts.delete(app);
  const c = cleaners.get(app);
  if (c) app.emit({ type: 'disk.updated', state: c.snapshot() });
}

/** Tests: the environment the next app's cleaner is made with. */
let nextEnv: ((app: App) => DiskEnv) | undefined;
export function diskEnvForTests(make?: (app: App) => DiskEnv) {
  nextEnv = make;
}

/**
 * Checks of the packaged app (off-screen, `SABLE_DEMO=1`): `SABLE_DISK_ROOT` names a fixture folder and the
 * scan looks there only, in place of this machine's roots: its `home` (caches under `home/AppData/Local`
 * on Windows), `temp` and every folder in `projects`. Ignored without `SABLE_DEMO=1`.
 */
export function fixtureRoot(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const root = env.SABLE_DEMO === '1' ? env.SABLE_DISK_ROOT?.trim() : undefined;
  return root && path.isAbsolute(root) && existsSync(root) ? path.resolve(root) : undefined;
}

export function fixtureEnv(root: string, data: string): DiskEnv {
  const home = path.join(root, 'home');
  const projectsDir = path.join(root, 'projects');
  return {
    platform: process.platform,
    home,
    local: process.platform === 'win32' ? path.join(home, 'AppData', 'Local') : undefined,
    temp: path.join(root, 'temp'),
    data,
    protect: [path.join(home, '.sable'), path.join(home, '.claude'), path.join(home, '.codex')],
    projects: () => {
      try {
        return readdirSync(projectsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(projectsDir, d.name));
      } catch {
        return [];
      }
    },
    processes: () => runningPrograms(process.platform),
    drives: () => [path.parse(root).root],
    bins: () => [],
    version: VERSION,
    now: Date.now,
    tempAge: WEEK,
    maxEntries: 200_000,
    maxMs: 30_000,
  };
}

/** The project folders Sable knows: every chat's folder and every folder in the sidebar, outside Sable's data. */
function knownProjects(app: App): string[] {
  const out = new Set<string>();
  for (const p of app.store.state.projects ?? []) if (!p.hidden) out.add(p.path);
  for (const rt of app.sessions.values()) if (!rt.meta.chat && !rt.meta.custom && !rt.meta.disk) out.add(rt.meta.cwd);
  return [...out].filter((p) => !inside(app.store.dir, p));
}

export function diskOf(app: App): DiskCleaner {
  let c = cleaners.get(app);
  if (!c) {
    const fixture = fixtureRoot();
    if (fixture) app.log(`disk: the scan looks only at the fixture root ${fixture} (SABLE_DISK_ROOT with SABLE_DEMO=1)`);
    const env =
      nextEnv?.(app) ??
      (fixture ? fixtureEnv(fixture, app.store.dir) : undefined) ??
      defaultEnv({
        data: app.store.dir,
        protect: (app.store.state.accounts ?? []).map((a) => a.dir).filter((d): d is string => !!d),
        projects: () => knownProjects(app),
        version: VERSION,
      });
    c = new DiskCleaner(env, { dir: path.join(app.store.dir, 'disk'), emit: (state) => app.emit({ type: 'disk.updated', state }), log: app.log, host: () => hosts.get(app) });
    cleaners.set(app, c);
    const made = c;
    app.onDispose(() => made.cancel());
  }
  return c;
}

/** The agents whose Disk cleaner chat gets the brief and the tools. */
const BRIEFED: readonly ProviderId[] = ['claude', 'codex'];
export const DISK_AGENT_ONLY = 'The Disk cleaner runs with Claude Code or Codex.';
export const DISK_FIRST_MESSAGE = 'Find what I can clean up on this computer.';

export function diskAgent(provider: ProviderId): boolean {
  return BRIEFED.includes(provider) || provider === 'demo';
}

function diskChat(app: App): SessionMeta | undefined {
  let best: SessionMeta | undefined;
  for (const rt of app.sessions.values()) {
    const m = rt.meta;
    if (m.disk && diskAgent(m.provider) && !m.archived && (!best || m.createdAt > best.createdAt)) best = m;
  }
  return best;
}

/** What the agent's two tools do (never a move: `disk_scan` reads, `disk_propose` only checks ids for the card). */
export async function runDiskTool(app: App, meta: Pick<SessionMeta, 'disk'>, tool: 'disk_scan' | 'disk_propose', args: unknown): Promise<{ ok: boolean; text: string }> {
  if (!meta.disk) return { ok: false, text: 'The disk tools work only in the Disk cleaner chat.' };
  const c = diskOf(app);
  const a = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
  if (tool === 'disk_scan') {
    const recent = !!c.state.report && Date.now() - c.state.report.at < 10 * 60_000;
    const report = a.fresh === true || !recent ? await c.scan() : c.state.report;
    if (!report) return { ok: false, text: 'The scan was stopped before it finished.' };
    return { ok: true, text: reportText(report, c.state.moved) };
  }
  const ids = Array.isArray(a.ids) ? a.ids.filter((x): x is string => typeof x === 'string') : [];
  const report = c.state.report;
  if (!report) return { ok: false, text: 'There is no scan yet: call disk_scan first.' };
  const known = ids.filter((id) => report.entries.some((e) => e.id === id));
  const unknown = ids.filter((id) => !known.includes(id));
  if (!known.length) return { ok: false, text: 'None of these ids is in the last scan: use the ids in brackets from disk_scan.' };
  const bytes = report.entries.filter((e) => known.includes(e.id)).reduce((n, e) => n + e.bytes, 0);
  return { ok: true, text: `The card shows ${known.length} items, ${bytesText(bytes)} in all. The person ticks what to move and moves it to the Recycle Bin themselves; nothing moves until they click.${unknown.length ? ` Not in the scan, left out: ${unknown.join(', ')}.` : ''}` };
}

export function registerDisk(app: App) {
  const c = diskOf(app);
  app.register('disk.state', () => c.snapshot());
  app.register('disk.scan', () => {
    void c.scan();
    return c.snapshot();
  });
  app.register('disk.cancel', () => {
    c.cancel();
    return c.snapshot();
  });
  app.register('disk.move', async ({ items }) => {
    const list = Array.isArray(items) ? items.filter((i) => i && typeof i.id === 'string' && typeof i.path === 'string' && typeof i.bytes === 'number') : [];
    return c.move(list);
  });
  app.register('disk.open', async ({ text, provider }) => {
    let meta = diskChat(app);
    let snap: SessionSnapshot;
    let fresh = false;
    if (meta) snap = await app.call('session.snapshot', { sessionId: meta.id });
    else {
      const settings = app.store.state.settings;
      if (provider && (!diskAgent(provider) || !app.providers.has(provider))) throw new Error(DISK_AGENT_ONLY);
      const pick = provider ?? [settings.defaultProvider, ...BRIEFED].find((p): p is ProviderId => BRIEFED.includes(p) && app.providers.has(p));
      if (!pick) throw new Error(DISK_AGENT_ONLY);
      const dir = path.join(app.store.dir, 'disk', 'chat');
      mkdirSync(dir, { recursive: true });
      snap = await app.startSession({ provider: pick, cwd: dir, title: 'Disk cleaner' }, { disk: true });
      meta = snap.session;
      fresh = true;
    }
    const say = text?.trim() || (fresh ? DISK_FIRST_MESSAGE : '');
    if (say) await app.call('session.send', { sessionId: meta.id, text: say });
    return snap;
  });
}
