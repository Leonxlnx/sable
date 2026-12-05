/**
 * The review of the phone's round 7 (cook/compare/r07-phone-review.md), as behaviour.
 *
 * - The message shown twice: a send's stand-in goes as soon as the desktop's row for it is in the conversation,
 *   however late the chat screen mounts (lib/stand-in.ts: by the send's own submission id, which the desktop gives
 *   the row; else by its words after where the conversation stood at the press, never only the last 12 roots).
 * - #5: the conversation's last line at rest stands clear of the band's ink (the chat's real rise and room).
 * - #8: a wrapped line's hang is capped, so a deep indent keeps a readable continuation.
 * - Laid out in a real page (the installed Edge, headless; skipped where there is none) with the phone's own
 *   stylesheets and fonts, as the review measured: #1 a tablet permission's keys all stand inside the sheet (Codex's
 *   five keys, a 44-character Claude rule), #2 the deny-with-note form keeps the row, #3 Now's Answer and Stop are
 *   48 px to the finger and the step line and the clock open the chat, #4 the hidden caption keeps the lines in
 *   place, #7 the deck keeps one width, #10 the welcome's field rides the keyboard's clock, #11 "Scan code instead"
 *   is 48 px to the finger. One browser: take scratch/heavy.lock when running it by hand.
 */
import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright-core';
import type { TimelineItem } from '@shared/protocol';

vi.mock('@desk/features/review/model', async () => await import('../src/features/review/model'));
vi.mock('@desk/lib/word-diff', async () => await import('../src/lib/word-diff'));

const STAND = '../mobile/src/lib/stand-in';
const BAND = '../mobile/src/lib/band';
const ASKS = '../mobile/src/lib/asks';
const ROWS = '../mobile/src/lib/diff-rows';
type Entry = { packet: { sessionId: string; submitId: string; text: string; steer: boolean }; source: string; revision: number; returnRevision: number; state: 'sending' | 'unsure' | 'refused' };
type Items = Record<string, TimelineItem | undefined>;
const stand = (await import(/* @vite-ignore */ STAND)) as {
  noteSendBegan: (submitId: string, lastRoot: string | null) => void;
  readLastRootWith: (read: (sid: string) => string | null) => void;
  notePress: (submitId: string, sid: string) => void;
  sendBegan: (submitId: string) => string | null | undefined;
  standInOf: (entry: Entry | undefined, roots: readonly string[], items: Items) => Entry | undefined;
};
const band = (await import(/* @vite-ignore */ BAND)) as {
  CHAT_BAND: { rise: number };
  inkRows: (band: { rise: number }, cell: number) => number;
  bandInk: (y: number, cutRow: number, inkRise: number) => number;
};
type Option = { id: string; label: string; tone: 'allow' | 'always' | 'deny' };
const asks = (await import(/* @vite-ignore */ ASKS)) as {
  keysInRow: (labels: string[]) => boolean;
  permissionKeys: (req: { options: Option[]; incomplete?: boolean }) => { grants: Option[]; denials: Option[] };
};
const rows = (await import(/* @vite-ignore */ ROWS)) as { hangOf: (text: string | undefined) => number; HANG_MAX: number };

// ── the message shown twice ──

const words = 'Look at the orders query again';
const user = (id: string, text = words) => ({ id, ts: 1, type: 'user', text, state: 'sent' }) as TimelineItem;
const step = (id: string) => ({ id, ts: 1, type: 'text', text: 'Reading the query.' }) as TimelineItem;
const entryOf = (submitId: string, sessionId = 's'): Entry => ({ packet: { sessionId, submitId, text: words, steer: false }, source: sessionId, revision: 1, returnRevision: 2, state: 'sending' });

/** What the chat screen shows of this send when it mounts now: its row(s) after the press, and the stand-in if any. */
function bubbles(entry: Entry, roots: string[], items: Items, after: string | null) {
  const from = after ? roots.indexOf(after) + 1 : 0;
  const rowsOfIt = roots.slice(from).filter((r) => items[r]?.type === 'user' && (items[r] as { text: string }).text === words).length;
  return rowsOfIt + (stand.standInOf(entry, roots, items) ? 1 : 0);
}

describe('a message this phone sends shows once, however late the chat screen mounts', () => {
  it('the desktop names the row by the send: found among many roots, the same words earlier left alone', () => {
    // the chat at the press: an earlier message with the same words, and the agent's answer
    const items: Items = { u0: user('u0'), a0: step('a0') };
    const roots = ['u0', 'a0'];
    const send = entryOf('sub-1');
    stand.noteSendBegan('sub-1', roots.at(-1)!);
    // before its row: the stand-in, and only it, stands for the send
    expect(bubbles(send, roots, items, 'a0')).toBe(1);
    expect(stand.standInOf(send, roots, items)).toBe(send);
    // the desktop's row (its id the submission id) and twenty steps after it, all before the chat screen mounts
    items['sub-1'] = user('sub-1');
    roots.push('sub-1');
    for (let i = 0; i < 20; i++) {
      items[`s${i}`] = step(`s${i}`);
      roots.push(`s${i}`);
    }
    // the screen mounts now (its first look at the send): one bubble, the row
    expect(stand.standInOf(send, roots, items)).toBeUndefined();
    expect(bubbles(send, roots, items, 'a0')).toBe(1);
  });

  it('an older desktop (a row of its own id): by its words after where the chat stood at the press, past 12 roots', () => {
    const items: Items = { u0: user('u0'), a0: step('a0') };
    const roots = ['u0', 'a0'];
    const send = entryOf('sub-2');
    stand.noteSendBegan('sub-2', 'a0');
    items.row = user('row', `  ${words} `);
    roots.push('row');
    for (let i = 0; i < 15; i++) {
      items[`t${i}`] = step(`t${i}`);
      roots.push(`t${i}`);
    }
    expect(stand.standInOf(send, roots, items)).toBeUndefined();
    // the same words only before the press are not its row
    expect(stand.standInOf(send, ['u0', 'a0'], items)).toBe(send);
  });

  it('a first send from home (the chat was empty at the press): its row anywhere in the chat', () => {
    const send = entryOf('sub-3', 'fresh');
    stand.noteSendBegan('sub-3', null);
    const items: Items = { x: user('x') };
    expect(stand.standInOf(send, [], items)).toBe(send);
    expect(stand.standInOf(send, ['x'], items)).toBeUndefined();
  });

  it('the press reads where its own chat stood through the reader the store hands over', () => {
    stand.notePress('sub-5', 'chat-a');
    // nothing handed over yet: nothing recorded (the row is still found by its id or its words from the start)
    expect(stand.sendBegan('sub-5')).toBeUndefined();
    const last: Record<string, string> = { 'chat-a': 'a9', 'chat-b': 'b2' };
    stand.readLastRootWith((sid) => last[sid] ?? null);
    stand.notePress('sub-6', 'chat-b');
    stand.notePress('sub-7', 'chat-new');
    expect(stand.sendBegan('sub-6')).toBe('b2');
    expect(stand.sendBegan('sub-7')).toBeNull();
  });

  it('where it began is the press, never a later look', () => {
    stand.noteSendBegan('sub-4', 'a0');
    // a second note (a later screen) does not move it on past the row
    stand.noteSendBegan('sub-4', 'row');
    const items: Items = { a0: step('a0'), row: user('row') };
    expect(stand.standInOf(entryOf('sub-4'), ['a0', 'row'], items)).toBeUndefined();
  });
});

// ── #5: the last line clear of the ink ──

describe('the conversation\'s last line at rest', () => {
  const css = readFileSync(new URL('../mobile/src/styles/chat.css', import.meta.url), 'utf8');
  const bottomPad = (sel: string) => {
    const rule = new RegExp(`\\n${sel.replace('.', '\\.')} \\{([^}]*)\\}`).exec(css)![1];
    const pad = /\n\s*padding: ([^;]+);/.exec(rule)![1].trim();
    // both rules say `padding: top sides bottom`: the bottom is the last value
    return parseFloat(pad.split(/\s+/).at(-1)!);
  };

  it('stands wholly above the band\'s ink: the room under the last turn reaches past the rise', () => {
    const CELL = 2;
    const { rise } = band.CHAT_BAND;
    const ink = band.inkRows(band.CHAT_BAND, CELL);
    const under = bottomPad('.thread-content') + bottomPad('.turn');
    // the ink's rows run down from `rise` over the bar; the last line's box runs up from `under` over it (22 px)
    const cut = 1000;
    const bar = cut + rise / CELL;
    for (let up = under; up <= under + 22; up++) expect(band.bandInk(bar - Math.ceil(up / CELL), cut, ink), `${up} px over the bar`).toBe(0);
  });
});

// ── #8: the hang's cap ──

describe('a wrapped line in a diff', () => {
  it('hangs 2 ch in from its indent, never past the cap', () => {
    expect(rows.hangOf('foo();')).toBe(2);
    expect(rows.hangOf('    return DEFAULT_TTL_MS;')).toBe(6);
    expect(rows.hangOf('\t\tx')).toBe(6);
    expect(rows.hangOf(undefined)).toBe(2);
    for (let n = 0; n <= 80; n++) {
      const h = rows.hangOf(' '.repeat(n) + 'className="x"');
      expect(h).toBe(Math.min(n + 2, rows.HANG_MAX));
    }
    // a 412 px phone's code column holds about 46 ch: the continuation always keeps more than 30
    expect(46 - rows.HANG_MAX).toBeGreaterThan(30);
  });
});

// ── laid out in a real page ──

const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => existsSync(p));
const href = (rel: string) => new URL(rel, import.meta.url).href;
const HEAD =
  ['inter', 'geist-mono'].map((f) => `<link rel="stylesheet" href="${href(`../mobile/node_modules/@fontsource-variable/${f}/index.css`)}">`).join('') +
  ['base.css', 'home.css', 'chat.css', 'sheets.css', 'screens.css', 'changes.css'].map((f) => `<link rel="stylesheet" href="${href(`../mobile/src/styles/${f}`)}">`).join('');

/** A permission's keys as Prompts.tsx lays them out: the first grant ivory, the rest in a row or stacked (`keysInRow`). */
function keysHtml(options: Option[]) {
  const { grants, denials } = asks.permissionKeys({ options });
  const rest = [...grants.slice(1), ...denials];
  const row = asks.keysInRow(rest.map((o) => o.label));
  const key = (o: Option, cls: string) => `<button type="button" class="btn ask-btn ${cls}">${o.label}</button>`;
  return (
    `<div class="ask-actions">${grants[0] ? key(grants[0], 'btn-block btn-primary') : ''}` +
    (rest.length ? `<div class="ask-split"${row ? '' : ' data-stack'}>${rest.map((o) => key(o, denials.includes(o) ? 'ask-deny ask-more' : 'ask-more')).join('')}</div>` : '') +
    '</div>'
  );
}
const sheet = (inner: string) => `<div class="sheet" id="sheet"><div class="sheet-grip"><span></span></div><div class="sheet-body">${inner}</div></div>`;
const permission = (options: Option[]) =>
  `<div class="ask"><div class="ask-head"><div class="ask-titles"><h2 class="ask-title">Run a command</h2></div><button class="q-later ask-head-later">Later</button></div><div class="ask-actions-wrap">${keysHtml(options)}</div></div>`;
const question = `<div class="ask ask-q"><div class="ask-head"><div class="ask-titles"><h2 class="ask-title">Which logger?</h2></div><button class="q-later">Later</button></div><div class="ask-actions q-actions"><div class="q-go"><button class="btn btn-primary btn-block ask-btn">Answer</button></div></div></div>`;

const o = (id: string, label: string, tone: Option['tone']): Option => ({ id, label, tone });
const CODEX = (cmd: string) => [o('a', 'Allow once', 'allow'), o('s', 'Allow for this session', 'always'), o('r', `Always allow “${cmd}”`, 'always'), o('d', 'Decline', 'deny'), o('x', 'Decline and stop', 'deny')];
const RULE = 'Bash(pnpm exec vitest run --reporter=dots:*)';
const CLAUDE_RULE = [o('a', 'Allow once', 'allow'), o('r', `Always allow ${RULE}`, 'always'), o('d', 'Deny', 'deny')];
const CLAUDE_SHORT = [o('a', 'Allow once', 'allow'), o('r', 'Allow all edits', 'always'), o('d', 'Deny', 'deny')];

describe.skipIf(!EDGE)('laid out with the phone\'s own stylesheets', () => {
  let browser: Browser;
  let dir: string;
  const files: string[] = [];
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: EDGE, headless: true });
    dir = mkdtempSync(join(tmpdir(), 'ck-r07-'));
  });
  afterAll(async () => {
    await browser?.close();
    for (const f of files) unlinkSync(f);
    if (dir) rmdirSync(dir);
  });

  async function open(width: number, height: number, body: string, root = ''): Promise<Page> {
    const file = join(dir, `p${files.length}.html`);
    files.push(file);
    writeFileSync(file, `<!doctype html><html${root}><head><meta charset="utf-8">${HEAD}</head><body><div id="app" style="position:fixed;inset:0;display:flex;flex-direction:column;justify-content:flex-end">${body}</div></body></html>`);
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(pathToFileURL(file).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    return page;
  }
  /** Every key's box against the sheet's: [label, left, right] of those that stand outside it. */
  const outside = (page: Page) =>
    page.evaluate(() => {
      const s = document.getElementById('sheet')!.getBoundingClientRect();
      return [...document.querySelectorAll('#sheet button')].map((b) => [b.textContent!, b.getBoundingClientRect()] as const).filter(([, r]) => r.left < s.left - 0.5 || r.right > s.right + 0.5 || r.left < 0).map(([t, r]) => [t, Math.round(r.left), Math.round(r.right)]);
    });

  it('#1 a tablet permission: every key inside the sheet, Codex\'s five keys and a 44-character Claude rule', async () => {
    expect(RULE.length).toBe(44);
    for (const [w, h] of [[820, 1180], [1280, 800], [412, 915]]) {
      for (const opts of [CODEX('npm test'), CODEX('cargo test --workspace --all-features'), CLAUDE_RULE, CLAUDE_SHORT]) {
        const page = await open(w, h, sheet(permission(opts)));
        expect(await outside(page), `${w}: ${opts.map((x) => x.label).join(' / ')}`).toEqual([]);
        await page.close();
      }
    }
    // where the words fit, the tablet keeps its one row at the right: every key on one line
    const page = await open(820, 1180, sheet(permission(CLAUDE_SHORT)));
    const tops = await page.evaluate(() => [...document.querySelectorAll('#sheet .ask-actions button')].map((b) => Math.round(b.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
    await page.close();
  }, 60_000);

  it('#2 the deny-with-note form keeps the whole row on a tablet', async () => {
    const form = `<div class="ask"><div class="ask-actions-wrap"><div class="ask-actions" id="acts"><form class="ask-note" id="form"><textarea class="ask-note-input" rows="1" placeholder="Tell the agent what to do instead"></textarea><div class="ask-split"><button class="btn ask-btn btn-ghost ask-later" type="button">Back</button><button class="btn ask-btn ask-deny">Deny</button></div></form></div></div></div>`;
    for (const [w, h] of [[820, 1180], [412, 915]]) {
      const page = await open(w, h, sheet(form));
      const [acts, f] = await page.evaluate(() => ['acts', 'form'].map((id) => document.getElementById(id)!.getBoundingClientRect().width));
      expect(f, `${w}`).toBeGreaterThanOrEqual(acts - 0.5);
      await page.close();
    }
  });

  it('#7 the deck keeps one width and one foot, whatever card it holds', async () => {
    const deck = (card: string) => sheet(`<div class="deck"><div class="deck-head"><span class="deck-chat">A chat</span></div>${card ? `<div class="deck-card">${card}</div>` : ''}</div>`);
    const boxes: number[][] = [];
    for (const card of [permission(CODEX('npm test')), question, '']) {
      const page = await open(820, 1180, deck(card));
      boxes.push(await page.evaluate(() => { const r = document.getElementById('sheet')!.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.bottom)]; }));
      await page.close();
    }
    expect(boxes[1]).toEqual(boxes[0]);
    expect(boxes[2]).toEqual(boxes[0]);
  });

  it('#3 Now: Answer and Stop are 48 px to the finger; the step line and the clock open the chat', async () => {
    const card = (id: string, waiting: boolean) =>
      `<li class="now-card"${waiting ? ' data-waiting' : ''}><button class="now-open" id="${id}-open"><span class="now-head"><span class="now-title">Refactor the session module</span></span>` +
      `<span class="now-line"><span class="now-mark"></span><span class="now-words">${waiting ? 'Waiting for you' : 'Running the tests'}</span></span>` +
      (waiting ? '' : `<span class="now-last" id="${id}-last">Run the build for the whole workspace and every package</span>`) +
      `</button><span class="now-side"><span class="now-side-top">${waiting ? `<button class="now-answer" id="${id}-answer">Answer</button>` : `<span class="now-time num" id="${id}-time" aria-hidden="true">12:34</span>`}</span>` +
      `<button class="now-stop" id="${id}-stop"><span class="stop-square sm"></span><span>Stop</span></button></span></li>`;
    const page = await open(412, 915, `<div class="screen now" style="position:absolute;inset:0"><div class="now-scroll"><ul class="now-list">${card('a', true)}${card('b', true)}${card('c', false)}</ul></div></div>`);
    const r = await page.evaluate(() => {
      const hit = (x: number, y: number) => {
        const e = document.elementFromPoint(x, y);
        return (e?.closest('button') as HTMLElement | null)?.id ?? '';
      };
      /** How tall a column of points at `x` reaches `id`, and that run's ends. */
      const reach = (id: string) => {
        const b = document.getElementById(id)!.getBoundingClientRect();
        const x = b.left + b.width / 2;
        let top = -1;
        let n = 0;
        for (let y = 0; y < 915; y++)
          if (hit(x, y) === id) {
            if (top < 0) top = y;
            n++;
          }
        return n;
      };
      const last = document.getElementById('c-last')!;
      const range = document.createRange();
      range.selectNodeContents(last);
      const words = range.getBoundingClientRect();
      // (the words are cut with an ellipsis: what shows ends at the line's own content edge)
      const box = last.getBoundingClientRect();
      const shown = Math.min(words.right, box.right - parseFloat(getComputedStyle(last).paddingRight));
      const time = document.getElementById('c-time')!.getBoundingClientRect();
      const lastHits = new Set<string>();
      for (let y = Math.ceil(words.top) + 1; y < words.bottom - 1; y++) for (let x = Math.ceil(words.left) + 1; x < shown - 1; x += 3) lastHits.add(hit(x, y));
      return {
        answer: [reach('a-answer'), reach('b-answer')],
        stop: [reach('a-stop'), reach('b-stop'), reach('c-stop')],
        lastHits: [...lastHits],
        clock: hit(time.left + time.width / 2, time.top + time.height / 2),
      };
    });
    for (const n of [...r.answer, ...r.stop]) expect(n).toBeGreaterThanOrEqual(48);
    expect(r.lastHits).toEqual(['c-open']);
    expect(r.clock).toBe('c-open');
    await page.close();
  });

  it('#4 a diff\'s caption, hidden, keeps the lines where they stood', async () => {
    const lines = Array.from({ length: 20 }, (_, i) => `<div class="dl-row" id="r${i}"><span class="dl-n">${i + 1}</span><span class="dl-s"></span><span class="dl-c">const x${i} = ${i};</span></div>`).join('');
    const page = await open(412, 915, `<div class="screen diff" style="position:absolute;inset:0"><div class="diff-scroll"><p class="dl-caption" id="cap"><span>Tap a line to comment</span></p><div class="dl">${lines}</div></div></div>`);
    const at = () => page.evaluate(() => document.getElementById('r10')!.getBoundingClientRect().top);
    const before = await at();
    await page.evaluate(() => document.getElementById('cap')!.setAttribute('data-off', ''));
    expect(await at()).toBe(before);
    await page.close();
  });

  it('#10 the welcome\'s field rides the keyboard on its clock, both ways (a phone on its side)', async () => {
    const page = await open(915, 412, '<div class="screen pair" style="position:absolute;inset:0"><canvas class="field" id="f"></canvas></div>');
    const ride = () =>
      page.evaluate(() => {
        const f = document.getElementById('f')!;
        getComputedStyle(f).translate;
        return f.getAnimations().map((a) => (a as CSSTransition).transitionProperty);
      });
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--kb', '220px');
      document.documentElement.setAttribute('data-kb', '');
    });
    expect(await ride()).toContain('translate');
    await page.waitForTimeout(400);
    await page.evaluate(() => document.documentElement.removeAttribute('data-kb'));
    expect(await ride()).toContain('translate');
    await page.close();
  });

  it('#11 "Scan code instead" is 48 px to the finger', async () => {
    const page = await open(412, 915, '<div class="screen pair" style="position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center"><button type="button" class="link-btn pair-scan-link" id="scan">Scan code instead</button></div>');
    const n = await page.evaluate(() => {
      const b = document.getElementById('scan')!.getBoundingClientRect();
      let n = 0;
      for (let y = 0; y < 915; y++) if (document.elementFromPoint(b.left + b.width / 2, y)?.closest('#scan')) n++;
      return n;
    });
    expect(n).toBeGreaterThanOrEqual(48);
    await page.close();
  });
});
