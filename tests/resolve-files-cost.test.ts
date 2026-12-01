import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

/**
 * `fs.resolve` lists the folder once for its output folders: every name it did not find otherwise used to
 * try all ten output folders, a failed readdir with its error each (about a thousand per answer naming files
 * of another folder; 1.2 s of the bridge's loop in 15 s of opening chats in the packaged app, brief J).
 */

const calls = vi.hoisted(() => ({ failed: 0, all: 0 }));
vi.mock('node:fs/promises', async (original) => {
  const fsp = await original<typeof import('node:fs/promises')>();
  const readdir = (async (...args: unknown[]) => {
    calls.all++;
    try { return await (fsp.readdir as (...a: unknown[]) => Promise<unknown>)(...args); }
    catch (err) { calls.failed++; throw err; }
  }) as typeof fsp.readdir;
  return { ...fsp, default: { ...fsp, readdir }, readdir };
});

const { resolveFiles } = await import('../server/services/files');

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); calls.failed = 0; calls.all = 0; });

function folder() {
  const root = mkdtempSync(path.join(tmpdir(), 'sable-resolve-'));
  dirs.push(root);
  mkdirSync(path.join(root, 'src'), { recursive: true });
  writeFileSync(path.join(root, 'src', 'app.ts'), 'export {}');
  return root;
}

it('tries no output folder the folder does not have', async () => {
  const root = folder();
  const names = Array.from({ length: 30 }, (_, i) => `elsewhere/module${i}.ts`);
  expect(await resolveFiles(root, names)).toEqual({});
  expect(calls.failed).toBe(0);
});

it('still finds a file in an output folder, two levels down, and refuses two matches', async () => {
  const root = folder();
  mkdirSync(path.join(root, 'dist', 'clips'), { recursive: true });
  mkdirSync(path.join(root, 'build'), { recursive: true });
  writeFileSync(path.join(root, 'dist', 'clips', 'Final-Cut.mp4'), 'x');
  writeFileSync(path.join(root, 'dist', 'clips', 'twice.png'), 'x');
  writeFileSync(path.join(root, 'build', 'twice.png'), 'x');
  const found = await resolveFiles(root, ['Final-Cut.mp4', 'twice.png', 'src/app.ts', 'missing.ts']);
  expect(found).toEqual({ 'Final-Cut.mp4': path.join(root, 'dist', 'clips', 'Final-Cut.mp4'), 'src/app.ts': path.join(root, 'src', 'app.ts') });
});
