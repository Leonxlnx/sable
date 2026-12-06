/**
 * The review of the phone's round 8 (cook/compare/r08-phone-review.md), as behaviour.
 *
 * - #11 and the ridge's gap: from 190 to 345 px free (where the gap, not the third of the screen, decides) no lit cell
 *   of the ridge stands within `RIDGE_FREE_GAP` of the content's end, on every ridge screen and size; the free ink is
 *   read in steps, so a card that gains a line is no new ridge.
 * - Laid out in a real page (the installed Edge, headless; skipped where there is none) with the phone's own
 *   stylesheets and fonts: #1 a diff's last line scrolls clear of the foot's ink fade at every inset, #4 the stacked
 *   sheet keys and the "Something else" key are 48 px to the finger, #5 a tablet sheet riding the keyboard stands 8 px
 *   clear of it whatever the navigation bar reports, #6 a key wider than the tablet's row stays inside the card, the
 *   tablet's row measured (a row `keysInWideRow` admits is one line inside the card), #10 no sheet shade round the
 *   split layout's dialog on a short window.
 * - The field itself (ui/Field.tsx bundled with esbuild, over a short chat with Chat.tsx's keyboard handling and the
 *   real CSS): #2 through a keyboard close, frame by frame, no free cell over the conversation's words; #3 no cell
 *   behind the queue tray's bare words, at rest or while a turn runs. One browser: take scratch/heavy.lock when
 *   running it by hand.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright-core';

vi.mock('@desk/features/review/model', async () => await import('../src/features/review/model'));
vi.mock('@desk/lib/word-diff', async () => await import('../src/lib/word-diff'));

const RIDGE = '../mobile/src/lib/ridge';
const ASKS = '../mobile/src/lib/asks';
type Img = { cols: number; rows: number; ox: number; oy: number; density: Float32Array; bright: Float32Array; tint: Float32Array };
const ridge = (await import(/* @vite-ignore */ RIDGE)) as {
  RIDGE_FREE_GAP: number;
  RIDGE_FREE_STEP: number;
  seedOf: (name: string) => number;
  ridgeFree: (px: number) => number;
  ridgeRaise: (free: number, screenH: number) => number;
  ridgeCanvas: (screenH: number) => number;
  ridgeImage: (width: number, height: number, cell: number, seed: number, screenH?: number, free?: number) => Img;
  ridgeThreshold: (x: number, y: number) => number;
  ridgeStep: (density: number, bright: number, thr: number) => 0 | 1 | 2;
};
const asks = (await import(/* @vite-ignore */ ASKS)) as { keysInRow: (labels: string[]) => boolean; keysInWideRow: (first: string | undefined, rest: string[], denials?: number) => boolean };

const CELL = 2;
const SCREENS = ['settings', 'limits', 'accounts', 'now', 'changes'];

/** The highest lit cell of a ridge (CSS px over the foot), by the Field's own step rule and threshold. */
function highest(img: Img): number {
  for (let y = 0; y < img.rows; y++)
    for (let x = 0; x < img.cols; x++) {
      const i = y * img.cols + x;
      if (ridge.ridgeStep(img.density[i], img.bright[i], ridge.ridgeThreshold(x + img.ox, y + img.oy))) return (img.rows - y) * CELL;
    }
  return 0;
}

describe('the ridge keeps its gap under the content', () => {
  it('from 190 to 345 px free no lit cell stands within the gap, on every ridge screen and size (review r08 #11)', () => {
    let worst = Infinity;
    for (const [w, h] of [[412, 915], [360, 800], [820, 1180], [1280, 800], [915, 412]]) {
      for (const name of SCREENS) {
        for (let free = 190; free <= 345; free += 5) {
          const img = ridge.ridgeImage(w, ridge.ridgeCanvas(h), CELL, ridge.seedOf(name), h, free);
          const gap = free - highest(img);
          worst = Math.min(worst, gap);
          expect(gap, `${w}x${h} ${name} ${free} px free`).toBeGreaterThanOrEqual(ridge.RIDGE_FREE_GAP);
        }
      }
    }
    // (and it still rises into the room: the gap is not much more than asked for somewhere in the range)
    expect(worst).toBeLessThan(ridge.RIDGE_FREE_GAP + 40);
  }, 60_000);

  it('nothing known is the plain ridge; a content that ends low lowers it, never under half', () => {
    expect(ridge.ridgeRaise(0, 915)).toBe(1);
    expect(ridge.ridgeRaise(120, 915)).toBeLessThan(1);
    expect(ridge.ridgeRaise(120, 915)).toBeGreaterThanOrEqual(0.5);
    expect(ridge.ridgeRaise(900, 915)).toBeGreaterThan(1);
  });

  it('the free ink is read in steps, down: a card that gains or loses a line is rarely a new ridge, and never a nearer one', () => {
    expect(ridge.RIDGE_FREE_STEP).toBeGreaterThanOrEqual(24);
    let shapes = 0;
    for (let px = 200; px < 440; px += 8) if (ridge.ridgeFree(px) !== ridge.ridgeFree(px + 8)) shapes++;
    // one new shape every RIDGE_FREE_STEP px at the most, never one per 8 px change
    expect(shapes).toBeLessThanOrEqual(Math.ceil(240 / ridge.RIDGE_FREE_STEP));
    for (let px = 0; px < 600; px += 3) expect(ridge.ridgeFree(px)).toBeLessThanOrEqual(px);
  });
});

// ── laid out in a real page ──

const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => existsSync(p));
const href = (rel: string) => new URL(rel, import.meta.url).href;
const STYLES = ['base.css', 'home.css', 'chat.css', 'sheets.css', 'screens.css', 'changes.css'];
const HEAD = (extra: string[] = []) =>
  ['inter', 'geist-mono'].map((f) => `<link rel="stylesheet" href="${href(`../mobile/node_modules/@fontsource-variable/${f}/index.css`)}">`).join('') +
  [...STYLES.map((f) => `../mobile/src/styles/${f}`), ...extra].map((f) => `<link rel="stylesheet" href="${href(f)}">`).join('');

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
/** A permission as Prompts.tsx lays it out: the ivory key, then the rest in a row or stacked, with the tablet's marks. */
function permission(first: string | undefined, more: string[], denials: string[], field = false) {
  const rest = [...more, ...denials];
  const wide = asks.keysInWideRow(first, rest, denials.length);
  const k = (l: string, cls: string) => `<button type="button" class="btn ask-btn ${cls}" data-k="${esc(l)}">${esc(l)}</button>`;
  return (
    `<div class="sheet-layer"><div class="sheet-scrim"></div><div class="sheet" id="sheet"><i class="sheet-shade"></i><div class="sheet-grip"><span></span></div><div class="sheet-body"><div class="ask">` +
    `<div class="ask-head"><div class="ask-titles"><h2 class="ask-title">Run a command</h2></div><button class="q-later ask-head-later">Later</button></div>` +
    `<div class="ask-actions-wrap"><div class="ask-actions" id="acts">` +
    (field ? `<form class="ask-note"><textarea id="ta" class="ask-note-input" rows="1" placeholder="Tell the agent what to do instead"></textarea><div class="ask-split"><button class="btn ask-btn btn-ghost ask-later" type="button">Back</button><button class="btn ask-btn ask-deny">Deny</button></div></form>` : '') +
    (!field && first ? k(first, 'btn-block btn-primary') : '') +
    (!field && rest.length
      ? // cook r10: the grants' words and the refusals' words, each in its own group (Prompts.tsx)
        `<div class="ask-split"${wide ? ' data-wide' : ''}>${more.length ? `<div class="ask-grants">${more.map((l) => k(l, 'ask-more ask-word')).join('')}</div>` : ''}${denials.length ? '<i class="ask-break"></i>' : ''}${denials.length ? `<div class="ask-denials">${denials.map((l, i) => k(l, `ask-deny ask-more ask-word${i === 0 ? ' ask-deny-first' : ''}`)).join('')}</div>` : ''}</div>`
      : '') +
    `</div></div></div></div></div></div>`
  );
}
/** A question with its "Something else" row written in, as QuestionBody lays it out. */
const question = () =>
  `<div class="sheet-layer"><div class="sheet-scrim"></div><div class="sheet" id="sheet"><div class="sheet-grip"><span></span></div><div class="sheet-body"><div class="ask ask-q">` +
  `<div class="q-head"><button type="button" class="q-later">Later</button></div>` +
  `<div class="q-pane"><div class="question"><h2 class="ask-title q-title">Which logger?</h2><div class="choices q-choices" role="radiogroup">` +
  ['pino', 'winston'].map((o) => `<button type="button" class="choice choice-mark" role="radio"><span class="pick" data-kind="radio"></span><span class="choice-label opt"><span>${o}</span></span></button>`).join('') +
  `<label class="choice choice-mark q-other" data-selected><span class="q-other-glyph"></span><input id="other" class="q-other-input" placeholder="Something else" value="a file logger"><button type="button" class="q-other-go" data-k="go" aria-label="Answer with this"></button></label>` +
  `</div></div></div><div class="ask-actions q-actions" id="acts"><div class="q-go"><button type="button" class="btn btn-primary btn-block ask-btn" data-k="Answer">Answer</button></div></div></div></div></div></div>`;
const chatUnder = `<div class="screen chat" style="position:fixed;inset:0"><div class="chat-foot"><div class="composer" style="height:96px"></div></div></div>`;

const CODEX = (cmd: string): [string, string[], string[]] => ['Allow once', ['Allow for this session', `Always allow “${cmd}”`], ['Decline', 'Decline and stop']];

describe.skipIf(!EDGE)('laid out with the phone\'s own stylesheets (review r08)', () => {
  let browser: Browser;
  let dir: string;
  let n = 0;
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: EDGE, headless: true });
    dir = mkdtempSync(join(tmpdir(), 'ck-r08-'));
  });
  afterAll(async () => {
    await browser?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function open(width: number, height: number, body: string, o: { root?: string; extra?: string[] } = {}): Promise<Page> {
    const file = join(dir, `p${n++}.html`);
    writeFileSync(file, `<!doctype html><html${o.root ?? ''}><head><meta charset="utf-8">${HEAD(o.extra)}</head><body>${body}</body></html>`);
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(pathToFileURL(file).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    return page;
  }
  /** How tall and how wide each marked key answers the finger (elementFromPoint through its centre lines). */
  const reaches = (page: Page) =>
    page.evaluate(() => {
      const hit = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('[data-k]')?.getAttribute('data-k') ?? null;
      const out: Record<string, { h: number; w: number }> = {};
      for (const b of document.querySelectorAll<HTMLElement>('[data-k]')) {
        const r = b.getBoundingClientRect();
        const k = b.getAttribute('data-k')!;
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        let h = 0;
        for (let y = Math.floor(r.top) - 20; y <= r.bottom + 20; y++) if (hit(cx, y) === k) h++;
        let w = 0;
        for (let x = Math.floor(r.left) - 20; x <= r.right + 20; x++) if (hit(x, cy) === k) w++;
        out[k] = { h, w };
      }
      return out;
    });

  it('#1 a diff scrolled to its end shows its last line clear of the foot\'s ink fade, at every bottom inset', async () => {
    const rows = Array.from({ length: 80 }, (_, i) => `<div class="dl-row" data-i="${i}"><span class="dl-n">${i + 1}</span><span class="dl-s"></span><span class="dl-c">const value${i} = compute(${i});</span></div>`).join('');
    for (const sab of [0, 24, 48]) {
      const page = await open(412, 915, `<div class="screen diff" style="position:absolute;inset:0"><div class="diff-scroll" id="sc"><div class="dl"><div class="dl-x"><div class="dl-lines"><div class="dl-chunk">${rows}</div></div></div></div></div></div>`, { root: ` style="--sab:${sab}px"` });
      const r = await page.evaluate(() => {
        const sc = document.getElementById('sc')!;
        sc.scrollTop = sc.scrollHeight;
        const fade = getComputedStyle(document.querySelector('.screen.diff')!, '::after');
        return { last: document.querySelector('[data-i="79"]')!.getBoundingClientRect().bottom, fadeTop: innerHeight - parseFloat(fade.height) };
      });
      // the fade begins at the screen's bottom less the inset and 66 px (cook r11: solid where the field's cells
      // begin, 36 px): the last line ends above it
      expect(r.fadeTop, `${sab}`).toBeCloseTo(915 - sab - 66, 0);
      expect(r.last, `inset ${sab}`).toBeLessThanOrEqual(r.fadeTop + 0.5);
      await page.close();
    }
  });

  it('#4 the stacked sheet keys and the "Something else" key are 48 px to the finger', async () => {
    for (const [first, more, den] of [CODEX('npm test'), ['Allow once', ['Always allow Bash(npm run test:*)'], ['Deny']] as [string, string[], string[]], ['Approve, ask before edits', ['Approve and accept edits'], ['Keep planning']] as [string, string[], string[]]]) {
      const page = await open(412, 915, chatUnder + permission(first, more, den));
      const r = await reaches(page);
      for (const l of [...more, ...den]) expect(r[l].h, l).toBeGreaterThanOrEqual(48);
      await page.close();
    }
    const page = await open(412, 915, chatUnder + question());
    // (it comes in by scale: measured once it stands)
    await page.waitForTimeout(300);
    const size = await page.evaluate(() => document.querySelector('.q-other-go')!.getBoundingClientRect().height);
    // the prompt bar's ivory key, and its well stays 48 px tall
    expect(size).toBe(40);
    expect(await page.evaluate(() => document.querySelector('.q-other')!.getBoundingClientRect().height)).toBe(48);
    const r = await reaches(page);
    expect(r.go.h).toBeGreaterThanOrEqual(48);
    expect(r.go.w).toBeGreaterThanOrEqual(48);
    await page.close();
  });

  it('#5 a tablet sheet riding the keyboard stands 8 px clear of it, whatever the navigation bar reports', async () => {
    for (const [label, sab, nav] of [['gesture, no bar told', 24, null], ['bar 24, strip 32', 32, 24], ['bar 0, strip 32', 32, 0], ['three buttons', 48, 48]] as const) {
      for (const [kind, body, field] of [['note', permission('Allow once', [], ['Deny'], true), 'ta'], ['question', question(), 'other']] as const) {
        const root = ` style="--sab:${sab}px;--kb:400px;--kb-ms:0ms${nav === null ? '' : `;--sab-nav:${nav}px`}" data-kb${nav === null ? '' : ' data-nav'}`;
        const page = await open(820, 1180, chatUnder + body, { root });
        await page.evaluate((id) => document.getElementById(id)!.focus(), field);
        await page.waitForTimeout(450);
        const foot = await page.evaluate(() => document.getElementById('sheet')!.getBoundingClientRect().bottom);
        const keyboardTop = 1180 - 400 - sab;
        expect(keyboardTop - foot, `${label}, ${kind}`).toBeGreaterThanOrEqual(8 - 0.5);
        await page.close();
      }
    }
  }, 60_000);

  it('#6 a key wider than the tablet\'s row stays inside the card, cut at its own end', async () => {
    const [first, more, den] = CODEX('python -m pytest tests/integration/test_payment_flow.py -k refund --maxfail=1');
    for (const [w, h] of [[820, 1180], [1280, 800]]) {
      const page = await open(w, h, chatUnder + permission(first, more, den));
      const out = await page.evaluate(() => {
        const s = document.getElementById('sheet')!.getBoundingClientRect();
        return [...document.querySelectorAll<HTMLElement>('#acts button')].filter((b) => {
          const r = b.getBoundingClientRect();
          return r.left < s.left - 0.5 || r.right > s.right + 0.5;
        }).map((b) => b.textContent);
      });
      expect(out, `${w}`).toEqual([]);
      await page.close();
    }
  });

  it('the tablet\'s row, measured: whatever `keysInWideRow` admits stands on one line inside the card', async () => {
    const cases: [string, string[], string[]][] = [
      ['Allow edit', ['Allow all edits this session'], ['Deny']],
      ['Allow once', ['Allow for this session'], ['Decline']],
      ['Allow once', ['Always allow Bash(git status:*) in this project'], ['Deny']],
      ['Allow once', ['Always allow Bash(npm run test:*)'], ['Deny']],
      ['Approve, ask before edits', ['Approve and accept edits'], ['Keep planning']],
      ['Allow once', ['Always allow WebFetch(domain:developer.mozilla.org)'], ['Deny']],
    ];
    let admitted = 0;
    for (const [w, h] of [[820, 1180], [1280, 800]]) {
      for (const [first, more, den] of cases) {
        if (!asks.keysInWideRow(first, [...more, ...den], den.length)) continue;
        admitted++;
        const page = await open(w, h, chatUnder + permission(first, more, den));
        const r = await page.evaluate(() => {
          const s = document.getElementById('sheet')!.getBoundingClientRect();
          const keys = [...document.querySelectorAll<HTMLElement>('#acts button')].map((b) => b.getBoundingClientRect());
          return { tops: new Set(keys.map((k) => Math.round(k.top))).size, inside: keys.every((k) => k.left >= s.left - 0.5 && k.right <= s.right + 0.5), cut: [...document.querySelectorAll<HTMLElement>('#acts button')].some((b) => b.scrollWidth > b.clientWidth + 1) };
        });
        expect(r, `${w}: ${first} / ${more.join()}`).toEqual({ tops: 1, inside: true, cut: false });
        await page.close();
      }
    }
    expect(admitted).toBeGreaterThanOrEqual(6);
  });

  it('#10 the split layout\'s dialog on a short window has no phone sheet\'s shade, light or ground round it', async () => {
    const body = `<div class="sheet-layer"><div class="sheet" id="sheet"><i class="sheet-shade" id="shade"></i><i class="sheet-light" id="light"></i><i class="sheet-ground" id="ground"></i><div class="sheet-body"><p>Which logger?</p></div></div></div>`;
    const page = await open(900, 520, body, { root: ' data-split', extra: ['../mobile/src/web/split.css'] });
    const shown = await page.evaluate(() => ['shade', 'light', 'ground'].filter((id) => getComputedStyle(document.getElementById(id)!).display !== 'none'));
    expect(shown).toEqual([]);
    await page.close();
  });
});

// ── the field itself, over a short chat ──

const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/\\/g, '/');
/** A short chat: the real Field over a conversation, the foot with an optional queue tray, Chat.tsx's keyboard handling. */
const ENTRY = [
  "import { useEffect, useRef } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { Field } from '@m/ui/Field';",
  "import { CHAT_BAND } from '@m/lib/band';",
  "import { onKeyboard } from '@m/lib/keyboard';",
  "import { footRoom } from '@m/lib/foot-room';",
  'const q = new URLSearchParams(location.search);',
  "const LINES = Number(q.get('lines') ?? '6');",
  "const QUEUE = q.has('queue');",
  "const LIVE = q.has('live');",
  "window.__sableInsets?.([0, 0, Number(q.get('sab') ?? '24'), 0], 0, 0);",
  "const footRef = footRoom('--foot-h');",
  'function App() {',
  '  const sc = useRef<HTMLDivElement>(null);',
  '  const content = useRef<HTMLDivElement>(null);',
  '  useEffect(() => onKeyboard((lift, _prev, ms) => {',
  '    const s = sc.current; const c = content.current;',
  '    if (!s || !c) return;',
  "    c.style.paddingBottom = lift ? (lift + 28) + 'px' : '';",
  '    const before = s.scrollTop; s.scrollTop = s.scrollHeight; const d = s.scrollTop - before;',
  "    if (d && ms > 0) c.animate([{ transform: 'translate3d(0, ' + d + 'px, 0)' }, { transform: 'none' }], { duration: ms, easing: 'cubic-bezier(0.2, 0, 0, 1)' });",
  '  }), []);',
  '  return (',
  '    <div className="screen chat" data-live={LIVE || undefined}>',
  '      <Field palette="ember" amount={0.82} focusX={0.5} spread={0.8} active={false} waiting={false} under=".composer, .ro-foot" band={CHAT_BAND} free=".thread-foot" lift={LIVE} glow={0.9} steady={0.5} hidden={false} />',
  '      <div className="thread" data-head-scroller ref={sc}><div className="thread-content" ref={content}>',
  '        <section className="turn"><div className="md">{Array.from({ length: LINES }, (_, i) => <p key={i} className="line">Line {i + 1} of the answer, a sentence long enough to fill the column.</p>)}</div></section>',
  '        <div className="thread-foot" aria-hidden />',
  '      </div></div>',
  '      <div className="chat-foot" ref={footRef}>',
  '        {QUEUE && <div className="composer-dock"><div className="queue"><div className="queue-head" data-paused><span className="queue-head-words" id="qhead">Waiting after the last turn failed</span><button type="button" className="queue-resume">Resume</button></div><div className="queued glass-liquid"><span className="queued-text">Then run the tests again</span></div><p className="queue-more num" id="qmore">2 more queued on the desktop</p></div></div>}',
  '        <div className="composer glass-liquid" style={{ height: 96 }}><textarea id="ta" className="composer-input" placeholder="Message" /></div>',
  '      </div>',
  '    </div>',
  '  );',
  '}',
  "createRoot(document.getElementById('root')!).render(<App />);",
].join('\n');

/** Every opaque cell of the field over the bar against the words: the highest cell's top, and the lines it is over. */
const probe = () => {
  const cv = document.querySelector<HTMLCanvasElement>('.chat > .field')!;
  const d = cv.getContext('2d')!.getImageData(0, 0, cv.width, cv.height).data;
  const r = cv.getBoundingClientRect();
  const cell = r.height / cv.height;
  const bar = document.querySelector('.composer')!.getBoundingClientRect();
  let top: number | null = null;
  for (let y = 0; y < cv.height && top === null; y++) {
    const sy = r.top + y * cell;
    if (sy >= bar.top) break;
    for (let x = 0; x < cv.width; x++) {
      const i = (y * cv.width + x) * 4;
      if (d[i + 3] === 255 && d[i] > 40) {
        top = sy;
        break;
      }
    }
  }
  const lines = [...document.querySelectorAll('.md .line')];
  return { top, over: top === null ? 0 : lines.filter((l) => l.getBoundingClientRect().bottom > top!).length };
};

describe.skipIf(!EDGE)('the free cells over the prompt bar, in the real field (review r08 #2, #3)', () => {
  let browser: Browser;
  let dir: string;
  let page0 = '';
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ck-r08f-'));
    writeFileSync(join(dir, 'entry.tsx'), ENTRY);
    const { build } = await import('esbuild');
    await build({
      entryPoints: [join(dir, 'entry.tsx')],
      bundle: true,
      format: 'iife',
      outfile: join(dir, 'out.js'),
      jsx: 'automatic',
      alias: { '@m': `${ROOT}mobile/src`, '@shared': `${ROOT}shared`, '@desk': `${ROOT}src` },
      nodePaths: [`${ROOT}mobile/node_modules`, `${ROOT}node_modules`],
      define: { 'import.meta.env.SABLE_WEB': 'false', 'process.env.NODE_ENV': '"production"' },
      logLevel: 'error',
    });
    const file = join(dir, 'harness.html');
    writeFileSync(file, `<!doctype html><html><head><meta charset="utf-8">${HEAD()}</head><body><div id="root"></div><script src="out.js"></script></body></html>`);
    page0 = pathToFileURL(file).href;
    browser = await chromium.launch({ executablePath: EDGE, headless: true });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('#2 through a keyboard close, frame by frame, no free cell stands over the conversation\'s words', async () => {
    for (const [lines, live] of [[6, false], [6, true], [3, true], [9, false]] as const) {
      const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
      await page.goto(`${page0}?lines=${lines}${live ? '&live' : ''}`);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(400);
      const rest = await page.evaluate(probe);
      // there are free cells at rest in this short chat, so the close is a real test
      expect(rest.top, `${lines} lines${live ? ', live' : ''}`).not.toBeNull();
      expect(rest.over).toBe(0);
      await page.evaluate(() => {
        document.getElementById('ta')!.focus();
        (window as unknown as { __sableInsets: (e: number[], lift: number, ms: number) => void }).__sableInsets([0, 0, 24, 0], 300, 280);
      });
      await page.waitForTimeout(600);
      expect((await page.evaluate(probe)).over).toBe(0);
      const frames = await page.evaluate(async (src) => {
        const p = eval(`(${src})`) as () => { top: number | null; over: number };
        const out: number[] = [];
        document.getElementById('ta')!.blur();
        const t0 = performance.now();
        await new Promise<void>((done) => {
          const step = () =>
            setTimeout(() => {
              out.push(p().over);
              if (performance.now() - t0 < 520) requestAnimationFrame(step);
              else done();
            }, 0);
          requestAnimationFrame(step);
        });
        return out;
      }, probe.toString());
      expect(frames.length).toBeGreaterThan(10);
      expect(Math.max(...frames), `${lines} lines${live ? ', live' : ''}`).toBe(0);
      // and once the glide has ended the cells stand where they belong again
      const after = await page.evaluate(probe);
      expect(after.top).not.toBeNull();
      expect(after.over).toBe(0);
      await page.close();
    }
  }, 60_000);

  it('#3 no cell behind the queue tray\'s bare words, at rest or while a turn runs', async () => {
    for (const live of [false, true]) {
      const page = await browser.newPage({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2 });
      await page.goto(`${page0}?lines=3&queue${live ? '&live' : ''}`);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(600);
      const r = await page.evaluate(() => {
        const cv = document.querySelector<HTMLCanvasElement>('.chat > .field')!;
        const d = cv.getContext('2d')!.getImageData(0, 0, cv.width, cv.height).data;
        const cr = cv.getBoundingClientRect();
        const cell = cr.height / cv.height;
        const behind = (id: string) => {
          const rg = document.createRange();
          rg.selectNodeContents(document.getElementById(id)!);
          const t = rg.getBoundingClientRect();
          let n = 0;
          for (let y = Math.floor((t.top - cr.top) / cell); y < Math.ceil((t.bottom - cr.top) / cell); y++)
            for (let x = Math.floor((t.left - cr.left) / cell); x < Math.ceil((t.right - cr.left) / cell); x++) {
              const i = (y * cv.width + x) * 4;
              if (d[i + 3] === 255 && d[i] > 40) n++;
            }
          return n;
        };
        // free cells there are, over the tray: the test is not of an empty field
        let over = 0;
        const tray = document.querySelector('.composer-dock')!.getBoundingClientRect().top;
        for (let y = 0; y < Math.floor((tray - cr.top) / cell); y++)
          for (let x = 0; x < cv.width; x++) {
            const i = (y * cv.width + x) * 4;
            if (d[i + 3] === 255 && d[i] > 40) over++;
          }
        return { head: behind('qhead'), more: behind('qmore'), over };
      });
      expect(r.over, live ? 'live' : 'rest').toBeGreaterThan(0);
      expect({ head: r.head, more: r.more }, live ? 'live' : 'rest').toEqual({ head: 0, more: 0 });
      await page.close();
    }
  }, 60_000);
});
