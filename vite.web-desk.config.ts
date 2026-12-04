import { defineConfig, normalizePath, type PluginOption } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * The desktop's own interface for a paired browser (web access; brief F, scratch/day9/PLAN-web-desk.md).
 * Built after the phone's web build (mobile/vite.web.config.ts) into its `desk/` folder, so one folder is
 * served (resources/web): `/` is the phone's build, whose first module chooses (mobile/src/web/main.ts:
 * a tablet or a computer with a pairing kept goes to `/desk/index.html`, a phone's browser stays).
 *
 * What differs from the desktop's build (vite.config.ts):
 * - `src/lib/bridge.ts` is replaced by `src/web/bridge-web.ts` (the sealed channel of the phone's code,
 *   the desk dialect): every importer of the bridge gets it, no file of the window branches on it.
 * - No boot script (src/boot.ts opens the local socket and the launch light), no custom stylesheet.
 * - `localStorage` is the page's own storage (as in the phone's web build): drafts, sends and caches live
 *   as long as the page; only the pairing reaches the browser's storage (`window.localStorage`, in
 *   mobile/src/web/plugins.ts). `tests/web-desk-build.test.ts` holds that.
 * - The phone's Capacitor imports (reached through its connection code) are stood in for.
 */
function bridgeSwap(): PluginOption {
  const real = path.normalize(r('./src/lib/bridge.ts')).toLowerCase();
  // Vite's own form of the id (forward slashes): a module that imports bridge-web.ts by its path gets the same
  // one module, never a second copy with a Bridge of its own.
  const web = normalizePath(r('./src/web/bridge-web.ts'));
  return {
    name: 'sable:web-bridge',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!/(^|[\\/])bridge(\.ts)?$/.test(source)) return null;
      const hit = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (hit && path.normalize(hit.id.split('?')[0]).toLowerCase() === real) return web;
      return null;
    },
  };
}

export default defineConfig({
  root: r('./src/web'),
  base: '/desk/',
  publicDir: r('./public'),
  plugins: [bridgeSwap(), react()],
  resolve: {
    alias: [
      { find: /^@capacitor\/.+$/, replacement: r('./mobile/src/web/plugins.ts') },
      { find: '@shared', replacement: r('./shared') },
      { find: '@m', replacement: r('./mobile/src') },
      { find: '@desk', replacement: r('./src') },
      { find: '@', replacement: r('./src') },
    ],
    dedupe: ['react', 'react-dom'],
  },
  define: {
    'import.meta.env.SABLE_WEB': 'true',
    'import.meta.env.VITE_SABLE_DEBUG': 'false',
    localStorage: 'globalThis.sablePageStorage',
    sessionStorage: 'globalThis.sablePageStorage',
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    outDir: r('./mobile/dist-web/desk'),
    emptyOutDir: true,
    assetsInlineLimit: 0,
    reportCompressedSize: false,
  },
  worker: { format: 'es' as const },
});
