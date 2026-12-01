import { existsSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright-core';
import { clickScript, evalCheckScript, evalScript, focusedScript, locateScript, readScript, scrollScript, snapshotScript, typeScript, waitScript } from '../src/features/rail/browser-scripts';

/**
 * The scripts the agent's browser tools run in a page (browser-scripts.ts), in a real browser (the
 * installed Edge, headless; skipped where there is none), against small local pages: what each one
 * answers when a selector matches nothing, several things or something that does not show, on a long
 * page, in a frame. One browser: take scratch/heavy.lock when running it by hand.
 */

const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => existsSync(p));

const html = (body: string) => `<!doctype html><meta charset="utf-8"><title>page</title><body style="margin:20px;font:15px sans-serif">${body}`;

function serve(pages: (path: string, origin: string) => string | undefined): Promise<{ url: string; close: () => void }> {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      const origin = `http://${req.headers.host}`;
      const body = pages((req.url ?? '/').split('?')[0], origin);
      res.writeHead(body === undefined ? 404 : 200, { 'content-type': 'text/html' }).end(body ?? 'not found');
    });
    s.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => s.close() }));
  });
}

type Out = Record<string, unknown> & { error?: string; text?: string; target?: string };

describe.skipIf(!EDGE)('the page scripts of the browser tools, in a real page', () => {
  let browser: Browser;
  let a: { url: string; close: () => void };
  let other: { url: string; close: () => void };
  const open = async (path: string): Promise<Page> => {
    const p = await browser.newPage({ viewport: { width: 400, height: 600 } });
    await p.goto(a.url + path);
    return p;
  };
  const run = (p: Page, script: string) => p.evaluate(script) as Promise<Out>;

  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: EDGE, headless: true });
    other = await serve(() => html('<p>Other site.</p><input id="theirs" type="password">'));
    const pages: Record<string, (origin: string) => string> = {
      '/form': () =>
        html(`<h1>Order</h1>
          <label>Size <select id="size"><option value="s">Small</option><option value="l">Large</option></select></label>
          <label>Name <input id="name"></label>
          <label>Count <input id="count" type="number"></label>
          <input id="pw" type="password" aria-label="Password">
          <button class="save" onclick="out.textContent='first'">Save</button>
          <button class="save" onclick="out.textContent='second'">Save</button>
          <button class="ghost" style="display:none">Ghost</button>
          <div style="position:relative;height:40px"><button id="under" onclick="out.textContent='under'">Under</button><div id="cover" style="position:absolute;inset:0"></div></div>
          <p id="out"></p><p id="late" style="display:none">Late</p>`),
      '/inner': () => html('<p>Inner text.</p><input id="inner-field" placeholder="Inner field"><input type="password" aria-label="Inner password"><button id="inner-btn" onclick="this.textContent=\'Inner clicked\'">Inner button</button>'),
      '/frames': () => html(`<h1>Frames</h1><p>Outer.</p><iframe id="same" title="Preview" src="/inner" width="300" height="120"></iframe><iframe id="cross" src="${other.url}/" width="300" height="80"></iframe>`),
      '/long': () => html(`<h1>Long</h1>${Array.from({ length: 400 }, (_, i) => `<p style="height:60px"><a href="/p/${i}">Link number ${i}</a></p>`).join('')}<button id="end">End</button>`),
      '/shell': () => html(`<div style="height:100vh;overflow:hidden;margin:-20px"><main id="list" style="height:300px;overflow-y:auto">${Array.from({ length: 80 }, (_, i) => `<p style="height:40px">Row ${i}</p>`).join('')}</main></div>`),
    };
    a = await serve((path) => pages[path]?.(''));
  });
  afterAll(async () => {
    await browser?.close();
    a?.close();
    other?.close();
  });

  it('outlines a page with a name per element, and a control\'s own words are not its label', async () => {
    const p = await open('/form');
    const snap = await run(p, snapshotScript(12_000));
    expect(snap.text).toContain('combobox "Size" = "Small"');
    expect(snap.text).not.toContain('SmallLarge');
    expect(snap.text).toMatch(/\[e\d+\] button "Save"\n\[e\d+\] button "Save"/);
    // What does not show is not listed.
    expect(snap.text).not.toContain('Ghost');
    // One part of the page.
    const part = await run(p, snapshotScript(12_000, true, 'label'));
    expect(part.count).toBe(1);
    expect((await run(p, snapshotScript(12_000, true, '#nope'))).error).toMatch(/Nothing on the page matches "#nope"/);
    await p.close();
  });

  it('says how many elements a cut outline left out', async () => {
    const p = await open('/long');
    const snap = await run(p, snapshotScript(2_000));
    expect(snap.truncated).toBe(true);
    expect(Number(snap.left)).toBeGreaterThan(300);
    expect(Number(snap.count) + Number(snap.left)).toBe(402);
    await p.close();
  });

  it('a click says when several elements match, when one is covered, and what is close to a selector that matches nothing', async () => {
    const p = await open('/form');
    const twins = await run(p, clickScript({ selector: '.save' }));
    expect(twins.several).toMatch(/^2 elements match; this is the first one that shows/);
    expect(await p.textContent('#out')).toBe('first');
    expect((await run(p, clickScript({ text: 'Save' }))).several).toMatch(/^2 elements match/);
    // A reference is exact: nothing to add.
    const snap = await run(p, snapshotScript(12_000));
    const second = [...String(snap.text).matchAll(/\[(e\d+)\] button "Save"/g)][1][1];
    const exact = await run(p, clickScript({ ref: second }));
    expect(exact.several).toBe('');
    expect(await p.textContent('#out')).toBe('second');

    const covered = await run(p, clickScript({ selector: '#under' }));
    expect(covered.over).toBe('div#cover');
    expect(await p.textContent('#out')).toBe('under');

    expect((await run(p, clickScript({ selector: '.ghost' }))).error).toMatch(/is on the page but does not show/);
    expect((await run(p, clickScript({ selector: '#sav' }))).error).toMatch(/Nothing on the page matches "#sav"\. Close to it: button\.save/);
    expect((await run(p, clickScript({ selector: '#zzz' }))).error).toMatch(/browser_snapshot lists what is there/);
    const missing = await run(p, clickScript({ text: 'Publish' }));
    expect(missing.error).toMatch(/Nothing to click on the page is called "Publish"\. There is: combobox "Size", textbox "Name"/);
    expect((await run(p, clickScript({ ref: 'e999' }))).error).toMatch(/No element has the reference e999 any more/);
    await p.close();
  });

  it('typing: a select lists its options when the name is not one, and a field that refused the text says what it holds', async () => {
    const p = await open('/form');
    expect((await run(p, typeScript({ selector: '#size' }, 'Huge', false))).error).toMatch(/has no option "Huge"\. Its options: "Small", "Large"\./);
    expect((await run(p, typeScript({ selector: '#size' }, 'large', false))).target).toBe('combobox "Size"');
    expect(await p.inputValue('#size')).toBe('l');
    const ok = await run(p, typeScript({ selector: '#name' }, 'Ada', false));
    expect(ok.holds).toBeUndefined();
    const refused = await run(p, typeScript({ selector: '#count' }, 'many', false));
    expect(refused.holds).toBe('');
    expect((await run(p, typeScript({ selector: '#pw' }, 'x', false))).error).toMatch(/does not type into password/);
    await p.close();
  });

  it('a long way is scrolled at once and lands where it was asked to, watched or not', async () => {
    const p = await open('/long');
    for (const smooth of [false, true]) {
      const bottom = await run(p, scrollScript({}, 'bottom', undefined, smooth));
      expect(bottom.text).toMatch(/\(at the bottom\)$/);
      const top = await run(p, scrollScript({}, 'top', undefined, smooth));
      expect(top.text).toMatch(/^0 of \d+ px \(at the top\)$/);
      const by = await run(p, scrollScript({}, undefined, 300, smooth));
      expect(by.text).toMatch(/^300 of /);
      await run(p, scrollScript({}, 'top', undefined, false));
    }
    // The element a click is about to land on, far down: there at once, in view.
    const loc = (await run(p, locateScript({ selector: '#end' }))) as unknown as { rect: { y: number }; vh: number };
    expect(loc.rect.y).toBeGreaterThan(0);
    expect(loc.rect.y).toBeLessThan(loc.vh);
    await p.close();
  });

  it('a page that scrolls inside one area is scrolled there, and says so', async () => {
    const p = await open('/shell');
    const r = await run(p, scrollScript({}, 'bottom', undefined, false));
    expect(r.text).toMatch(/\(at the bottom\), in main#list \(the page itself does not scroll\)$/);
    expect(await p.evaluate(() => document.getElementById('list')!.scrollTop)).toBeGreaterThan(1000);
    await p.close();
  });

  it('frames of the same site are part of the page; another site\'s frame is named and left alone', async () => {
    const p = await open('/frames');
    await p.frames().find((f) => f.url().endsWith('/inner'))!.waitForSelector('#inner-btn');
    const snap = await run(p, snapshotScript(12_000));
    const text = String(snap.text);
    expect(text).toMatch(/\[e\d+\] frame "Preview" -> \/inner\n {2}\[e\d+\] textbox "Inner field"\n {2}\[e\d+\] button "Inner button"/);
    expect(text).toMatch(/frame "cross" -> http:\/\/127\.0\.0\.1:\d+\/ \(another site: its content is not listed\)/);
    // A password field has a reference only in the page itself, never in a frame.
    expect(text).not.toMatch(/password/i);
    // By reference, by selector and by text: the frame's button is found and clicked where it is.
    const ref = /\[(e\d+)\] button "Inner button"/.exec(text)![1];
    const loc = (await run(p, locateScript({ ref }))) as unknown as { rect: { x: number; y: number } };
    const frameBox = await p.locator('#same').boundingBox();
    expect(loc.rect.y).toBeGreaterThan(frameBox!.y);
    expect((await run(p, clickScript({ ref }))).target).toBe('button "Inner button"');
    expect((await run(p, clickScript({ selector: '#inner-btn' }))).target).toBe('button "Inner clicked"');
    expect((await run(p, typeScript({ selector: '#inner-field' }, 'hello', false))).target).toBe('textbox "Inner field"');
    expect(await p.frames().find((f) => f.url().endsWith('/inner'))!.inputValue('#inner-field')).toBe('hello');
    expect((await run(p, focusedScript)).target).toBe('textbox "Inner field"');
    // The text of the page, then of its frames.
    const read = await run(p, readScript(undefined, 20_000));
    expect(read.text).toMatch(/Outer\.[\s\S]*\[frame \/inner\]\nInner text\./);
    expect(read.text).toMatch(/\[frame http:\/\/127\.0\.0\.1:\d+\/: another site, its text is not read here\]/);
    expect(read.text).not.toContain('Other site.');
    await p.close();
  });

  it('reads a field by what it holds, never a password', async () => {
    const p = await open('/form');
    await p.fill('#name', 'Ada');
    await p.fill('#pw', 'made-up');
    expect((await run(p, readScript('#name', 100))).text).toBe('Ada');
    expect((await run(p, readScript('#size', 100))).text).toBe('Small');
    expect((await run(p, readScript('#pw', 100))).text).toBe('');
    const missing = await run(p, readScript('#nam', 100));
    expect(missing).toMatchObject({ missing: true, hint: 'input#name' });
    await p.close();
  });

  it('a script that does not parse comes back with the parser\'s words, one that throws with the error\'s', async () => {
    const p = await open('/form');
    expect((await run(p, evalCheckScript('syntax error here(', false))).syntax).toMatch(/Unexpected identifier/);
    expect(await run(p, evalCheckScript('const a = await Promise.resolve(2); return a', true))).toEqual({ ok: true });
    expect(await run(p, evalCheckScript('document.title', false))).toEqual({ ok: true });
    expect((await run(p, evalScript('return nope.x', 100, 2000, false))).error).toBe('The script threw: ReferenceError: nope is not defined');
    expect((await run(p, evalScript('document.title', 100, 2000, false))).text).toBe('"page"');
    await p.close();
  });

  it('a wait that runs out says what it found instead', async () => {
    const p = await open('/form');
    const none = await run(p, waitScript('#never', 200));
    expect(none).toMatchObject({ timedOut: true });
    expect(none.text).toMatch(/^Nothing on the page matches it\./);
    const hidden = await run(p, waitScript('#late', 200));
    expect(hidden.text).toBe('It is on the page but does not show (no size, or hidden by its styles).');
    const there = await run(p, waitScript('#name', 200));
    expect(there.timedOut).toBeUndefined();
    expect((await run(p, waitScript('a[[', 200))).error).toMatch(/not a valid CSS selector/);
    await p.close();
  });
});
