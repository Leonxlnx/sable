/**
 * Links to local files in every form an agent writes them, the Codex app's first: a path with a slash
 * before the drive letter, in angle brackets because of its spaces (`[a](</D:/a b/c.mp4>)`). The
 * window reads the address as the renderer does (`linkTargets` and `localTarget`, one string for both),
 * and the bridge reads the path again by its own rules (`resolveFiles`: only a plain file of the chat's
 * folder).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { marked, type Token } from 'marked';
import { afterEach, describe, expect, it } from 'vitest';
import { linkTargets, localTarget } from '@/lib/file-words';
import { drivePath } from '@shared/local-files';
import { chatFileStat, chatTarget, resolveFiles } from '../server/services/files';

/** The owner's three lines from a Codex chat (6 Dec), as written. */
const OWNER = [
  '[**The Meridian Works – fertigen Film öffnen**](</D:/fabletests5.2/test5/The Meridian Works - Coast 40.mp4>)',
  'Fürs Titelbild passt die [Hafenansicht mit der Kuppel](</D:/fabletests5.2/test5/work/coast40-hd-proof/at-2.500.png>).',
  '[MP4 zum Hochladen](</D:/fabletests5.2/test5/The Meridian Works - Coast 40.mp4>)',
];

/** Every link's address as the renderer gets it (`components/Markdown.tsx` reads `token.href`). */
function hrefs(text: string): string[] {
  const out: string[] = [];
  const walk = (ts: Token[]) => {
    for (const t of ts) {
      if (t.type === 'link') out.push((t as { href: string }).href);
      const kids = (t as { tokens?: Token[] }).tokens;
      if (kids) walk(kids);
    }
  };
  walk(marked.lexer(text, { gfm: true, breaks: true }));
  return out;
}

describe('the window reads a local link as the renderer does', () => {
  it("reads the owner's three lines as drive paths", () => {
    expect(OWNER.map((l) => localTarget(hrefs(l)[0]))).toEqual([
      'D:/fabletests5.2/test5/The Meridian Works - Coast 40.mp4',
      'D:/fabletests5.2/test5/work/coast40-hd-proof/at-2.500.png',
      'D:/fabletests5.2/test5/The Meridian Works - Coast 40.mp4',
    ]);
    // The answer asks the bridge for each file once, under the very string each link looks itself up by.
    expect(linkTargets(OWNER.join('\n\n'))).toEqual(['D:/fabletests5.2/test5/The Meridian Works - Coast 40.mp4', 'D:/fabletests5.2/test5/work/coast40-hd-proof/at-2.500.png']);
  });

  it('takes every form a local file link has', () => {
    const forms: [string, string | null][] = [
      ['[a](</D:/a b/c.mp4>)', 'D:/a b/c.mp4'],
      ['[a](/D:/out/c.mp4)', 'D:/out/c.mp4'],
      ['[a](D:/out/c.mp4)', 'D:/out/c.mp4'],
      ['[a](<D:\\work\\a b.mp4>)', 'D:\\work\\a b.mp4'],
      ['[a](D:\\work\\c.mp4)', 'D:\\work\\c.mp4'],
      ['[a](file:///D:/a%20b/c.mp4)', 'D:/a b/c.mp4'],
      ['[a](file:/D:/a%20b/c.mp4)', 'D:/a b/c.mp4'],
      ['[a](file://localhost/D:/c.mp4)', 'D:/c.mp4'],
      ['[a](renders/a%20b.png)', 'renders/a b.png'],
      ['[a](./out/c.mp4 "The film")', './out/c.mp4'],
      ['[a](<out/c (1).mp4>)', 'out/c (1).mp4'],
      ['[a](out/c(1).mp4)', 'out/c(1).mp4'],
      ['[a](/home/me/c.mp4)', '/home/me/c.mp4'],
      ['[a](~/c.mp4)', null],
      ['[a](//server/share/c.mp4)', null],
      ['[a](file://server/share/c.mp4)', null],
      ['[a](https://example.com/c.mp4)', null],
      ['[a](mailto:me@example.com)', null],
      ['[a](#top)', null],
    ];
    for (const [text, want] of forms) {
      const href = hrefs(text)[0];
      expect(href, text).toBeDefined();
      expect(localTarget(href), text).toBe(want);
      // What the answer asks the bridge for is what the link looks up.
      expect(linkTargets(text), text).toEqual(want ? [want] : []);
    }
  });

  it('takes the slash before a drive off once, and never makes a network path', () => {
    expect(drivePath('/D:/a b/c.mp4')).toBe('D:/a b/c.mp4');
    expect(drivePath('\\D:\\a.mp4')).toBe('D:\\a.mp4');
    expect(drivePath('/D:')).toBe('D:');
    expect(drivePath('D:/a.mp4')).toBe('D:/a.mp4');
    expect(drivePath('//D:/a.mp4')).toBe('//D:/a.mp4');
    expect(drivePath('/Dx/a.mp4')).toBe('/Dx/a.mp4');
    expect(drivePath('/home/a.mp4')).toBe('/home/a.mp4');
  });
});

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe.runIf(process.platform === 'win32')('the bridge reads the Codex form by its own rules', () => {
  function chat() {
    const root = mkdtempSync(path.join(tmpdir(), 'sable-codex-links-'));
    dirs.push(root);
    mkdirSync(path.join(root, 'work', 'coast40-hd-proof'), { recursive: true });
    writeFileSync(path.join(root, 'The Meridian Works - Coast 40.mp4'), Buffer.alloc(2048, 1));
    writeFileSync(path.join(root, 'work', 'coast40-hd-proof', 'at-2.500.png'), Buffer.alloc(512, 2));
    const outside = mkdtempSync(path.join(tmpdir(), 'sable-codex-outside-'));
    dirs.push(outside);
    writeFileSync(path.join(outside, 'secret.mp4'), 'x');
    return { root, outside };
  }

  it('resolves the slash-before-drive path the agent wrote, as sent and as the window reads it', async () => {
    const { root, outside } = chat();
    const slash = '/' + root.replace(/\\/g, '/');
    const film = `${slash}/The Meridian Works - Coast 40.mp4`;
    const still = `${slash}/work/coast40-hd-proof/at-2.500.png`;
    const read = [localTarget(film)!, localTarget(still)!];
    const away = '/' + path.join(outside, 'secret.mp4').replace(/\\/g, '/');
    const found = await resolveFiles(root, [film, still, ...read, away, `${slash}/missing.mp4`]);
    expect(found).toEqual({
      [film]: path.join(root, 'The Meridian Works - Coast 40.mp4'),
      [still]: path.join(root, 'work', 'coast40-hd-proof', 'at-2.500.png'),
      [read[0]]: path.join(root, 'The Meridian Works - Coast 40.mp4'),
      [read[1]]: path.join(root, 'work', 'coast40-hd-proof', 'at-2.500.png'),
    });
  });

  it('checks a click on such a path again inside the chat folder', async () => {
    const { root, outside } = chat();
    const slash = '/' + root.replace(/\\/g, '/');
    const t = await chatTarget(root, `${slash}/The Meridian Works - Coast 40.mp4`);
    expect(t.dir).toBe(false);
    expect(t.target.toLowerCase()).toBe(path.join(root, 'The Meridian Works - Coast 40.mp4').toLowerCase());
    await expect(chatTarget(root, '/' + path.join(outside, 'secret.mp4').replace(/\\/g, '/'))).rejects.toThrow();
  });

  it("gives a linked file's card its size from the checked handle, and nothing outside the folder or a folder", async () => {
    const { root, outside } = chat();
    const got = await chatFileStat(root, `/${root.replace(/\\/g, '/')}/The Meridian Works - Coast 40.mp4`);
    expect(got.size).toBe(2048);
    expect(got.fileId).toMatch(/^\d+$/);
    await expect(chatFileStat(root, path.join(outside, 'secret.mp4'))).rejects.toThrow();
    await expect(chatFileStat(root, path.join(root, 'work'))).rejects.toThrow();
    await expect(chatFileStat(root, path.join(root, 'missing.mp4'))).rejects.toThrow();
  });
});
