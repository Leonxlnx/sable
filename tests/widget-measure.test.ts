import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Frame, type Page } from 'playwright-core';
import { baseCss, fontFaces } from '../src/features/genui/theme';

/**
 * The widget frame's height (public/widget-frame.html), in a real page: the installed Edge, headless (skipped
 * where there is none), the frame given the app's stylesheet and its two fonts as the app gives them. The first
 * height the frame reports after the finished widget is drawn must be the height it settles on: the conversation
 * takes it at once (a widget drawn for the first time, a start into a chat), and a later one moves the text.
 * One browser: take scratch/heavy.lock when running it by hand.
 *
 * Round 3 of the wobble track read "173, then 184" for its chart (a paragraph closes it). The 11 px were that
 * paragraph's bottom margin, turned on by the harness's recorder appending a hidden probe to the widget's body
 * (the frame's :last-child rule no longer matched): not the app. What does differ by moment in the app is the
 * fonts: drawn while they load, text wraps in the fallback font.
 */

const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => existsSync(p));

const font = (file: string) => 'data:font/woff2;base64,' + readFileSync(new URL(`../node_modules/@fontsource-variable/${file}`, import.meta.url)).toString('base64');
const FRAME = readFileSync(new URL('../public/widget-frame.html', import.meta.url), 'utf8');

/**
 * The app's side, as WidgetFrame.tsx does it: on `ready`, init (stylesheet and fonts) and the final render at once.
 * `hold`: not before the test says so (`window.go()`), so it can reach into the widget's frame first.
 */
const host = (css: string, fonts: string, code: string, width: number, hold = false) => `<!doctype html><html><body style="margin:0">
<iframe id="f" sandbox="allow-scripts" src="/widget-frame.html" style="width:${width}px;height:160px;border:0;display:block"></iframe>
<script>
window.log = [];
window.ready = false;
const go = new Promise((r) => (window.go = r));
const f = document.getElementById('f');
addEventListener('message', async (e) => {
  const d = e.data;
  if (!d || d.__sable !== 1) return;
  log.push({ type: d.type, h: d.h, final: d.final, late: d.late });
  if (d.type === 'size') f.style.height = d.h + 'px';
  if (d.type !== 'ready') return;
  window.ready = true;
  if (${hold}) await go;
  const inner = f.contentWindow.frames[0];
  inner.postMessage({ __sable: 1, type: 'init', css: ${JSON.stringify(css)}, fonts: ${JSON.stringify(fonts)} }, '*');
  inner.postMessage({ __sable: 1, type: 'render', code: ${JSON.stringify(code)}, final: true }, '*');
});
</script></body></html>`;

type Entry = { type: string; h?: number; final?: boolean; late?: boolean };

// Each case waits for its frame to settle (up to 10 s, then half a second with nothing new): far past the default
// 5 s under a loaded run, where the cut-off test closed its page under a pending read ("page closed").
describe.skipIf(!EDGE)('a widget’s first height is the one it keeps (public/widget-frame.html)', { timeout: 120_000 }, () => {
  let browser: Browser;
  let server: http.Server;
  let origin = '';
  let page = '';
  const fonts = fontFaces(font('inter/files/inter-latin-opsz-normal.woff2'), font('geist-mono/files/geist-mono-latin-wght-normal.woff2'));

  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: EDGE, headless: true });
    server = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' }).end(req.url?.startsWith('/widget-frame.html') ? FRAME : page);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await browser?.close();
    server?.close();
  });

  /**
   * Opens a frame with `code` at `width` and returns every height it reported after its final render (the one that
   * says the finished widget is drawn: a render before the fonts were in says it is `late`), once it settled. `before`
   * runs in the widget's frame before the app gives it anything.
   */
  async function heights(code: string, width: number, then?: (inner: Frame) => Promise<void>, before?: (inner: Frame) => Promise<void>, seen?: Entry[]) {
    page = host(baseCss(), fonts, code, width, !!before);
    // A context of its own: nothing of the fonts is warm from the case before.
    const ctx = await browser.newContext({ viewport: { width: 900, height: 700 } });
    const p: Page = await ctx.newPage();
    try {
      await p.goto(origin + '/');
      if (before) {
        await expect.poll(() => p.evaluate(() => (window as unknown as { ready: boolean }).ready), { timeout: 10_000 }).toBe(true);
        const inner = p.frames().find((fr) => fr.parentFrame()?.parentFrame());
        if (!inner) throw new Error('no widget frame');
        await before(inner);
        await p.evaluate(() => (window as unknown as { go: () => void }).go());
      }
      const after = async () => {
        const log = (await p.evaluate(() => (window as unknown as { log: Entry[] }).log)) as Entry[];
        if (seen) seen.splice(0, seen.length, ...log);
        const at = log.findIndex((m) => m.type === 'rendered' && m.final && !m.late);
        return at < 0 ? [] : log.slice(at + 1).filter((m) => m.type === 'size').map((m) => m.h as number);
      };
      await expect.poll(async () => (await after()).length, { timeout: 10_000 }).toBeGreaterThan(0);
      const inner = p.frames().find((fr) => fr.parentFrame()?.parentFrame());
      if (!inner) throw new Error('no widget frame');
      await inner.evaluate(() => document.fonts.ready.then(() => document.fonts.status));
      if (then) await then(inner);
      // Settled: nothing new for half a second.
      let n = -1;
      for (let i = 0; i < 40; i++) {
        await p.waitForTimeout(500);
        const now = (await after()).length;
        if (now === n) break;
        n = now;
      }
      return after();
    } finally {
      await ctx.close();
    }
  }

  const PARA = 'The session module keeps its state in one place and the bridge applies every event in order so the window reads it once per frame while the agent works through the files one at a time.';
  const WIDE = 'Wide wide wide mmmm wwww mmmm wwww mmmm wwww mmmm wwww mmmm wwww iiii llll iiii llll mmmm wwww mmmm wwww mmmm wwww mmmm wwww mmmm wwww mmmm wwww mmmm wwww.';

  it('text whose lines wrap by the font: the first height is the settled one (461, then 482 before)', async () => {
    for (const width of [300, 420]) {
      const h = await heights(`<p>${WIDE} ${WIDE}</p><p>${PARA} ${PARA}</p>`, width);
      expect(h.length).toBeGreaterThan(0);
      expect(new Set(h), `${width} px: ${h.join(', ')}`).toEqual(new Set([h[0]]));
    }
  });

  it('fonts that come after the frame’s wait: the drawing says it is late, and the height after it is the one it keeps (wobble round 3, item 4)', async () => {
    // A page under load (a whole test run once): the fonts took longer than the frame's one second. Drawn then in the
    // fallback font, the text wrapped elsewhere and its height was not the one it kept. Here the frame's own wait for
    // them is held 1.6 s, as a slow load holds it; the faces themselves load when the text first needs them.
    const log: Entry[] = [];
    const h = await heights(
      `<p>${WIDE} ${WIDE}</p><p>${PARA} ${PARA}</p>`,
      300,
      undefined,
      async (inner) => {
        await inner.evaluate(() => {
          const load = document.fonts.load.bind(document.fonts);
          document.fonts.load = (font: string, text?: string) => new Promise<FontFace[]>((r) => setTimeout(() => r(load(font, text)), 1600));
        });
      },
      log,
    );
    const rendered = log.filter((m) => m.type === 'rendered' && m.final);
    // Drawn at the wait's end and said to be late, then drawn for good once the fonts were in.
    expect(rendered.map((m) => !!m.late)).toEqual([true, false]);
    expect(h.length).toBeGreaterThan(0);
    expect(new Set(h), h.join(', ')).toEqual(new Set([h[0]]));
    // The settled height is the one the fonts give: the same as a frame whose fonts came in time.
    const inTime = await heights(`<p>${WIDE} ${WIDE}</p><p>${PARA} ${PARA}</p>`, 300);
    expect(h[0]).toBe(inTime[0]);
    // The app takes no height of a late drawing as the widget's: it waits for the frame's word (WidgetFrame.tsx).
    expect(readFileSync(new URL('../src/features/genui/WidgetFrame.tsx', import.meta.url), 'utf8')).toContain('if (m.final && m.late === true) {');
  });

  it('a chart closed by a paragraph (the wobble fixture): 173 from the first answer, the paragraph’s margin trimmed', async () => {
    const bars = Array.from({ length: 8 }, (_, i) => `<div style="flex:1;background:var(--series-${(i % 4) + 1});height:${20 + ((i * 37 + 33) % 80)}%"></div>`).join('');
    const h = await heights(`<div style="display:flex;gap:12px;align-items:flex-end;height:120px">${bars}</div><p class="muted">Tests per module, week 3.</p>`, 680);
    expect(h).toEqual([173]);
  });

  it('a trailing margin counts the same from the first answer: a closing heading, a margin collapsing through a bare body', async () => {
    const heading = await heights(`<p>${PARA}</p><h3>What comes next</h3>`, 520);
    expect(new Set(heading), heading.join(', ')).toEqual(new Set([heading[0]]));
    const bare = await heights('<style>body{padding:0}</style><div style="height:40px;margin-bottom:24px;background:var(--fill-2)"></div>', 520);
    // The frame's body is its own block formatting context (overflow hidden on html and body, the genui round):
    // the trailing margin counts inside it, the same from the first answer.
    expect(bare).toEqual([64]);
  });

  it('the height follows the page: an element put after the content turns the closing paragraph’s margin on (the harness’s probe)', async () => {
    const h = await heights('<div style="height:120px"></div><p>Tests per module, week 3.</p>', 680, async (inner) => {
      await inner.evaluate(() => {
        const probe = document.createElement('div');
        probe.style.cssText = 'position:fixed;left:-8px;top:-8px;width:1px;height:1px;visibility:hidden';
        document.body.append(probe);
      });
    });
    // 16 + 120 + 20.925 + 16 = 172.925; with the paragraph's .75em (10.125) after it, 183.05.
    expect(h).toEqual([173, 184]);
  });
});
