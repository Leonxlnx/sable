/**
 * A link in an answer, at the moment it is used (security review of 6 Dec, findings 1 and 2): the
 * window's resolution is only a drawing. The bridge looks again for the chat that holds the link:
 * its pinned folder, the path inside it, no link or junction on any part of the way (also one that
 * leads elsewhere inside the folder), the read from the handle that was checked. A preview's token
 * is for the folder that was there when it was shared.
 */
import { mkdirSync, mkdtempSync, renameSync, rmSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const spawned = vi.hoisted(() => [] as { cmd: string; args: string[] }[]);
vi.mock('node:child_process', async (orig) => ({
  ...(await orig<typeof import('node:child_process')>()),
  spawn: (cmd: string, args: string[]) => {
    spawned.push({ cmd, args });
    return { unref: () => {} };
  },
}));
const { FileShare, chatTarget, openChatTarget, plainInside, readChatFile, resolveFiles } = await import('../server/services/files');

const dirs: string[] = [];
const links: string[] = [];
afterEach(() => {
  // Junctions first, by themselves: never followed.
  for (const l of links.splice(0)) {
    try {
      rmdirSync(l);
    } catch {
      /* gone, or a file link */
    }
    rmSync(l, { force: true });
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  spawned.length = 0;
});

function chat() {
  const root = mkdtempSync(path.join(tmpdir(), 'sable-chat-files-'));
  dirs.push(root);
  mkdirSync(path.join(root, 'docs'));
  mkdirSync(path.join(root, 'site'));
  writeFileSync(path.join(root, 'report.txt'), 'the report');
  writeFileSync(path.join(root, 'docs', 'notes.md'), '# Notes');
  writeFileSync(path.join(root, 'site', 'index.html'), '<h1>page</h1>');
  return root;
}
function outside() {
  const dir = mkdtempSync(path.join(tmpdir(), 'sable-chat-outside-'));
  dirs.push(dir);
  writeFileSync(path.join(dir, 'notes.md'), 'SECRET');
  writeFileSync(path.join(dir, 'index.html'), 'SECRET PAGE');
  return dir;
}
const junction = (target: string, at: string) => {
  symlinkSync(target, at, 'junction');
  links.push(at);
};
const app = (cwd: string) => ({ sessions: new Map([['s1', { meta: { cwd } }]]) }) as never;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

describe("an answer's link, when it is used", () => {
  it('finds a plain file and a folder of the chat, and nothing else', async () => {
    const root = chat();
    const out = outside();
    const file = await chatTarget(root, path.join(root, 'docs', 'notes.md'));
    expect(file.dir).toBe(false);
    expect(same(path.basename(file.target), 'notes.md')).toBe(true);
    expect((await chatTarget(root, 'docs')).dir).toBe(true);
    for (const p of [root, path.join(out, 'notes.md'), '../' + path.basename(out) + '/notes.md', path.join(root, 'missing.txt'), path.join(root, 'report.txt', 'x')])
      await expect(chatTarget(root, p), p).rejects.toThrow(/no longer a plain file/);
    expect((await readChatFile(app(root), 's1', path.join(root, 'report.txt'))).content).toBe('the report');
    await expect(readChatFile(app(root), 'other', path.join(root, 'report.txt'))).rejects.toThrow();
  });

  it('refuses a folder swapped for a junction after the answer was drawn: no read, no open, no reveal', async () => {
    const root = chat();
    const out = outside();
    const notes = path.join(root, 'docs', 'notes.md');
    // The answer is drawn: the bridge resolves the word to the file, the window keeps that.
    expect(await resolveFiles(root, ['docs/notes.md'])).toEqual({ 'docs/notes.md': notes });
    // Then the agent swaps the folder for a junction to another one that holds a file of the same name.
    renameSync(path.join(root, 'docs'), path.join(root, 'docs-old'));
    junction(out, path.join(root, 'docs'));
    await expect(readChatFile(app(root), 's1', notes)).rejects.toThrow(/no longer a plain file/);
    await expect(openChatTarget(root, notes, false)).rejects.toThrow(/no longer a plain file/);
    await expect(openChatTarget(root, path.join(root, 'docs') + path.sep, true)).rejects.toThrow(/no longer a plain file/);
    expect(spawned).toEqual([]);
    // A plain one still opens, by its canonical path.
    await openChatTarget(root, path.join(root, 'report.txt'), false);
    expect(spawned).toHaveLength(1);
    expect(same(spawned[0].args.at(-1) ?? '', path.join(root, 'report.txt'))).toBe(true);
  });

  it('refuses a link that leads elsewhere inside the chat too', async () => {
    const root = chat();
    junction(path.join(root, 'site'), path.join(root, 'web'));
    expect(plainInside(root, path.join(root, 'site', 'index.html'))).toBe(true);
    expect(plainInside(root, path.join(root, 'web', 'index.html'))).toBe(false);
    expect(await resolveFiles(root, ['web/index.html', 'web/', 'site/index.html'])).toEqual({ 'site/index.html': path.join(root, 'site', 'index.html') });
    await expect(chatTarget(root, path.join(root, 'web', 'index.html'))).rejects.toThrow();
    await expect(chatTarget(root, path.join(root, 'web'))).rejects.toThrow();
  });

  it("refuses everything once the chat's folder is another folder than the one it started in", async () => {
    const root = chat();
    await chatTarget(root, 'report.txt');
    const away = root + '-away';
    renameSync(root, away);
    dirs.push(away);
    mkdirSync(root);
    writeFileSync(path.join(root, 'report.txt'), 'another folder');
    await expect(chatTarget(root, 'report.txt')).rejects.toThrow(/no longer a plain file/);
    await expect(readChatFile(app(root), 's1', 'report.txt')).rejects.toThrow();
  });
});

describe("a preview's token", () => {
  it('serves the folder that was shared, never a folder put in its place, and nothing through a link', async () => {
    const root = chat();
    const out = outside();
    junction(out, path.join(root, 'door'));
    const share = new FileShare();
    try {
      const url = await share.share(path.join(root, 'site', 'index.html'), root);
      const base = url.slice(0, url.indexOf('/site/'));
      const page = await fetch(url);
      expect(page.status).toBe(200);
      expect(await page.text()).toBe('<h1>page</h1>');
      expect((await fetch(`${base}/report.txt`, { headers: { range: 'bytes=4-9' } })).status).toBe(206);
      expect(await (await fetch(`${base}/report.txt`, { headers: { range: 'bytes=4-9' } })).text()).toBe('report');
      expect((await fetch(`${base}/door/notes.md`)).status).toBe(404);
      // The folder is swapped for another one with a page of the same name: the old token serves nothing of it.
      rmdirSync(path.join(root, 'door'));
      const away = root + '-away';
      renameSync(root, away);
      dirs.push(away);
      mkdirSync(path.join(root, 'site'), { recursive: true });
      writeFileSync(path.join(root, 'site', 'index.html'), 'SECRET PAGE');
      expect((await fetch(url)).status).toBe(404);
      // Shared again, the new folder gets a token of its own.
      const next = await share.share(path.join(root, 'site', 'index.html'), root);
      expect(next).not.toBe(url);
      expect(await (await fetch(next)).text()).toBe('SECRET PAGE');
    } finally {
      share.close();
    }
  });
});
