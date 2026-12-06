/**
 * Generative UI, fix round 1 (cook/briefs/genui-fix-r01.md, the review in cook/compare/genui-r01-review.md):
 * a picture rendered again at the same path shows new; a person toggling a widget is never taken for a
 * layout that swings; an oversize call that was stopped stays a quiet step, and the streaming size is the
 * code's, not its JSON's; pictures arriving one by one are no runaway; a picture that declares too many
 * pixels is given to nobody; the frame's defaults leave older widgets as they were; a phone gets a shared
 * file a widget names only by its own rule for shared files.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToolItem } from '@shared/protocol';
import { WIDGET_MAX, streamedCodeLength, widgetFailed } from '@shared/widget';
import { shapeOf } from '@/features/timeline/turns';
import { HeightGuard, PICTURE_GRACES, SWING_MS } from '@/features/genui/guard';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';
import { CONTAIN } from '../server/core/contain';
import { THUMB, pictureSize, registerThumbs, type ThumbHost, type ThumbOptions } from '../server/services/thumbs';
import { registerWidgetPictures, widgetPictureData } from '../server/services/widget-pictures';
import { encodePng } from '../server/providers/demo-pictures';
import { widgetResult } from '../server/providers/widget-tool';

const asked: { resolve: (d: string | null) => void; key: string }[] = [];
vi.mock('@/state/actions', () => ({
  widgetPicture: (sessionId: string, src: string, size: number) => new Promise<string | null>((resolve) => asked.push({ resolve, key: `${sessionId} ${src} ${size}` })),
}));
vi.mock('@desk/features/timeline/lead-in', async () => await import('../src/features/timeline/lead-in'));
const { pictureFor, PICTURES } = await import('@/features/genui/pictures');
const MOBILE = '../mobile/src/lib/turns';
const phone = (await import(/* @vite-ignore */ MOBILE)) as { shapeOf: typeof shapeOf };

if (CONTAIN.how === 'none') CONTAIN.how = 'walk';

const read = (f: string) => readFileSync(path.join(__dirname, '..', f), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0));
const data = (s: string) => `data:image/png;base64,${Buffer.from(s).toString('base64')}`;

describe('a picture by path in the window', () => {
  it('rendered again at the same path shows new: nothing is kept but the request in flight', async () => {
    asked.length = 0;
    const first = pictureFor('chat', 'renders/a.png', 640);
    // A second frame asking meanwhile shares the request.
    const beside = pictureFor('chat', 'renders/a.png', 640);
    expect(asked).toHaveLength(1);
    asked[0].resolve(data('old render'));
    expect(await first).toBe(data('old render'));
    expect(await beside).toBe(data('old render'));
    await tick();
    // The agent wrote the file again and a new widget names the same path: the bridge is asked again.
    const second = pictureFor('chat', 'renders/a.png', 640);
    expect(asked).toHaveLength(2);
    asked[1].resolve(data('new render'));
    expect(await second).toBe(data('new render'));
  });

  it('asks for a few at once, the rest in order, and hands over nothing that is not a picture', async () => {
    asked.length = 0;
    const all = Array.from({ length: 8 }, (_, i) => pictureFor('chat', `renders/${i}.png`, 320));
    expect(asked).toHaveLength(PICTURES.atOnce);
    asked[0].resolve('<svg onload=alert(1)>');
    expect(await all[0]).toBeNull();
    await tick();
    expect(asked).toHaveLength(PICTURES.atOnce + 1);
    for (let i = 1; i < 8; i++) {
      while (asked.length <= i) await tick();
      asked[i].resolve(data(String(i)));
    }
    expect(await all[7]).toBe(data('7'));
  });
});

describe('the height of a finished widget', () => {
  it('a person opening and closing a part of it, seconds apart, is followed every time', () => {
    const g = new HeightGuard();
    let t = 0;
    const seen = [300, 500, 300, 500, 300, 500, 300].map((h) => g.push(h, (t += 4000), true));
    expect(seen).toEqual([300, 500, 300, 500, 300, 500, 300]);
    expect(g.swing).toBeNull();
    // Also at a brisk pace: four changes within a second and a half are still a person's.
    const brisk = [300, 500, 300, 500, 300].map((h) => g.push(h, (t += 400), true));
    expect(brisk.slice(1)).toEqual([500, 300, 500, 300]);
  });

  it('a layout that swings is held at the taller only while it swings', () => {
    const g = new HeightGuard();
    let t = 0;
    const seen = [600, 640, 600, 640, 600, 640].map((h) => g.push(h, (t += 16), true));
    expect(seen).toEqual([600, 640, 600, 640, null, null]);
    expect(g.swing).toEqual([640, 600]);
    // It went quiet, and then the person closes a part of it: the smaller height is real.
    expect(g.push(600, (t += SWING_MS + 500), true)).toBe(600);
    expect(g.swing).toBeNull();
  });

  it('pictures arriving one by one are no runaway growth, and a widget growing by itself still is', () => {
    const arrive = (pictures: boolean) => {
      const g = new HeightGuard();
      g.settle();
      let t = 0;
      let h = 900;
      for (let i = 0; i < 20; i++) {
        t += 180;
        if (pictures) g.picture(t);
        g.push((h += 120), t + 30, true);
      }
      return g.frozen;
    };
    expect(arrive(true)).toBe(false);
    expect(arrive(false)).toBe(true);
    // The grace is bounded: a widget that keeps asking for pictures to keep growing is stopped all the same.
    const g = new HeightGuard();
    let t = 0;
    let h = 100;
    for (let i = 0; i < PICTURE_GRACES + 40 && !g.frozen; i++) {
      g.picture((t += 100));
      g.push((h += 20), t + 10, true);
    }
    expect(g.frozen).toBe(true);
    expect(read('src/features/genui/WidgetFrame.tsx')).toContain('if (data) guard.picture(performance.now());');
  });
});

const widget = (status: ToolItem['status'], extra: Partial<ToolItem>): ToolItem => ({ type: 'tool', id: 'w', ts: 1, name: 'mcp__sable__show_widget', kind: 'widget', title: 'Renders', status, detail: {}, ...extra });
const json = (code: string, whole = false) => JSON.stringify({ title: 'Renders', code }).slice(0, whole ? undefined : -2);

describe('an oversize widget call', () => {
  const big = `<img src="data:image/png;base64,${'A'.repeat(WIDGET_MAX + 60_000)}">`;

  it('stopped, denied or cut by a restart stays a quiet step, on the desktop and the phone', () => {
    for (const status of ['cancelled', 'denied', 'pending', 'running'] as const) {
      // Stopped while it streamed (no parsed input yet), and after its input was whole.
      const streaming = widget(status, { inputText: json(big) });
      const whole = widget(status, { input: { title: 'Renders', code: big } });
      expect(widgetFailed(streaming), status).toBe(true);
      expect(widgetFailed(whole), status).toBe(true);
      expect(shapeOf(streaming), status).toBe('w');
      expect(phone.shapeOf(whole), status).toBe('w');
    }
    // A widget of an ordinary size that was stopped is still the widget so far.
    expect(widgetFailed(widget('cancelled', { inputText: json('<p>half a table') }))).toBe(false);
    expect(shapeOf(widget('cancelled', { inputText: json('<p>half a table') }))).toBe('g');
  });

  it('is measured by its code while it streams, not by the JSON that carries it', () => {
    // A table the tool accepts: under the limit as code, well over it as JSON (quotes and newlines cost two).
    const row = '<tr class="r"><td class="num">12</td><td>"quoted"</td></tr>\n';
    const table = `<table>\n${row.repeat(Math.floor((WIDGET_MAX - 100) / row.length))}</table>`;
    expect(table.length).toBeLessThanOrEqual(WIDGET_MAX);
    expect(json(table).length).toBeGreaterThan(WIDGET_MAX + 8000);
    expect(widgetResult({ title: 'T', code: table }).ok).toBe(true);
    expect(widgetFailed(widget('running', { inputText: json(table) }))).toBe(false);
    expect(streamedCodeLength(json(table))).toBe(table.length);
    // One character over, in plain text with no escapes: refused by the tool, and a step from that moment.
    const over = 'x'.repeat(WIDGET_MAX + 1);
    expect(widgetResult({ title: 'T', code: over }).ok).toBe(false);
    expect(widgetFailed(widget('running', { inputText: json(over) }))).toBe(true);
    expect(widgetFailed(widget('running', { inputText: json('x'.repeat(WIDGET_MAX)) }))).toBe(false);
  });

  it('counts a streamed code exactly: escapes, a cut escape, a title on either side', () => {
    const code = 'a"b\\c\n\té\u2028<p class="x">';
    expect(streamedCodeLength(JSON.stringify({ title: 'T "code": "x"', code }))).toBe(code.length);
    expect(streamedCodeLength(JSON.stringify({ code, title: 'after' }))).toBe(code.length);
    expect(streamedCodeLength('{"title":"T","code":"ab\\u00e9\\u20')).toBe(4);
    expect(streamedCodeLength('{"title":"T","code":"ab\\')).toBe(3);
    expect(streamedCodeLength('{"title":"T"')).toBe(0);
    expect(streamedCodeLength(undefined)).toBe(0);
  });
});

describe('the frame’s defaults leave older widgets as they were', () => {
  const css = read('src/features/genui/theme.ts');
  it('an icon beside words keeps its line: no rule takes an img in a paragraph for a figure', () => {
    expect(css).not.toContain('p>img');
    expect(css).toContain(':where(figure img,body>img,.gallery img,.strip img){display:block;border-radius:var(--r-lg)}');
  });
  it('cards in a grid stretch, a card in .stats has one edge, table edge cells keep their padding, a card’s text keeps its size', () => {
    const grid = /:where\(\.grid\)\{[^}]*\}/.exec(css)![0];
    expect(grid).not.toContain('align-items');
    expect(css).toContain(':where(.stats>:not(.card)){');
    expect(css).not.toContain('.stats>*');
    expect(css).not.toMatch(/t[hd]:(first|last)-child\)?\{padding/);
    expect(css).not.toContain('.card p');
  });
  it('a widget’s own body padding wins over the room under the head', () => {
    // No specificity of its own: a widget's `body{padding:0}` (a full-bleed canvas) stands.
    expect(css).toContain(':where(html[data-sable-head] body){padding-top:4px}');
    expect(css).not.toMatch(/(^|\n)html\[data-sable-head\] body/);
  });
});

const homes: string[] = [];
const apps: App[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.dispose();
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function setup(host?: ThumbHost, opts: ThumbOptions = { scale: null }) {
  const home = mkdtempSync(path.join(tmpdir(), 'sable-wfix-'));
  homes.push(home);
  const app = new App({ home, quiet: true, providers: [(ctx) => new DemoProvider(ctx, { speed: 0 })] });
  apps.push(app);
  registerWidgetPictures(app, registerThumbs(app, { pdf: null, host, ...opts }));
  const cwd = path.join(home, 'chat');
  mkdirSync(path.join(cwd, 'renders'), { recursive: true });
  const id = (await app.call('session.create', { provider: 'demo', cwd })).session.id;
  const ask = (src: string, size = 640) => app.call('widget.picture', { sessionId: id, src, size }).then((r) => r.data);
  return { app, home, cwd, id, ask };
}

const png = (w = 8, h = 5) => encodePng(w, h, new Uint8Array(w * h * 3).fill(90));
/** A small PNG whose header declares another size (what a decoder would allocate for). */
function declaring(w: number, h: number): Buffer {
  const b = Buffer.from(png());
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}
const reader = (b: Buffer) => async (off: number, len: number) => b.subarray(off, off + len);

describe('a picture that declares too many pixels', () => {
  it('reads the size from the header of each common type', async () => {
    expect(await pictureSize(reader(png(31, 17)))).toEqual({ w: 31, h: 17 });
    const gif = Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.from([0x20, 0x03, 0x58, 0x02, 0, 0, 0])]);
    expect(await pictureSize(reader(gif))).toEqual({ w: 800, h: 600 });
    const webp = (kind: string, body: number[]) => Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBP' + kind, 'latin1'), Buffer.from([0, 0, 0, 0, ...body]), Buffer.alloc(16)]);
    expect(await pictureSize(reader(webp('VP8X', [0, 0, 0, 0, 0xff, 0x03, 0, 0xff, 0x01, 0])))).toEqual({ w: 1024, h: 512 });
    expect(await pictureSize(reader(webp('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, 0x80, 0x02, 0xe0, 0x01])))).toEqual({ w: 640, h: 480 });
    // 14 bits of width less one, then 14 of height less one: 400 by 300.
    const v = (399 | (299 << 14)) >>> 0;
    expect(await pictureSize(reader(webp('VP8L', [0x2f, v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255])))).toEqual({ w: 400, h: 300 });
    // A JPEG: the frame header after an application segment as long as a camera's.
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0xff, 0xfe]), Buffer.alloc(0xfffe - 2)]);
    const sof = Buffer.from([0xff, 0xc2, 0, 17, 8, 0x0b, 0xb8, 0x0f, 0xa0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(await pictureSize(reader(Buffer.concat([Buffer.from([0xff, 0xd8]), app1, sof])))).toEqual({ w: 4000, h: 3000 });
    expect(await pictureSize(reader(Buffer.from('plain text, whatever its name')))).toBeNull();
  });

  it('is given to nobody: not as it is, and not to the shell, before anything is read whole', async () => {
    let shell = 0;
    const host: ThumbHost = {
      async thumbnail() {
        shell++;
        return { mime: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) };
      },
    };
    const { cwd, ask } = await setup();
    writeFileSync(path.join(cwd, 'renders', 'fine.png'), declaring(7000, 5000));
    writeFileSync(path.join(cwd, 'renders', 'bomb.png'), declaring(30_000, 30_000));
    expect(7000 * 5000).toBeLessThanOrEqual(THUMB.maxPixels);
    expect(await ask('renders/fine.png')).toMatch(/^data:image\/png;base64,/);
    expect(await ask('renders/bomb.png')).toBeNull();
    // With the desktop shell: a big file would go to it; one that declares too much never does.
    const withShell = await setup(host);
    const pad = Buffer.alloc(THUMB.inline.large + 1024);
    writeFileSync(path.join(withShell.cwd, 'renders', 'bomb.png'), Buffer.concat([declaring(30_000, 30_000), pad]));
    writeFileSync(path.join(withShell.cwd, 'renders', 'big.png'), Buffer.concat([declaring(3000, 2000), pad]));
    expect(await withShell.ask('renders/bomb.png')).toBeNull();
    expect(shell).toBe(0);
    expect(await withShell.ask('renders/big.png')).toMatch(/^data:image\/jpeg;base64,/);
    expect(shell).toBe(1);
  });
});

describe('a shared file outside the folder that a widget names', () => {
  it('is the very file that was handed over, unchanged, or nothing: on the desktop and the phone alike', async () => {
    const { app, home, id } = await setup();
    const outside = path.join(home, 'elsewhere', 'chart.png');
    mkdirSync(path.dirname(outside), { recursive: true });
    writeFileSync(outside, png());
    const st = statSync(outside, { bigint: true });
    const handed = { path: outside, size: Number(st.size), mtimeMs: statSync(outside).mtimeMs, ino: st.ino.toString(), dev: Number(st.dev), inside: false, granted: true, sha256: createHash('sha256').update(png()).digest('hex') };
    app.sessions.get(id)!.add({ id: 'share', type: 'tool', name: 'SendUserFile', kind: 'share', title: 'Shared', status: 'done', detail: { files: [{ path: outside, name: 'chart.png' }] }, handed: [handed] } as never);
    expect(await widgetPictureData(app, id, outside, 640)).toBe(`data:image/png;base64,${png().toString('base64')}`);
    // Another picture put at that place since: not what the person handed over.
    writeFileSync(outside, png(9, 9));
    expect(await widgetPictureData(app, id, outside, 640)).toBeNull();
    expect(await widgetPictureData(app, id, outside, 960)).toBeNull();
  });
});

describe('a stream of a file is no picture', () => {
  it.runIf(process.platform === 'win32')('a colon past the drive letter is refused before the disk is asked', async () => {
    const { cwd, ask } = await setup();
    writeFileSync(path.join(cwd, 'notes.txt'), 'plain');
    try {
      writeFileSync(path.join(cwd, 'notes.txt:hidden.png'), png());
    } catch {
      /* a volume without streams: the refusal below stands all the same */
    }
    expect(await ask('./notes.txt:hidden.png')).toBeNull();
    expect(await ask(path.join(cwd, 'notes.txt:hidden.png'))).toBeNull();
    writeFileSync(path.join(cwd, 'renders', 'a.png'), png());
    expect(await ask(path.join(cwd, 'renders', 'a.png'))).toMatch(/^data:image\/png/);
  });
});

describe('a big picture for a widget is scaled off the bridge’s thread', () => {
  const counting = () => {
    const asked: number[] = [];
    const host: ThumbHost = {
      async thumbnail(_file, px) {
        asked.push(px);
        return { mime: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) };
      },
    };
    return { host, asked };
  };
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 9, 0, 16, 1, 0x11, 0, 0xff, 0xd9]);

  it('goes to the scaler at every width and the shell is asked only for what that cannot read; a file card’s picture goes to the shell as before', async () => {
    const { host, asked } = counting();
    const scaled: { file: string; px: number }[] = [];
    const { app, id, cwd, ask } = await setup(host, {
      inline: { small: 0, large: 0 },
      scale: async (file, px) => {
        scaled.push({ file, px });
        // Only what it can read: the shell is asked for the rest.
        return file.endsWith('.png') ? { mime: 'image/jpeg', data: jpeg } : null;
      },
    });
    writeFileSync(path.join(cwd, 'renders', 'a.png'), png(40, 30));
    writeFileSync(path.join(cwd, 'renders', 'b.webp'), Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8X\0\0\0\0\0\0\0\0\x0f\0\0\x0f\0\0', 'latin1'), Buffer.alloc(8)]));
    expect(await ask('renders/a.png', 1280)).toBe(`data:image/jpeg;base64,${jpeg.toString('base64')}`);
    expect(scaled.map((s) => s.px)).toEqual([1280]);
    // A private copy, never the file at its own path.
    expect(scaled[0].file).not.toContain(cwd);
    expect(asked).toEqual([]);
    expect(await ask('renders/b.webp', 960)).toMatch(/^data:image\/jpeg/);
    expect(asked).toEqual([960]);
    // A gallery's tile: as narrow as a file card's picture, and still never the shell's.
    expect(await ask('renders/a.png', 256)).toMatch(/^data:image\/jpeg/);
    expect(scaled.map((s) => s.px)).toEqual([1280, 960, 256]);
    expect(asked).toEqual([960]);
    // The file card of a share keeps the shell's thumbnail.
    app.sessions.get(id)!.add({ id: 'share', type: 'tool', name: 'SendUserFile', kind: 'share', title: 'Shared', status: 'done', detail: { files: [{ path: 'renders/a.png', name: 'a.png' }] } } as never);
    expect((await app.call('file.thumb', { sessionId: id, itemId: 'share', index: 0, size: 480 })).data).toMatch(/^data:image\/jpeg/);
    expect(scaled).toHaveLength(3);
    expect(asked).toEqual([960, 480]);
  });

  it.runIf(process.platform === 'win32')('Windows scales it in a process of its own: a JPEG at the width asked, never wider than the picture', async () => {
    const { host, asked } = counting();
    const { cwd, ask } = await setup(host, { inline: { small: 0, large: 0 } });
    writeFileSync(path.join(cwd, 'renders', 'wide.png'), png(2000, 1200));
    writeFileSync(path.join(cwd, 'renders', 'narrow.png'), png(300, 200));
    const size = async (data: string | null) => pictureSize(reader(Buffer.from(String(data).split(',')[1] ?? '', 'base64')));
    const wide = await ask('renders/wide.png', 640);
    expect(wide).toMatch(/^data:image\/jpeg;base64,/);
    expect(await size(wide)).toEqual({ w: 640, h: 384 });
    expect(await size(await ask('renders/narrow.png', 960))).toEqual({ w: 300, h: 200 });
    expect(asked).toEqual([]);
  }, 60_000);
});
