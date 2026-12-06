/**
 * Widget pictures, the path rules after the security review (cook/briefs/genui-fix-r01.md, findings 6 and 7):
 * every spelling of a path is held to the same rules (a network or device path spelled with percent signs is
 * refused like the plain one), and a path outside the chat's folder is looked up in the share records before
 * the disk is touched: no lookup of a path nobody granted, no link followed to a granted file, and only a
 * picture. The file system calls are recorded here, so "nothing was asked" is what the test sees.
 */
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const touched: string[] = [];
const note = (fn: string, p: unknown) => {
  if (typeof p === 'string') touched.push(`${fn} ${p}`);
};
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  const wrap = <K extends 'realpath' | 'open' | 'stat' | 'lstat' | 'readFile' | 'access'>(k: K) =>
    ((...a: unknown[]) => {
      note(k, a[0]);
      return (real[k] as (...x: unknown[]) => unknown)(...a);
    }) as (typeof real)[K];
  const over = { realpath: wrap('realpath'), open: wrap('open'), stat: wrap('stat'), lstat: wrap('lstat'), readFile: wrap('readFile'), access: wrap('access') };
  return { ...real, ...over, default: { ...real, ...over } };
});
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const wrap = <K extends 'realpathSync' | 'statSync' | 'lstatSync' | 'existsSync' | 'openSync'>(k: K) =>
    ((...a: unknown[]) => {
      note(k, a[0]);
      return (real[k] as (...x: unknown[]) => unknown)(...a);
    }) as (typeof real)[K];
  const over = { realpathSync: wrap('realpathSync'), statSync: wrap('statSync'), lstatSync: wrap('lstatSync'), existsSync: wrap('existsSync'), openSync: wrap('openSync') };
  return { ...real, ...over, default: { ...real, ...over } };
});

const { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } = await import('node:fs');
const { CONTAIN } = await import('../server/core/contain');
const { pictureFile, pictureTarget } = await import('../server/services/widget-pictures');
const { encodePng } = await import('../server/providers/demo-pictures');
type TimelineItem = import('@shared/protocol').TimelineItem;

if (CONTAIN.how === 'none') CONTAIN.how = 'walk';

const homes: string[] = [];
afterEach(() => {
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
const png = (w = 8, h = 5) => encodePng(w, h, new Uint8Array(w * h * 3).fill(90));

function chat() {
  const home = mkdtempSync(path.join(tmpdir(), 'sable-wpath-'));
  homes.push(home);
  const cwd = path.join(home, 'chat');
  const outside = path.join(home, 'elsewhere');
  mkdirSync(path.join(cwd, 'renders'), { recursive: true });
  mkdirSync(outside, { recursive: true });
  return { home, cwd, outside };
}

/** A finished share of `file`, outside the chat's folder, allowed by the person, as the bridge records it. */
function shareOf(file: string, id = 'share'): TimelineItem {
  const st = statSync(file, { bigint: true });
  const body = (awaitedRead as (f: string) => Buffer)(file);
  const handed = { path: file, size: Number(st.size), mtimeMs: statSync(file).mtimeMs, ino: st.ino.toString(), dev: Number(st.dev), inside: false, granted: true, sha256: createHash('sha256').update(body).digest('hex') };
  return { id, ts: 1, type: 'tool', name: 'SendUserFile', kind: 'share', title: 'Shared', status: 'done', detail: { files: [{ path: file, name: path.basename(file) }] }, handed: [handed] } as unknown as TimelineItem;
}
const { readFileSync: awaitedRead } = await import('node:fs');

describe('a path spelled another way is held to the same rules', () => {
  it('a network or device path, plain or percent-encoded, is refused and nothing on a disk or a network is asked', async () => {
    const { cwd } = chat();
    let asked = 0;
    const shares = async () => {
      asked++;
      return [];
    };
    const spellings = [
      '\\\\host\\share\\x.png',
      '//host/share/x.png',
      '%5C%5Chost%5Cshare%5Cx.png',
      '%5c%5chost%5cshare%5cx.png',
      '%2F%2Fhost%2Fshare%2Fx.png',
      '%5C%5C%3F%5CC%3A%5CWindows%5Cx.png',
      '%5C%5C.%5CC%3A%5Cx.png',
      'file:%2F%2Fhost%2Fshare%2Fx.png',
      'file://host/share/x.png',
      'http%3A%2F%2Fhost%2Fx.png',
    ];
    for (const src of spellings) {
      touched.length = 0;
      const got = await pictureFile(cwd, src, shares);
      expect('refused' in got, src).toBe(true);
      // Whatever was looked at lies under the chat's own folder (the literal name there): never a host, never another root.
      expect(touched.every((t) => t.toLowerCase().includes(path.dirname(cwd).toLowerCase())), `${src}: ${touched.join(' | ')}`).toBe(true);
    }
    expect(asked).toBe(0);
    expect(pictureTarget('%5C%5Chost%5Cshare%5Cx.png', cwd)).toMatchObject({ plain: '%5C%5Chost%5Cshare%5Cx.png' });
  });

  it('an encoded name of a file in the folder is still found', async () => {
    const { cwd } = chat();
    writeFileSync(path.join(cwd, 'renders', 'glass water.png'), png());
    expect(await pictureFile(cwd, 'renders/glass%20water.png')).toMatchObject({ size: png().length });
  });
});

describe('a path outside the chat’s folder', () => {
  it('nobody granted: the disk is not asked about it at all', async () => {
    const { cwd, outside } = chat();
    const secret = path.join(outside, 'secret.png');
    writeFileSync(secret, png());
    const other = path.join(outside, 'granted.png');
    writeFileSync(other, png(6, 6));
    const items = [shareOf(other)];
    for (const src of [secret, '../elsewhere/secret.png', path.join(outside, 'nothing-here.png')]) {
      touched.length = 0;
      expect(await pictureFile(cwd, src, async () => items)).toEqual({ refused: 'outside' });
      expect(touched.filter((t) => t.toLowerCase().includes(outside.toLowerCase())), src).toEqual([]);
    }
  });

  it('granted: that very path only, the file a picture, unchanged since it was shared', async () => {
    const { cwd, outside } = chat();
    const chart = path.join(outside, 'chart.png');
    writeFileSync(chart, png());
    const doc = path.join(outside, 'report.pdf');
    writeFileSync(doc, '%PDF-1.4 not a picture');
    const items = [shareOf(chart, 's1'), shareOf(doc, 's2')];
    const shares = async () => items;
    expect(await pictureFile(cwd, chart, shares)).toMatchObject({ path: chart, size: png().length });
    // A granted file that is no picture is not given, by its own name.
    expect(await pictureFile(cwd, doc, shares)).toMatchObject({ refused: 'kind' });
    // A link named like a picture that leads to a granted file (the PDF, or the picture itself): not the granted path, never followed.
    for (const [name, to] of [['looks.png', doc], ['alias.png', chart]] as const) {
      const link = path.join(outside, name);
      try {
        symlinkSync(to, link, 'file');
      } catch {
        continue; // no links for this user
      }
      touched.length = 0;
      expect(await pictureFile(cwd, link, shares), name).toEqual({ refused: 'outside' });
      expect(touched.filter((t) => t.toLowerCase().includes(outside.toLowerCase())), name).toEqual([]);
    }
    // Replaced at the same path after the share: not what was handed over.
    writeFileSync(chart, png(9, 9));
    expect(await pictureFile(cwd, chart, shares)).toEqual({ refused: 'outside' });
    // A share with no record of its bytes gives nothing either.
    writeFileSync(chart, png());
    const bare = shareOf(chart, 's3') as unknown as { handed: { sha256?: string }[] };
    delete bare.handed[0].sha256;
    expect(await pictureFile(cwd, chart, async () => [bare as unknown as TimelineItem])).toEqual({ refused: 'outside' });
  });
});
