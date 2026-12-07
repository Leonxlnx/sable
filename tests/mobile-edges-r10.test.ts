/**
 * Cook round 10 on the phone: one set of edges and the sheet's keys, measured in a real page (the installed Edge,
 * headless; skipped where there is none) with the phone's own stylesheets and fonts, the pattern of
 * tests/mobile-review-r08.test.ts. One browser: take scratch/heavy.lock when running it by hand.
 *
 * Two insets only: the text edge (the 20 px gutter: where words start and end) and the card edge (12 px: a card, a
 * well or a field, 8 px out from the words it holds).
 * - The sheet's keys, one rule (lib/asks.ts `sheetRows`): the ivory key from text edge to text edge; standing grants
 *   as quiet words in one row; refusals as quiet words on the sheet's two edges; one grant and one refusal share a
 *   line. Skip and Later stand in the question's head at its two ends, words on the text edge.
 * - cook r11: a question's "Something else" field stands on the column's text edge at both sides (20 px), as every field.
 * - A tablet's card: the first refusal's word on the card's own text edge, the last key ending on it.
 * - cook r11: Changes: a file's peek card on the column's edges (20 px) at both sides. Accounts: "and N more" on the chat titles' edge.
 *   Limits: the hairline between signed-out accounts ends as far in as it starts.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright-core';

const ASKS = '../mobile/src/lib/asks';
const asks = (await import(/* @vite-ignore */ ASKS)) as {
  sheetRows: (grants: string[], denials: string[], width: number) => 1 | 2;
  keysInWideRow: (first: string | undefined, rest: string[], denials?: number) => boolean;
  pairRow: (grants: string[], denials: string[], width: number) => boolean;
};

const TEXT = 20;
const CARD = 12;

describe('the sheet\'s keys, one rule', () => {
  it('one standing grant and one refusal share a line; more of either take the grants\' row and the refusals\' row', () => {
    expect(asks.sheetRows(['Allow all edits this session'], ['Deny'], 372)).toBe(1);
    expect(asks.sheetRows([], ['Deny'], 372)).toBe(1);
    expect(asks.sheetRows(['Allow for this session', 'Always allow "npm test"'], ['Decline', 'Decline and stop'], 372)).toBe(2);
    expect(asks.sheetRows(['Allow for this session'], ['Decline', 'Decline and stop'], 372)).toBe(2);
    // one of each whose words do not fit a line: two rows
    expect(asks.sheetRows(['Always allow Bash(npm run test:integration -- --watch)'], ['Deny'], 372)).toBe(2);
  });

  it('Prompts.tsx lays the rule out once: grants and refusals as words, Skip and Later in the head', () => {
    const tsx = readFileSync(new URL('../mobile/src/screens/Prompts.tsx', import.meta.url), 'utf8');
    expect(tsx).toContain('<div className="ask-grants">{more.map((o) => key(o, \'ask-more ask-word\'))}</div>');
    expect(tsx).toContain('ask-deny ask-more ask-word');
    // every refusal one tone: no quieter second refusal
    expect(tsx).not.toContain('ask-quiet');
    const head = tsx.slice(tsx.indexOf('<div className="q-head">'), tsx.indexOf('<AutoHeight className="q-pane">'));
    expect(head.indexOf('className="q-skip"')).toBeGreaterThan(0);
    expect(head.indexOf('className="q-skip"')).toBeLessThan(head.indexOf('className="q-steps'));
    expect(head.indexOf('className="q-later"')).toBeGreaterThan(head.indexOf('className="q-steps'));
    const foot = tsx.slice(tsx.indexOf('<div className="ask-actions q-actions">'));
    expect(foot.slice(0, foot.indexOf('function OtherRow'))).not.toContain('q-skip');
  });
});

const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => existsSync(p));
const href = (rel: string) => new URL(rel, import.meta.url).href;
const STYLES = ['base.css', 'home.css', 'chat.css', 'sheets.css', 'screens.css', 'changes.css'];
const HEAD =
  ['inter', 'geist-mono'].map((f) => `<link rel="stylesheet" href="${href(`../mobile/node_modules/@fontsource-variable/${f}/index.css`)}">`).join('') +
  STYLES.map((f) => `<link rel="stylesheet" href="${href(`../mobile/src/styles/${f}`)}">`).join('');
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** A permission as Prompts.tsx lays it out (cook r10): the ivory key, the grants' words, the refusals' words. */
function permission(first: string, more: string[], denials: string[], width: number) {
  const one = asks.sheetRows(more, denials, Math.min(width, 560) - 40) === 1;
  const wide = asks.keysInWideRow(first, [...more, ...denials], denials.length);
  // cook r13: the plain sheet's refusal on the ivory key's line (Prompts.tsx `data-pair`)
  const pair = asks.pairRow([first, ...more], denials, Math.min(width, 560) - 40);
  const k = (l: string, cls: string) => `<button type="button" class="btn ask-btn ${cls}" data-k="${esc(l)}">${esc(l)}</button>`;
  return (
    `<div class="sheet-layer"><div class="sheet-scrim"></div><div class="sheet" id="sheet"><i class="sheet-shade"></i><div class="sheet-grip"><span></span></div><div class="sheet-body"><div class="ask">` +
    `<div class="ask-head"><span class="ask-glyph" id="glyph"><svg width="18" height="18"></svg></span><div class="ask-titles"><h2 class="ask-title" id="head-title">Run a command</h2><p class="ask-sub" id="head-sub">Add validate() returning a SessionCheck union; inject Clock; renew from ttlMs</p><span class="ask-end"></span></div><button class="q-later ask-head-later" data-k="Later">Later</button></div>` +
    `<div class="ask-cmd" id="well" style="height:48px"></div>` +
    `<div class="ask-actions-wrap"><div class="ask-actions" id="acts"${pair ? ' data-pair' : ''}>` +
    k(first, 'btn-block btn-primary') +
    `<div class="ask-split"${one ? ' data-one' : ''}${wide ? ' data-wide' : ''}>` +
    (more.length ? `<div class="ask-grants">${more.map((l) => k(l, 'ask-more ask-word')).join('')}</div>` : '') +
    (denials.length ? '<i class="ask-break"></i>' : '') +
    (denials.length ? `<div class="ask-denials">${denials.map((l, i) => k(l, `ask-deny ask-more ask-word${i === 0 ? ' ask-deny-first' : ''}`)).join('')}</div>` : '') +
    `</div></div></div></div></div></div></div>`
  );
}
/** A question as QuestionBody lays it out: Skip, the bars and Later in the head, the answers, "Something else". */
const question = () =>
  `<div class="sheet-layer"><div class="sheet-scrim"></div><div class="sheet" id="sheet"><div class="sheet-grip"><span></span></div><div class="sheet-body"><div class="ask ask-q">` +
  `<div class="q-head"><button type="button" class="q-skip" data-k="Skip">Skip</button><div class="q-steps"><button class="q-step" data-on><i></i></button><button class="q-step"><i></i></button></div><button type="button" class="q-later" data-k="Later">Later</button></div>` +
  `<div class="q-pane"><div class="question"><h2 class="ask-title q-title" id="title">Which logger?</h2><div class="choices q-choices" role="radiogroup">` +
  ['pino', 'winston'].map((o) => `<button type="button" class="choice choice-mark" role="radio"><span class="pick" data-kind="radio"></span><span class="choice-label opt"><span>${o}</span><span class="opt-desc">A logger with its words under it</span></span></button>`).join('') +
  `<label class="choice choice-mark q-other" id="other"><span class="q-other-glyph" id="pencil"></span><input class="q-other-input" id="other-input" placeholder="Something else"></label>` +
  `</div></div></div><div class="ask-actions q-actions"></div></div></div></div></div>`;
const chatUnder = `<div class="screen chat" style="position:fixed;inset:0"><div class="chat-foot"><div class="composer" style="height:96px"></div></div></div>`;

describe.skipIf(!EDGE)('edges, measured with the phone\'s own stylesheets (cook r10)', () => {
  let browser: Browser;
  let dir: string;
  let n = 0;
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: EDGE, headless: true });
    dir = mkdtempSync(join(tmpdir(), 'ck-r10-'));
  });
  afterAll(async () => {
    await browser?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function open(width: number, height: number, body: string): Promise<Page> {
    const file = join(dir, `p${n++}.html`);
    writeFileSync(file, `<!doctype html><html><head><meta charset="utf-8">${HEAD}</head><body>${body}</body></html>`);
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(pathToFileURL(file).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    return page;
  }
  /** Where each marked key's WORDS stand (a range over its text), and its own box. */
  const words = (page: Page) =>
    page.evaluate(() => {
      const out: Record<string, { l: number; r: number; t: number; b: number; boxL: number; boxR: number; h: number }> = {};
      for (const b of document.querySelectorAll<HTMLElement>('[data-k]')) {
        const rg = document.createRange();
        rg.selectNodeContents(b);
        const r = rg.getBoundingClientRect();
        const box = b.getBoundingClientRect();
        out[b.getAttribute('data-k')!] = { l: r.left, r: r.right, t: r.top, b: r.bottom, boxL: box.left, boxR: box.right, h: box.height };
      }
      return out;
    });
  const rect = (page: Page, sel: string) => page.evaluate((s) => { const r = document.querySelector(s)!.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; }, sel);

  it('a phone\'s permission: the ivory key from text edge to text edge, Deny on the left edge and the standing grant on the right, one line', async () => {
    const page = await open(412, 915, chatUnder + permission('Allow edit', ['Allow all edits this session'], ['Deny'], 412));
    const w = await words(page);
    expect(w['Allow edit'].boxL).toBeCloseTo(TEXT, 0);
    expect(w['Allow edit'].boxR).toBeCloseTo(412 - TEXT, 0);
    expect(w['Deny'].l).toBeCloseTo(TEXT, 0);
    expect(w['Allow all edits this session'].r).toBeCloseTo(412 - TEXT, 0);
    // one line, under the ivory key
    expect(Math.abs(w['Deny'].t - w['Allow all edits this session'].t)).toBeLessThan(1);
    expect(w['Deny'].t).toBeGreaterThan(w['Allow edit'].b);
    // Later's word ends on the text edge too
    expect(w['Later'].r).toBeCloseTo(412 - TEXT, 0);
    // cook r13: the description on the title's own edge, the mark hanging before both (critic r20 P05)
    const title = await rect(page, '#head-title');
    const sub = await rect(page, '#head-sub');
    expect(sub.l).toBeCloseTo(title.l, 0);
    expect(sub.t).toBeGreaterThan(title.b - 1);
    expect((await rect(page, '#glyph')).l).toBeCloseTo(TEXT, 0);
    expect(title.l).toBeGreaterThan(TEXT + 18);
    await page.close();
  });

  it('the model panel: the row\'s pill, the hairline and the speeds on one inset (12 px), the words on the text edge (cook r13)', async () => {
    const page = await open(
      412,
      915,
      chatUnder +
        `<div class="sheet-layer"><div class="sheet mp-sheet" id="sheet"><div class="sheet-grip"><span></span></div><div class="sheet-body"><div class="mp">` +
        `<div class="mp-models"><button type="button" class="mp-row" data-on id="on"><span class="mp-name" id="on-name">Demo Large</span></button><button type="button" class="mp-row"><span class="mp-name">Demo Deep</span></button></div>` +
        `<div class="mp-foot" id="foot"><div class="seg" id="seg" style="--n:3;--i:0"><span class="seg-thumb"></span><button class="seg-opt" data-on>Standard</button><button class="seg-opt">Fast</button><button class="seg-opt">Ultrafast</button></div>` +
        `<div class="slider" id="slider"><div class="slider-track" id="track"></div></div></div>` +
        `</div></div></div></div>`,
    );
    const pill = await rect(page, '#on');
    const seg = await rect(page, '#seg');
    const foot = await rect(page, '#foot');
    const line = await page.evaluate(() => {
      const st = getComputedStyle(document.getElementById('foot')!, '::before');
      return { l: parseFloat(st.left), r: parseFloat(st.right) };
    });
    expect(pill.l).toBeCloseTo(CARD, 0);
    expect(pill.r).toBeCloseTo(412 - CARD, 0);
    expect(seg.l).toBeCloseTo(CARD, 0);
    expect(seg.r).toBeCloseTo(412 - CARD, 0);
    expect(foot.l + line.l).toBeCloseTo(CARD, 0);
    expect(foot.r - line.r).toBeCloseTo(412 - CARD, 0);
    // the words and the slider's track on the text edge inside them
    expect((await rect(page, '#on-name')).l).toBeCloseTo(TEXT, 0);
    expect((await rect(page, '#track')).l).toBeCloseTo(TEXT, 0);
    await page.close();
  });

  it('a refusal is always on the left text edge: alone in a plain Allow / Deny sheet too (review r10 M1)', async () => {
    for (const width of [360, 412]) {
      const plain = await open(width, 915, chatUnder + permission('Allow', [], ['Deny'], width));
      const w = await words(plain);
      expect(w['Deny'].l, `${width} plain`).toBeCloseTo(TEXT, 0);
      // nowhere near the right end, where an edit sheet puts its standing grant
      expect(w['Deny'].r, `${width} plain`).toBeLessThan(width / 2);
      // cook r13: on the ivory key's line, left of it, the key filling the rest to the text edge (critic r20 P05-plain)
      expect(Math.abs((w['Deny'].t + w['Deny'].b) / 2 - (w['Allow'].t + w['Allow'].b) / 2), `${width} plain`).toBeLessThan(1.5);
      expect(w['Allow'].boxL, `${width} plain`).toBeGreaterThan(w['Deny'].r);
      expect(w['Allow'].boxR, `${width} plain`).toBeCloseTo(width - TEXT, 0);
      expect(w['Allow'].boxR - w['Allow'].boxL, `${width} plain`).toBeGreaterThan((width - 2 * TEXT) * 0.6);
      expect(w['Deny'].boxR, `${width} plain`).toBeLessThanOrEqual(w['Allow'].boxL + 0.5);
      expect(w['Deny'].h).toBe(48);
      await plain.close();
      // the same place in the sheet with a standing grant beside it, and in the one with two refusals
      const edit = await open(width, 915, chatUnder + permission('Allow edit', ['Allow all edits this session'], ['Deny'], width));
      expect((await words(edit))['Deny'].l, `${width} edit`).toBeCloseTo(TEXT, 0);
      await edit.close();
      const two = await open(width, 915, chatUnder + permission('Allow', [], ['Deny', 'Deny and stop'], width));
      const t = await words(two);
      expect(t['Deny'].l, `${width} two`).toBeCloseTo(TEXT, 0);
      expect(t['Deny and stop'].r, `${width} two`).toBeCloseTo(width - TEXT, 0);
      await two.close();
    }
  });

  it('Codex\'s five answers: the grants\' words from the text edge, Decline on the left edge and Decline and stop on the right, nothing outside the sheet', async () => {
    for (const width of [360, 412]) {
      const page = await open(width, 915, chatUnder + permission('Allow once', ['Allow for this session', 'Always allow "npm test"'], ['Decline', 'Decline and stop'], width));
      const w = await words(page);
      expect(w['Allow for this session'].l, `${width}`).toBeCloseTo(TEXT, 0);
      expect(w['Decline'].l, `${width}`).toBeCloseTo(TEXT, 0);
      expect(w['Decline and stop'].r, `${width}`).toBeCloseTo(width - TEXT, 0);
      expect(Math.abs(w['Decline'].t - w['Decline and stop'].t)).toBeLessThan(1);
      // the refusals stand under every grant
      expect(w['Decline'].t).toBeGreaterThan(w['Always allow "npm test"'].b);
      for (const k of Object.keys(w)) {
        expect(w[k].l, `${width} ${k}`).toBeGreaterThanOrEqual(TEXT - 0.5);
        expect(w[k].r, `${width} ${k}`).toBeLessThanOrEqual(width - TEXT + 0.5);
      }
      // every word key is 48 px, as every key of a sheet
      for (const k of ['Allow for this session', 'Decline', 'Decline and stop']) expect(w[k].h, k).toBe(48);
      await page.close();
    }
  });

  it('a grant too long for the sheet ends in an ellipsis inside it', async () => {
    const long = 'Always allow Bash(npm run test:integration -- --watch --reporter=verbose)';
    const page = await open(412, 915, chatUnder + permission('Allow once', [long], ['Deny'], 412));
    const w = await words(page);
    expect(w[long].boxL).toBeGreaterThanOrEqual(CARD - 4.5);
    expect(w[long].boxR).toBeLessThanOrEqual(412 - CARD + 4.5);
    expect(w['Deny'].l).toBeCloseTo(TEXT, 0);
    await page.close();
  });

  it("a question: Skip and Later at the head's two ends on the text edge, the field on the text edge (cook r11)", async () => {
    const page = await open(412, 915, chatUnder + question());
    const w = await words(page);
    expect(w['Skip'].l).toBeCloseTo(TEXT, 0);
    expect(w['Later'].r).toBeCloseTo(412 - TEXT, 0);
    expect(Math.abs(w['Skip'].t - w['Later'].t)).toBeLessThan(1);
    // a sheet's width apart, never side by side
    expect(w['Later'].l - w['Skip'].r).toBeGreaterThan(200);
    const title = await rect(page, '#title');
    expect(title.l).toBeCloseTo(TEXT, 0);
    expect(w['Skip'].b).toBeLessThan(title.t);
    // cook r13: the field on the answers' pill edge (12 px), its pencil in the radios' column and its words on the
    // answers' own edge (critic r20 P05b: on the column edge both stood off the grid)
    const other = await rect(page, '#other');
    expect(other.l).toBeCloseTo(CARD, 0);
    expect(other.r).toBeCloseTo(412 - CARD, 0);
    const pill = await rect(page, '.q-choices .choice:not(.q-other)');
    expect(other.l).toBeCloseTo(pill.l, 0);
    expect(other.r).toBeCloseTo(pill.r, 0);
    const pencil = await rect(page, '#pencil');
    const pick = await rect(page, '.pick');
    expect(pick.l).toBeCloseTo(TEXT, 0);
    expect(pencil.l).toBeCloseTo(pick.l, 0);
    expect(pencil.r).toBeCloseTo(pick.r, 0);
    expect((await rect(page, '#other-input')).l).toBeCloseTo((await rect(page, '.q-choices .opt')).l, 0);
    // cook r16: the bars stand on the sheet's centre, whatever Skip and Later measure (critic r31 P05b: 32 px left of it)
    const steps = await rect(page, '.q-steps');
    const sheet = await rect(page, '#sheet');
    expect((steps.l + steps.r) / 2).toBeCloseTo((sheet.l + sheet.r) / 2, 0);
    await page.close();
    // in the deck (no Skip) too
    const deck = await open(412, 915, chatUnder + question().replace('<button type="button" class="q-skip" data-k="Skip">Skip</button>', ''));
    const s2 = await rect(deck, '.q-steps');
    expect((s2.l + s2.r) / 2).toBeCloseTo(206, 0);
    expect((await words(deck))['Later'].r).toBeCloseTo(412 - TEXT, 0);
    await deck.close();
  });

  it('a table has its final layout from its first row: no word or figure broken, a wide one scrolls in its well (cook r17, critic r35 M06)', async () => {
    // the Demo's table as lib/md.ts gives it (`tablePlan`: a prose cell in a box of its own; tests/mobile-r17.test.ts)
    const prose = (c: string) => (c.replace(/<[^>]*>/g, '').length > 28 && /\s/.test(c) ? `<span class="md-prose">${c}</span>` : c);
    const demo = [
      ['<code>missing_token</code>', '401', 'No cookie or bearer header', 'Redirect to login'],
      ['<code>invalid_session</code>', '401', 'Unknown token', 'Redirect to login'],
      ['<code>session_expired</code>', '401', 'TTL elapsed with no activity', 'Re-authenticate, keep the draft'],
      ['<code>session_revoked</code>', '401', 'Logged out elsewhere', 'Redirect to login'],
      ['<code>too_many_attempts</code>', '429', 'Login rate limit hit', 'Wait for <code>Retry-After</code>'],
    ];
    const figures = [
      ['p50', '401', '12.5 ms'],
      ['p95', '1,429', '48 ms'],
      ['p99', '12,004', '310.25 ms'],
    ];
    const table = (head: string[], rows: string[][]) =>
      `<div class="md-table"><div class="md-table-in no-drag"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>` +
      rows.map((r) => `<tr>${r.map((c) => `<td>${prose(c)}</td>`).join('')}</tr>`).join('') +
      '</tbody></table></div></div>';
    const measure = async (head: string[], rows: string[][]) => {
      const page = await open(412, 915, `<div class="md" style="margin:0 ${TEXT}px">${table(head, rows)}</div>`);
      // (a scroll timeline has its first time a frame after the layout)
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
      const m = await page.evaluate(() => {
        const s = document.querySelector('.md-table-in')!;
        // every word (a run without a space) stands on one line
        let broken = 0;
        const lines: number[][] = [];
        const heights: number[] = [];
        for (const tr of document.querySelectorAll('tr')) {
          heights.push(tr.getBoundingClientRect().height);
          const row: number[] = [];
          for (const cell of tr.children) {
            const tops = new Set<number>();
            const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
            for (let n = walk.nextNode(); n; n = walk.nextNode()) {
              const text = n.textContent ?? '';
              for (const w of text.matchAll(/\S+/g)) {
                const rg = document.createRange();
                rg.setStart(n, w.index);
                rg.setEnd(n, w.index + w[0].length);
                const rs = [...rg.getClientRects()];
                if (new Set(rs.map((r) => Math.round(r.top))).size > 1) broken++;
                // (a code chip's words stand a pixel or two off the line's own: a line is 10 px or more)
                if (rs[0]) tops.add(Math.round(rs[0].top / 10));
              }
            }
            row.push(tops.size);
          }
          lines.push(row);
        }
        const card = document.querySelector('.md-table')!;
        return { sw: s.scrollWidth, cw: s.clientWidth, broken, lines, heights, after: getComputedStyle(card, '::after').opacity, before: getComputedStyle(card, '::before').opacity };
      });
      await page.close();
      return m;
    };
    const head = ['Code', 'Status', 'Meaning', 'Client should'];
    const first = await measure(head, demo.slice(0, 1));
    const all = await measure(head, demo);
    expect(all.broken).toBe(0);
    expect(first.broken).toBe(0);
    // wider than its card: it scrolls sideways, the edge that has more under its fade, the start's edge clear
    expect(all.sw).toBeGreaterThan(all.cw + 40);
    expect(all.after).toBe('1');
    expect(all.before).toBe('0');
    // the head and the first row stand as they stood before the other rows came: the same height
    expect(all.heights.slice(0, 2)).toEqual(first.heights);
    // only the one prose cell is two lines, every other row is one line tall
    expect(all.heights[3]).toBeGreaterThan(all.heights[1] + 10);
    for (const i of [2, 4, 5]) expect(all.heights[i]).toBeCloseTo(all.heights[1], 0);
    // a narrow table of figures: it fits, nothing broken, no fade over it
    const few = await measure(['Measure', 'Requests', 'Time'], figures);
    expect(few.broken).toBe(0);
    expect(few.sw).toBeLessThanOrEqual(few.cw + 1);
    expect(few.after).toBe('0');
    const one = await measure(['Measure', 'Requests', 'Time'], figures.slice(0, 1));
    expect(few.heights.slice(0, 2)).toEqual(one.heights);
    for (const i of [2, 3]) expect(few.heights[i]).toBeCloseTo(few.heights[1], 0);
  });

  it('a tablet\'s card: refusals from its text edge, the ivory key ending on it; one row or two', async () => {
    // one row: Deny at the left text edge, the grant beside the ivory key
    let page = await open(820, 1180, chatUnder + permission('Allow edit', ['Allow all edits this session'], ['Deny'], 820));
    let w = await words(page);
    let well = await rect(page, '#well');
    expect(w['Deny'].l).toBeCloseTo(well.l, 0);
    expect(w['Allow edit'].boxR).toBeCloseTo(well.r, 0);
    expect(Math.abs(w['Deny'].t - w['Allow all edits this session'].t)).toBeLessThan(1);
    expect(w['Allow all edits this session'].r).toBeLessThan(w['Allow edit'].boxL);
    expect(w['Later'].r).toBeCloseTo(well.r, 0);
    await page.close();
    // two rows: the grants from the left text edge with the ivory key at the right, the refusals from edge to edge
    page = await open(820, 1180, chatUnder + permission('Allow once', ['Allow for this session', 'Always allow "npm test"'], ['Decline', 'Decline and stop'], 820));
    w = await words(page);
    well = await rect(page, '#well');
    expect(w['Allow for this session'].l).toBeCloseTo(well.l, 0);
    expect(w['Allow once'].boxR).toBeCloseTo(well.r, 0);
    expect(w['Decline'].l).toBeCloseTo(well.l, 0);
    expect(w['Decline and stop'].r).toBeCloseTo(well.r, 0);
    expect(w['Decline'].t).toBeGreaterThan(w['Allow once'].b - 14);
    expect(Math.abs(w['Decline'].t - w['Decline and stop'].t)).toBeLessThan(1);
    await page.close();
  });

  it("Changes: a file's peek card stands on the column's edges at both sides (cook r11)", async () => {
    const row =
      `<button type="button" class="chg-row" data-peek><span class="chg-path"><span class="chg-name" id="name">session.ts</span><span class="chg-dir"><span class="chg-folder">src/server/</span></span></span>` +
      `<span class="chg-side"><span class="num">+30 −1</span></span><svg class="chg-chev" width="16" height="16"></svg>` +
      `<span class="chg-peek dl" id="peek"><span class="dl-row" data-t="+"><span class="dl-s">+</span><span class="dl-c">import { systemClock, type Clock } from '../lib/clock';</span></span></span></button>`;
    for (const width of [360, 412]) {
      const page = await open(width, 915, `<div class="screen" style="position:absolute;inset:0"><div style="position:absolute;inset:80px 0 0">${row}</div></div>`);
      const peek = await rect(page, '#peek');
      expect(peek.l, `${width}`).toBeCloseTo(TEXT, 0);
      expect(peek.r, `${width}`).toBeCloseTo(width - TEXT, 0);
      expect((await rect(page, '#name')).l).toBeCloseTo(TEXT, 0);
      await page.close();
    }
  });

  it('Accounts: "and N more" starts on the chat titles\' edge; Limits: a hairline ends as far in as it starts', async () => {
    const page = await open(
      412,
      915,
      `<ul class="ac-chats" style="margin:80px 20px"><li class="ac-chat"><button class="ac-chat-open"><span class="ac-chat-mark"><i class="ac-chat-dot"></i></span><span class="ac-chat-title" id="t">Find the slow query</span></button></li>` +
        `<li class="ac-more-row"><button type="button" class="ac-more num" data-k="more">and 10 more</button></li></ul>` +
        `<div class="lm-acct lm-outs" style="margin:0 20px"><button class="lm-out">a</button><button class="lm-out" id="out">b</button></div>`,
    );
    const w = await words(page);
    expect(w['more'].l).toBeCloseTo((await rect(page, '#t')).l, 0);
    const line = await page.evaluate(() => { const s = getComputedStyle(document.getElementById('out')!, '::before'); return { l: s.left, r: s.right }; });
    expect(line.l).toBe(line.r);
    await page.close();
  });
});

// cook r14: the field's own edges. Its light ends in ink on the two edges the canvas cannot pass (the keys, the
// screen's foot), and home's list ends clear over the band's taller ink (the numbers: tests/mobile-r14.test.ts).
describe('the field ends in ink on a hard edge (cook r14)', () => {
  const BAND = '../mobile/src/lib/band';
  const load = async () => (await import(/* @vite-ignore */ BAND)) as { footFade: (up: number, keyboard?: boolean) => number; HOME_BAND: { rise: number; solid: number; cells: number } };
  // cook r15: dimmer at the edge, never black (r14's plain ink there was a black floor under every pane), and never
  // its fullest: about a half on the keys and on the screen's foot (its cells dimmer there too), whole well over either
  it("a share of it on the keys' top edge and the screen's foot, never nothing, never whole; whole higher up", async () => {
    const band = await load();
    expect(band.footFade(0, true)).toBeGreaterThanOrEqual(0.4);
    expect(band.footFade(0, true)).toBeLessThanOrEqual(0.7);
    expect(band.footFade(0)).toBeGreaterThanOrEqual(0.4);
    expect(band.footFade(0)).toBeLessThanOrEqual(0.65);
    expect(band.footFade(200, true)).toBe(1);
    expect(band.footFade(120)).toBe(1);
    // the strip between the pane and the keys (about 11 px) is no brighter than the edge by a tenth: no bright row there
    expect(band.footFade(12, true) - band.footFade(0, true)).toBeLessThan(0.1);
  });
  it('home: the fade stands where rows meet the bar (cook r15): a row 40 px over the bar is whole', async () => {
    const band = await load();
    expect(band.HOME_BAND.rise).toBeLessThanOrEqual(40);
  });
  // cook r16: the cells rise past the whole ink (a ramp, not a fringe on the pill), sparse and dim, still 10 px under a row
  // that ends `rise` px over the bar
  it("home: no cell stands as high as a whole row's foot, and the list's room covers the ink's rise", async () => {
    const band = await load();
    expect(band.HOME_BAND.rise - band.HOME_BAND.cells).toBeGreaterThanOrEqual(10);
    const css = readFileSync(new URL('../mobile/src/styles/home.css', import.meta.url), 'utf8');
    const pad = Number(/\.home-pad \{[^}]*\+ (\d+)px\);/.exec(css)?.[1]);
    expect(pad).toBeGreaterThanOrEqual(band.HOME_BAND.rise - 14);
  });
});
