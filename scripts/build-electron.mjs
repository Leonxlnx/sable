// Bundles the desktop shell: electron/main.ts (with the server, ws and the Agent SDK's JavaScript)
// -> dist-electron/app.cjs, loaded by dist-electron/main.cjs (written below: it turns on Node's compile
// cache first), the Agent SDK with zod -> dist-electron/sdk.cjs (read on first use, see LAZY below),
// electron/preload.ts -> dist-electron/preload.cjs. Run after `vite build` (see `pnpm desktop:build`).
// The bundles need nothing from node_modules at runtime.
//
// The SDK starts a native Claude Code binary from its platform package; that binary is staged in
// dist-resources/claude/ (a hard link, so no copy of its ~370 MB) and shipped by electron-builder as
// an extra resource. electron/main.ts points SABLE_CLAUDE_BIN at it.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist-electron');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: 'linked',
  logLevel: 'warning',
  absWorkingDir: root,
};

/*
 * The Agent SDK and zod (Claude Code's tools are defined with it) are most of the shell's code: about
 * 2.3 MB of 3.7. They go into a bundle of their own, sdk.cjs, read the first time Claude Code is used
 * (a session, a sign-in, its models), not while the app starts. The main bundle gets a stand-in for
 * each: its exports are the real ones, read from sdk.cjs on first access (one zod for both).
 */
const LAZY = { '@anthropic-ai/claude-agent-sdk': 'sdk', zod: 'zod' };
const lazyKeys = Object.fromEntries(await Promise.all(Object.keys(LAZY).map(async (name) => [name, Object.keys(await import(name))])));
const lazyPackages = {
  name: 'sable:lazy-sdk',
  setup(b) {
    b.onResolve({ filter: /^(@anthropic-ai\/claude-agent-sdk|zod)$/ }, (a) => ({ path: a.path, namespace: 'sable-lazy' }));
    b.onResolve({ filter: /^\.\/sdk\.cjs$/ }, () => ({ path: './sdk.cjs', external: true }));
    b.onLoad({ filter: /.*/, namespace: 'sable-lazy' }, (a) => ({
      loader: 'js',
      resolveDir: out,
      contents: `// Stand-in for ${a.path}: sdk.cjs is read the first time one of its exports is.
let real;
const load = () => {
  if (real) return real;
  // A start-up mark (server/util/boot.ts): when the SDK was first needed.
  if (process.env.SABLE_BOOT_TRACE === '1') console.log('[boot] sdk:load ' + (performance.timeOrigin + performance.now()).toFixed(1));
  return (real = require('./sdk.cjs'));
};
for (const k of ${JSON.stringify(lazyKeys[a.path])}) Object.defineProperty(module.exports, k, { enumerable: true, get: () => load().${LAZY[a.path]}[k] });
`,
    }));
  },
};

await Promise.all([
  build({
    ...common,
    entryPoints: ['electron/main.ts'],
    outfile: path.join(out, 'app.cjs'),
    plugins: [lazyPackages],
    // ws tries its optional native add-ons in a try/catch and falls back to JavaScript without them.
    external: ['electron', 'bufferutil', 'utf-8-validate'],
    // Server modules (and the SDK) locate files next to themselves through import.meta.url; in the
    // bundle that is the bundle's own location, so the files they read are copied next to it below.
    define: { 'import.meta.url': '__bundleUrl' },
    // __sableT0: when the bundle starts to run (a start-up mark, server/util/boot.ts).
    banner: { js: "globalThis.__sableT0 = performance.timeOrigin + performance.now();\nconst __bundleUrl = require('node:url').pathToFileURL(__filename).href;" },
    legalComments: 'none',
  }),
  build({
    ...common,
    stdin: { contents: "export * as sdk from '@anthropic-ai/claude-agent-sdk';\nexport * as zod from 'zod';\n", resolveDir: root, sourcefile: 'sdk-entry.js' },
    outfile: path.join(out, 'sdk.cjs'),
    define: { 'import.meta.url': '__bundleUrl' },
    banner: { js: "const __bundleUrl = require('node:url').pathToFileURL(__filename).href;" },
    legalComments: 'none',
  }),
  build({
    ...common,
    entryPoints: ['electron/preload.ts'],
    outfile: path.join(out, 'preload.cjs'),
    external: ['electron'],
  }),
]);

/*
 * The entry (package.json main): Node's compile cache for the bundle, then the bundle. Compiling the
 * 3.6 MB bundle is a good part of the shell's start; with the cache a start after the first reads it
 * compiled (the cache checks the source, so an update simply compiles again). The folder is the
 * window's profile folder, chosen as in electron/main.ts (SABLE_USER_DATA, SABLE_HOME, else Sable's
 * own under the user's app data); main.ts writes the cache out once the window is up.
 */
writeFileSync(
  path.join(out, 'main.cjs'),
  `'use strict';
// Generated by scripts/build-electron.mjs: Node's compile cache, then the bundle (app.cjs).
globalThis.__sableT00 = performance.timeOrigin + performance.now();
try {
  const path = require('node:path');
  const { app } = require('electron');
  const env = process.env;
  const profile = env.SABLE_USER_DATA ? path.resolve(env.SABLE_USER_DATA) : env.SABLE_HOME ? path.join(env.SABLE_HOME, 'desktop') : path.join(app.getPath('appData'), 'Sable');
  require('node:module').enableCompileCache?.(path.join(profile, 'compile-cache'));
} catch {
  /* runs without the cache */
}
require('./app.cjs');
`,
);

copyFileSync(path.join(root, 'server/providers/demo-content.md'), path.join(out, 'demo-content.md'));
copyFileSync(path.join(root, 'build/icon.png'), path.join(out, 'icon.png'));
copyFileSync(path.join(root, 'build/icon.ico'), path.join(out, 'icon.ico'));
if (existsSync(path.join(root, 'build/icon-mac.png'))) copyFileSync(path.join(root, 'build/icon-mac.png'), path.join(out, 'icon-mac.png'));

/*
 * The Customize chat's reference (server/services/custom.ts): CLAUDE.md and every stylesheet of the
 * interface by its path under src/, staged in dist-resources/reference/ and shipped as an extra
 * resource (a real folder, so an agent can read it; the bridge copies it into <data>/custom/reference).
 */
const reference = path.join(root, 'dist-resources/reference');
rmSync(reference, { recursive: true, force: true });
mkdirSync(path.join(reference, 'styles'), { recursive: true });
copyFileSync(path.join(root, 'CLAUDE.md'), path.join(reference, 'CLAUDE.md'));
const stageCss = (rel) => {
  for (const e of readdirSync(path.join(root, 'src', rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) stageCss(r);
    else if (e.name.endsWith('.css')) {
      mkdirSync(path.dirname(path.join(reference, 'styles', r)), { recursive: true });
      copyFileSync(path.join(root, 'src', r), path.join(reference, 'styles', r));
    }
  }
};
stageCss('');

/*
 * The web client of web access (server/services/web-remote.ts serves it from resources/web): the phone
 * app's web build (mobile/vite.web.config.ts -> mobile/dist-web), built here with the root's own Vite from
 * the mobile folder (what mobile's `build:web` does, without its type-check: the root's tsc covers the
 * shared code), staged in dist-resources/web/ and shipped as an extra resource (resources/web/index.html,
 * resources/web/assets/). It needs mobile/'s packages: without them (a fresh clone, the Mac workflow) or
 * when the build fails the folder stays empty, the app works and web access says it is not included
 * (`web.state` `assets: false`). Once WEB_SHIPS is true a build without the client is an error.
 */
const webOut = path.join(root, 'dist-resources/web');
rmSync(webOut, { recursive: true, force: true });
mkdirSync(webOut, { recursive: true });
const mobile = path.join(root, 'mobile');
const webShips = /^export const WEB_SHIPS = true;/m.test(readFileSync(path.join(root, 'shared/protocol.ts'), 'utf8'));
let noWeb;
if (!existsSync(path.join(mobile, 'node_modules/react/package.json'))) noWeb = "mobile/'s packages are not installed";
else {
  const web = spawnSync(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'vite.web.config.ts', '--configLoader', 'runner', '--logLevel', 'warn'], {
    cwd: mobile,
    stdio: 'inherit',
  });
  // Then the desktop's own interface for a tablet or a computer (vite.web-desk.config.ts, into dist-web/desk),
  // which the phone build's first module chooses by the screen (mobile/src/web/desk-choice.ts).
  const desk = web.status === 0 && spawnSync(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'vite.web-desk.config.ts', '--configLoader', 'runner', '--logLevel', 'warn'], {
    cwd: root,
    stdio: 'inherit',
  });
  if (web.status !== 0 || !existsSync(path.join(mobile, 'dist-web/index.html'))) noWeb = 'its build failed';
  else if (!desk || desk.status !== 0 || !existsSync(path.join(mobile, 'dist-web/desk/index.html'))) noWeb = 'the desktop interface for browsers failed to build';
  else cpSync(path.join(mobile, 'dist-web'), webOut, { recursive: true });
}
if (noWeb && webShips) throw new Error(`Web access ships (WEB_SHIPS) but its web client was not built: ${noWeb}.`);
if (noWeb) console.warn(`No web client in this build (${noWeb}): web access will say it is not included.`);

/* ── the Claude Code binary ── */

const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
const platformPkg = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`;
// The platform package is the SDK's own optional dependency, so resolve it from the SDK's real folder.
const sdkDir = realpathSync(path.join(root, 'node_modules/@anthropic-ai/claude-agent-sdk'));
let source;
try {
  source = createRequire(path.join(sdkDir, 'package.json')).resolve(`${platformPkg}/${exe}`);
} catch {
  throw new Error(`${platformPkg} is not installed; run pnpm install (it is an optional dependency of the Agent SDK).`);
}
const staged = path.join(root, 'dist-resources/claude', exe);
// A hard link is the same file; a fallback copy is compared by size (each SDK release changes it).
const same = (a, b) => existsSync(b) && (statSync(a).ino === statSync(b).ino || statSync(a).size === statSync(b).size);
if (!same(source, staged)) {
  rmSync(path.dirname(staged), { recursive: true, force: true });
  mkdirSync(path.dirname(staged), { recursive: true });
  try {
    linkSync(source, staged);
  } catch {
    copyFileSync(source, staged); // another volume: a real copy
  }
}

console.log('Built dist-electron/main.cjs (app.cjs) and dist-electron/preload.cjs; staged dist-resources/claude/' + exe + ', dist-resources/reference/' + (noWeb ? '' : ' and dist-resources/web/'));
