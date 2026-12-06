/**
 * Pictures in a widget by path (server/services/widget-pictures.ts, `widget.picture`; the frame's side in
 * public/widget-frame.html, the window's in src/features/genui/pictures.ts): a widget names a picture file
 * of its chat, the bridge alone decides what may be read. Inside the chat's folder as it is named there,
 * never through a link, a picture by name and by bytes, bounded; everything else is the same `null`, so a
 * hostile widget asking for another path gets nothing. Demo agent only.
 */
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';
import { CONTAIN } from '../server/core/contain';
import { registerThumbs } from '../server/services/thumbs';
import { PICTURE, isPicturePath, pictureFile, pictureTarget, registerWidgetPictures } from '../server/services/widget-pictures';
import { widgetPics } from '../server/services/phone';
import { encodePng } from '../server/providers/demo-pictures';
import { FramePictures, PICTURES, isPictureData, pictureWidth, readPictureAsk } from '../src/features/genui/pictures';

// The walks stand in for Linux's proof where no handle names its file (as in tests/thumbs.test.ts).
if (CONTAIN.how === 'none') CONTAIN.how = 'walk';

const homes: string[] = [];
const apps: App[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.dispose();
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const png = (w = 8, h = 5) => encodePng(w, h, new Uint8Array(w * h * 3).fill(90));

async function setup() {
  const home = mkdtempSync(path.join(tmpdir(), 'sable-wpics-'));
  homes.push(home);
  const app = new App({ home, quiet: true, providers: [(ctx) => new DemoProvider(ctx, { speed: 0 })] });
  apps.push(app);
  registerWidgetPictures(app, registerThumbs(app, { pdf: null }));
  const cwd = path.join(home, 'chat');
  const outside = path.join(home, 'elsewhere');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(outside, { recursive: true });
  const id = (await app.call('session.create', { provider: 'demo', cwd })).session.id;
  const put = (dir: string, name: string, body: Buffer | string) => {
    const f = path.join(dir, name);
    mkdirSync(path.dirname(f), { recursive: true });
    writeFileSync(f, body);
    return f;
  };
  const ask = (src: string, size = 640) => app.call('widget.picture', { sessionId: id, src, size }).then((r) => r.data);
  return { app, home, cwd, outside, id, put, ask };
}

describe('widget.picture: what a widget may show by path', () => {
  it('a picture in the chat folder, by a relative path, an absolute one inside it, or a file: URL', async () => {
    const { cwd, put, ask } = await setup();
    const file = put(cwd, 'renders/glass water.png', png());
    const want = `data:image/png;base64,${png().toString('base64')}`;
    expect(await ask('renders/glass water.png')).toBe(want);
    expect(await ask('./renders/glass water.png')).toBe(want);
    expect(await ask('renders/glass%20water.png')).toBe(want);
    expect(await ask(file)).toBe(want);
    expect(await ask(`file:///${file.replace(/\\/g, '/').replace(/^\//, '')}`.replace(/ /g, '%20'))).toBe(want);
  });

  it('a hostile widget asking for any other path gets nothing: outside, another scheme, a network path, a link, a non-picture, too large', async () => {
    const { cwd, outside, put, ask } = await setup();
    const secret = put(outside, 'secret.png', png(9, 9));
    put(cwd, 'notes.txt', 'not a picture');
    put(cwd, 'fake.png', 'PNG? no: plain text with a picture name');
    put(cwd, 'config.json', '{"token":"x"}');
    for (const src of [
      '../elsewhere/secret.png',
      secret,
      `file:///${secret.replace(/\\/g, '/').replace(/^\//, '')}`,
      'renders/../../elsewhere/secret.png',
      'notes.txt',
      'config.json',
      'fake.png',
      'missing.png',
      '\\\\server\\share\\a.png',
      '//server/share/a.png',
      'https://example.com/a.png',
      'data:image/png;base64,iVBORw0KGgo=',
      'javascript:alert(1)',
      '',
      'x'.repeat(PICTURE.srcMax + 1) + '.png',
      cwd,
    ])
      expect(await ask(src), src).toBeNull();
    // A folder in the chat's folder that leads out (a junction needs no privilege on Windows).
    mkdirSync(path.join(outside, 'shots'), { recursive: true });
    put(outside, 'shots/out.png', png(7, 7));
    symlinkSync(path.join(outside, 'shots'), path.join(cwd, 'shots'), 'junction');
    expect(await ask('shots/out.png')).toBeNull();
    expect(await pictureFile(cwd, 'shots/out.png')).toEqual({ refused: 'link' });
    // The file itself a link (where this user may make one), and a hard link to a file outside.
    let linked = false;
    try {
      symlinkSync(secret, path.join(cwd, 'leak.png'), 'file');
      linked = true;
    } catch {
      /* no symlinks for this user: that part is skipped */
    }
    if (linked) expect(await ask('leak.png')).toBeNull();
    linkSync(secret, path.join(cwd, 'hard.png'));
    expect(await ask('hard.png')).toBeNull();
    // Too large on disk: not read at all.
    put(cwd, 'big.png', png(64, 64));
    const was = PICTURE.fileMax;
    PICTURE.fileMax = 100;
    try {
      expect(await pictureFile(cwd, 'big.png')).toEqual({ refused: 'big' });
      expect(await ask('big.png')).toBeNull();
    } finally {
      PICTURE.fileMax = was;
    }
  });

  it('names what it refuses (for tests; the window only ever sees null)', () => {
    expect(pictureTarget('https://x/a.png', 'C:/chat')).toEqual({ refused: 'scheme' });
    expect(pictureTarget('\\\\host\\share\\a.png', 'C:/chat')).toEqual({ refused: 'scheme' });
    expect(pictureTarget('//host/a.png', 'C:/chat')).toEqual({ refused: 'scheme' });
    expect('path' in pictureTarget('renders/a.png', process.cwd())).toBe(true);
    expect(isPicturePath('renders/a.png')).toBe(true);
    expect(isPicturePath('renders/a.txt')).toBe(false);
    expect(isPicturePath('https://example.com/a.png')).toBe(false);
  });

  it('a chat that does not exist gets nothing', async () => {
    const { app, cwd, put } = await setup();
    put(cwd, 'a.png', png());
    expect((await app.call('widget.picture', { sessionId: 'nope', src: 'a.png', size: 320 })).data).toBeNull();
  });
});

describe('the window: what it passes on and what it hands the frame', () => {
  it('reads a frame’s ask as untrusted and only ever hands over picture data', () => {
    expect(readPictureAsk({ id: 3, src: 'renders/a.png', w: 700 })).toEqual({ id: 3, src: 'renders/a.png', size: 960 });
    expect(readPictureAsk({ id: 3, src: 'a.png', w: 99_999 })?.size).toBe(1600);
    for (const bad of [{ id: 0, src: 'a.png' }, { id: 1.5, src: 'a.png' }, { id: '1', src: 'a.png' }, { id: 2, src: '' }, { id: 2, src: 7 }, { id: 2, src: 'x'.repeat(PICTURES.srcMax + 1) }]) expect(readPictureAsk(bad as never)).toBeNull();
    expect(pictureWidth(100)).toBe(160);
    expect(isPictureData('data:image/png;base64,AAAA')).toBe(true);
    for (const bad of ['data:text/html;base64,PGgxPg==', 'data:image/svg+xml;base64,PHN2Zz4=', 'blob:x', 'file:///a.png', null]) expect(isPictureData(bad)).toBe(false);
  });

  it('a frame asks for at most its budget of distinct pictures', () => {
    const b = new FramePictures(2);
    expect(b.allow('a.png')).toBe(true);
    expect(b.allow('b.png')).toBe(true);
    expect(b.allow('a.png')).toBe(true);
    expect(b.allow('c.png')).toBe(false);
  });

  it('the frame resolves nothing itself: its policy allows no file and no network, and a path goes to the app', () => {
    const html = readFileSync(path.join(__dirname, '../public/widget-frame.html'), 'utf8');
    const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)![1];
    expect(csp).toContain("img-src data: blob:");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("default-src 'none'");
    // The answer is accepted from the app's window only, for an id it asked, and only as picture data.
    expect(html).toContain("if (e.source !== HOST) return;");
    expect(html).toMatch(/data:image\\\/\(png\|jpeg\|gif\|webp\);base64,\[A-Za-z0-9\+\/=\]\+\$/);
    expect(html).toContain("send({ type: 'picture', id: id, src: p.slice(0, 1024), w: w });");
  });
});

describe('the phone: a widget’s picture files', () => {
  it('counts the pictures a widget names by path after its inlined ones', () => {
    const code = '<div class="gallery"><figure><img src="renders/a.png" alt=""></figure><img src=\'b.jpg\'><img src="https://x/c.png"><img src="notes.txt"><img src="renders/a.png"></div>';
    expect(widgetPics({ code })).toEqual(['renders/a.png', 'b.jpg']);
  });
});
