/**
 * A click on a file named in an answer (lib/file-links.tsx `openFileLink`, review F1): a script is
 * text and opens in the side panel's preview as any code file; an archive or document goes to the
 * system (the bridge opens only the types it allows); a program is shown in its folder; Ctrl+click
 * always goes to the bridge.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  calls: [] as { method: string; params: unknown }[],
  ui: [] as Record<string, unknown>[],
}));
vi.mock('@/lib/bridge', () => ({
  bridge: {
    call: async (method: string, params: unknown) => {
      h.calls.push({ method, params });
      return method === 'fs.share' ? { url: 'http://127.0.0.1:1/t/x' } : { ok: true };
    },
  },
}));
vi.mock('@/state/store', () => ({
  useStore: { getState: () => ({ setUi: (p: Record<string, unknown>) => void h.ui.push(p), toast: () => {}, ui: { activeSessionId: null } }) },
}));
vi.stubGlobal('window', { open: () => null });

const { openFileLink } = await import('@/lib/file-links');

const click = (mods: { ctrlKey?: boolean; shiftKey?: boolean } = {}) => ({ preventDefault() {}, stopPropagation() {}, ctrlKey: false, metaKey: false, shiftKey: false, ...mods }) as never;

beforeEach(() => {
  h.calls.length = 0;
  h.ui.length = 0;
});

describe('a plain click on a file link', () => {
  it.each(['src/index.js', 'main.py', 'scripts/locked.sh', 'tool.rb', 'build.ps1', 'run.bat', 'server/app.ts'])('opens %s in the side panel', (file) => {
    openFileLink(click(), file, '/w');
    expect(h.calls).toEqual([]);
    expect(h.ui).toEqual([{ railOpen: true, railTab: 'files', railFile: file }]);
  });

  it('hands an archive or a document to the system, and shows a program in its folder', () => {
    openFileLink(click(), '/w/vier-bilder.zip', '/w');
    openFileLink(click(), '/w/report.docx', '/w');
    openFileLink(click(), '/w/setup.exe', '/w');
    expect(h.calls).toEqual([
      { method: 'fs.open', params: { path: '/w/vier-bilder.zip', reveal: false } },
      { method: 'fs.open', params: { path: '/w/report.docx', reveal: false } },
      { method: 'fs.open', params: { path: '/w/setup.exe', reveal: true } },
    ]);
    expect(h.ui).toEqual([]);
  });

  it('shows a folder where it is, whatever the keys', () => {
    openFileLink(click(), '/w/out/', '/w');
    openFileLink(click({ ctrlKey: true }), 'D:/w/out' + String.fromCharCode(92), 'D:/w');
    expect(h.calls).toEqual([
      { method: 'fs.open', params: { path: '/w/out/', reveal: true } },
      { method: 'fs.open', params: { path: 'D:/w/out' + String.fromCharCode(92), reveal: true } },
    ]);
    expect(h.ui).toEqual([]);
  });

  it('with Ctrl goes to the bridge, which decides (Ctrl+Shift shows the folder)', () => {
    openFileLink(click({ ctrlKey: true }), '/w/main.py', '/w');
    openFileLink(click({ ctrlKey: true, shiftKey: true }), '/w/main.py', '/w');
    expect(h.calls).toEqual([
      { method: 'fs.open', params: { path: '/w/main.py', reveal: false } },
      { method: 'fs.open', params: { path: '/w/main.py', reveal: true } },
    ]);
  });
});
