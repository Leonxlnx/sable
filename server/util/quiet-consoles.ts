import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/**
 * No console windows from an agent's background programs (Windows).
 *
 * An agent's own process has a console nobody sees, and what it starts shares it. A program started
 * `detached` (a dev server, a watcher, a render queue that outlives its command) has no console at all,
 * and Windows then opens a visible one for every console program it starts (`node`, `git`, `ffmpeg`):
 * a black window over whatever the person is doing, for as long as that program runs. Sable cannot see
 * those starts, they happen two processes away. So every Node process under an agent loads the few lines
 * below first (`NODE_OPTIONS --require`, which every program it starts inherits): a Node process without
 * a console starts its console programs hidden, as if it had said `windowsHide: true` itself.
 *
 * What it leaves alone: a process that has a console (its children share it, nothing opens), a start that
 * says `windowsHide` itself (`spawnSync` and its kin; the asynchronous ones do not tell unset from false),
 * a detached start (it gets no console of its own), and a program with a window of its own (a browser, an
 * editor: told by the subsystem in its file), which would otherwise start unseen.
 *
 * The file must exist for as long as anything runs with this environment, since Node refuses to start
 * without it: it stays in Sable's data folder and is never removed. It is plain old JavaScript: it runs in
 * whatever Node a project uses.
 */
export const QUIET_CONSOLES = `'use strict';
// Written by Sable. Programs an agent starts in the background open no console windows (Windows only).
// Every Node process under an agent loads this file: do not remove it while an agent's programs run.
if (process.platform === 'win32') {
  try {
    var cp = require('child_process');
    var fs = require('fs');
    var path = require('path');
    var alone;
    // Whether this process has no console: then each console program it starts would open a window.
    var noConsole = function () {
      if (alone === undefined) {
        try { fs.closeSync(fs.openSync('\\\\\\\\.\\\\CONOUT$', 'r+')); alone = false; } catch (e) { alone = true; }
      }
      return alone;
    };
    var kinds = Object.create(null);
    // Whether a file is a program with windows of its own (PE subsystem 2). Undefined: no such file.
    var windowed = function (file) {
      if (file in kinds) return kinds[file];
      var fd, kind;
      try {
        fd = fs.openSync(file, 'r');
        var b = Buffer.alloc(4096);
        var n = fs.readSync(fd, b, 0, 4096, 0);
        var at = n > 64 && b.readUInt16LE(0) === 0x5a4d ? b.readUInt32LE(0x3c) : -1;
        kind = at > 0 && at + 94 <= n && b.readUInt32LE(at) === 0x4550 && b.readUInt16LE(at + 92) === 2;
      } catch (e) {
        if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR' || e.code === 'EISDIR')) return undefined;
        kind = false;
      } finally {
        if (fd !== undefined) try { fs.closeSync(fd); } catch (e) { /* read already */ }
      }
      return (kinds[file] = kind);
    };
    // The program as Windows would find it: as named, then with .com and .exe, in the folder, then on PATH.
    var opensWindow = function (file, cwd, env) {
      file = String(file).replace(/^"|"$/g, '');
      var from = cwd ? String(cwd) : process.cwd();
      var list = '';
      if (!/[\\\\/]/.test(file)) for (var k in env) if (/^path$/i.test(k)) { list = String(env[k]); break; }
      var dirs = [from].concat(list ? list.split(';') : []);
      var ends = /\\.[^.\\\\/]+$/.test(file) ? ['', '.com', '.exe'] : ['.com', '.exe'];
      for (var i = 0; i < dirs.length; i++) {
        if (!dirs[i]) continue;
        for (var j = 0; j < ends.length; j++) {
          var is = windowed(path.resolve(from, dirs[i].replace(/"/g, ''), file + ends[j]));
          if (is !== undefined) return is;
        }
      }
      return false;
    };
    var hide = function (file, o) {
      try { return !o.detached && noConsole() && !opensWindow(file, o.cwd, o.env || process.env); } catch (e) { return false; }
    };
    // spawn, exec, execFile and fork all end here, with the shell already put in as the program.
    var start = cp.ChildProcess.prototype.spawn;
    cp.ChildProcess.prototype.spawn = function spawn(o) {
      if (o && typeof o === 'object' && !o.windowsHide && typeof o.file === 'string' && hide(o.file, o)) o.windowsHide = true;
      return start.apply(this, arguments);
    };
    var wrap = function (name, shell) {
      var real = cp[name];
      var made = function (file) {
        var args = Array.prototype.slice.call(arguments);
        var at = !shell && Array.isArray(args[1]) ? 2 : 1;
        if (!shell && at === 1 && args[1] == null && args[2] && typeof args[2] === 'object') at = 2;
        var o = args[at];
        if (typeof file === 'string' && (o == null || (typeof o === 'object' && o.windowsHide === undefined))) {
          if (hide(shell || (o && o.shell) ? process.env.comspec || 'cmd.exe' : file, o || {})) args[at] = Object.assign({}, o, { windowsHide: true });
        }
        return real.apply(this, args);
      };
      Object.defineProperty(made, 'name', { value: name });
      cp[name] = made;
    };
    wrap('spawnSync', false);
    wrap('execFileSync', false);
    wrap('execSync', true);
    // import { spawnSync } from 'node:child_process' reads the same functions.
    var sync = require('module').syncBuiltinESMExports;
    if (sync) sync();
  } catch (e) { /* the program runs as it would without this file */ }
}
`;

/** Puts the file in `dir` when it is missing or another version's; its path, or null when that failed. */
export function quietConsolesFile(dir: string): string | null {
  const file = path.join(dir, 'quiet-consoles.cjs');
  const same = () => {
    try {
      return readFileSync(file, 'utf8') === QUIET_CONSOLES;
    } catch {
      return false;
    }
  };
  if (same()) return file;
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(tmp, QUIET_CONSOLES);
    // One rename: a Node process that starts meanwhile reads the old file or the new one, never half of it.
    renameSync(tmp, file);
  } catch {
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* nothing was written */
    }
  }
  return same() ? file : null;
}

/** One `--require` for NODE_OPTIONS: forward slashes (a backslash escapes there), quoted for a space. */
export const requireOption = (file: string) => {
  const p = file.replace(/\\/g, '/');
  return `--require ${/\s/.test(p) ? `"${p}"` : p}`;
};

let folder: string | undefined;

/** Turns it on for the agents of this process, with the file in Sable's data folder. The desktop app does. */
export function useQuietConsoles(home: string | undefined) {
  folder = home && path.join(path.resolve(home), 'agents');
}

/**
 * What an agent is told where this is on: the file above reaches the programs Node starts, not a window
 * the agent opens itself (PowerShell's Start-Process, Python's own flags).
 */
export function quietProgramsPrompt(platform: string = process.platform): string {
  if (!folder || platform !== 'win32') return '';
  return 'On this Windows computer nothing you run may open a console window over the person\'s work. Start servers, watchers and other background programs without a window (`Start-Process -WindowStyle Hidden`, `windowsHide: true` in Node, `CREATE_NO_WINDOW` in Python), unless the person asks to see one.';
}

/**
 * An agent's environment with the file above in its NODE_OPTIONS, after what is already there. Unchanged
 * when it is not turned on, on other systems, and when the file could not be put in place.
 *
 * `sandboxed`: the agent may run its commands as another Windows user (Codex's elevated sandbox), who
 * reads the person's own profile folder but not every place a data folder can be moved to. A Node that
 * cannot read the file does not start at all, so there it is only used from inside the profile.
 */
export function quietConsoles<E extends Record<string, string | undefined>>(env: E, opts: { sandboxed?: boolean; platform?: string; profile?: string } = {}): E {
  if (!folder || (opts.platform ?? process.platform) !== 'win32') return env;
  if (opts.sandboxed) {
    const from = path.relative(opts.profile ?? homedir(), folder);
    if (!from || from.startsWith('..') || path.isAbsolute(from)) return env;
  }
  const file = quietConsolesFile(folder);
  if (!file) return env;
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'NODE_OPTIONS') ?? 'NODE_OPTIONS';
  const had = env[key]?.trim() ?? '';
  const option = requireOption(file);
  if (had.includes(option)) return env;
  return { ...env, [key]: had ? `${had} ${option}` : option };
}
