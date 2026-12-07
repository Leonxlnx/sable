/**
 * Cook r13 on the phone (critic r20): the field passes behind the glass (no box round the pane, light to the keys, a top
 * feathered by strength), a scrim that leaves the conversation at about 26 / 255, the sheets on one edge (a refusal on
 * the ivory key's line in the plain sheet, the grants' words in the refusals' tone, typographic quotes, the agents'
 * marks only where they differ, one inset in the model panel), the keys concentric in the pane's corners, the jump key's
 * own air, file chips at the body's weight, Now saying a line once, and Limits on the desktop's `windowLine`.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { LimitPace, RateLimit } from '@shared/protocol';
import { CHAT_BAND, featherGain, FEATHER_LOW, freeCell, freeTint, freeVisible, FREE_TINT, FREE_TINT_LIVE, INK_SOLID, paneCells, rimCell, rimReach, RIM_EDGE, RIM_FULL, RIM_UNDER, TINT_IN } from '../mobile/src/lib/band';
import { curlyQuotes, pairRow } from '../mobile/src/lib/asks';
import { panelMarks } from '../mobile/src/lib/chat-rules';
import { moreThanLine } from '../mobile/src/lib/live-words';
import { clock, resetsText, windowLine } from '../mobile/src/lib/usage-words';
import { windowLine as deskLine } from '../src/features/usage/format';

const src = (rel: string) => readFileSync(new URL(`../mobile/src/${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const rule = (css: string, sel: string) => {
  const at = css.indexOf(`\n${sel} {`);
  expect(at, sel).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at) + 1);
};

describe('the field behind the glass', () => {
  it('the light\'s top is feathered by strength: whole at the bar, a quarter at its top, never brighter as it rises', () => {
    expect(featherGain(0)).toBe(1);
    expect(featherGain(1)).toBeCloseTo(FEATHER_LOW, 9);
    expect(FEATHER_LOW).toBeLessThan(0.35);
    let last = 2;
    for (let t = 0; t <= 1.0001; t += 0.05) {
      const g = featherGain(t);
      expect(g).toBeLessThanOrEqual(last + 1e-12);
      last = g;
    }
    // past the top it stays at its least (a cell the wander puts higher is no brighter)
    expect(featherGain(1.4)).toBeCloseTo(FEATHER_LOW, 9);
  });

  it('the free ink has a glow of its own: none at the band\'s ink, in over TINT_IN px, gone at the reach, fuller while a turn runs', () => {
    const rise = CHAT_BAND.rise;
    expect(freeTint(rise, 300, 0, rise)).toBe(0);
    expect(freeTint(rise - 10, 300, 0, rise)).toBe(0);
    expect(freeTint(300, 300, 0, rise)).toBe(0);
    expect(freeTint(10, 0, 0, rise)).toBe(0);
    const at = rise + TINT_IN;
    expect(freeTint(at, 300, 0, rise)).toBeGreaterThan(0);
    expect(freeTint(at, 300, 0, rise)).toBeLessThan(FREE_TINT);
    expect(freeTint(at, 300, 1, rise)).toBeGreaterThan(freeTint(at, 300, 0, rise));
    expect(freeTint(at, 300, 1, rise)).toBeLessThan(FREE_TINT_LIVE);
    // it thins all the way up: no step where it ends
    let last = Infinity;
    for (let up = at; up <= 300; up += 4) {
      const v = freeTint(up, 300, 1, rise);
      expect(v).toBeLessThanOrEqual(last + 1e-12);
      last = v;
    }
    expect(freeTint(296, 300, 1, rise)).toBeLessThan(0.001);
  });

  it('the highest free cells are the dimmest: the feather top is where they can still stand', () => {
    for (const lift of [0, 0.5, 1]) {
      const vis = freeVisible(lift);
      expect(vis).toBeGreaterThan(0.4);
      expect(vis).toBeLessThan(1);
      // with an even grain no cell stands over it, whatever its threshold
      for (const thr of [0, 0.001, 0.05, 0.5]) expect(freeCell(300 * vis + 2, 300, lift, 1, thr)).toBe(0);
      // and under it some do
      expect(freeCell(300 * vis * 0.5, 300, lift, 1, 0.001)).toBeGreaterThan(0);
    }
    expect(freeVisible(1)).toBeGreaterThan(freeVisible(0));
  });

  it('the light’s own cells over the bar thin to none at their top, with no floor', () => {
    // (cook r16: fullest RIM_UNDER px under the bar's top edge, RIM_EDGE of it on the edge: a ramp, not a hem)
    expect(rimCell(-RIM_UNDER, 36, 1, RIM_FULL - 0.01)).toBeGreaterThan(0);
    expect(rimCell(-RIM_UNDER, 36, 1, RIM_FULL + 0.01)).toBe(0);
    // (cook r17: none on the edge itself or for RIM_CALM px over it; the crest stands over the calm, tests/mobile-r17.test.ts)
    expect(rimCell(0, 36, 1, 0.001)).toBe(0);
    expect(rimCell(6, 36, 1, 0.001)).toBe(0);
    expect(RIM_EDGE).toBeLessThan(1);
    expect(rimCell(36, 36, 1, 0)).toBe(0);
    expect(rimCell(10, 0, 1, 0)).toBe(0);
    // the share of cells lit falls as they rise (thresholds spread evenly over 0..1)
    const share = (up: number) => {
      let n = 0;
      for (let i = 0; i < 1000; i++) if (rimCell(up, 36, 1, (i + 0.5) / 1000)) n++;
      return n / 1000;
    };
    expect(share(0)).toBe(0);
    expect(share(20)).toBeGreaterThan(0.05);
    expect(share(28)).toBeLessThan(share(20));
    expect(share(34)).toBeGreaterThan(0);
    expect(share(34)).toBeLessThan(0.02);
  });

  it('the rim never stands over a line: under the content’s end, none while the end is under the bar', () => {
    expect(rimReach(36, Infinity)).toBe(36);
    expect(rimReach(36, 200)).toBe(36);
    // the end within reach: the rim stops FREE_GAP under it, and under FREE_MIN px of room there is none (as the free cells)
    expect(rimReach(36, 34)).toBe(24);
    expect(rimReach(36, 28)).toBe(0);
    expect(rimReach(36, 8)).toBe(0);
    expect(rimReach(36, 0)).toBe(0);
    // the end under the bar (a reader further up, the last lines during a keyboard's glide): none
    for (const e of [-1, -20, -200, -2000]) expect(rimReach(36, e)).toBe(0);
    // Field.tsx draws again when a scroll changes the rows it reaches
    expect(src('ui/Field.tsx')).toContain('if (f === freePx && floor === freeFloor && rimRows() === rimDrawn) return;');
  });

  it('the band\'s own cells rise over the bar where the ink is nine tenths and more', () => {
    expect(CHAT_BAND.cells).toBeGreaterThan(20);
    // cells start no higher than the ink's fade leaves a glyph at a tenth (lib/band.ts bandInk over its 48 px)
    expect(CHAT_BAND.cells).toBeLessThanOrEqual(CHAT_BAND.rise - INK_SOLID - 10);
  });

  it('the pane carves nothing, at rest or over the keyboard; only the home indicator thins the cells', () => {
    const pane = { left: 100, right: 720, top: 1040, bottom: 1140 };
    for (const [x, y] of [[90, 1045], [99, 1100], [10, 1139], [721, 1060], [150, 1150]]) {
      expect(paneCells(x, y, pane, 820, 1180)).toBe(1);
      expect(paneCells(x, y, pane, 820, 1180, true)).toBe(1);
    }
    expect(paneCells(410, 1175, pane, 820, 1180)).toBeLessThan(1);
    expect(paneCells(410, 1175, pane, 820, 1180, true)).toBe(1);
  });

  it('Field.tsx raises the cells only with no rows over the bar, and dims every cell over the bar by `featherGain`', () => {
    const f = src('ui/Field.tsx');
    expect(f).toContain('const cellsUp = live.current.band?.cells && footOver <= 0 ? rimReach(live.current.band.cells, freeEnd) : 0;');
    expect(f).toMatch(/const g = gainAt\(x, y\);\n\s+data\[i \* 4\] = INK\[0\] \+ \(c\[0\] - INK\[0\]\) \* g;/);
    expect(f).toContain('const g = (y < barRow && !stage ? gainAt(x, y) : 1) * (footK.length ? footGain(footK[y]) : 1);');
    expect(f).toContain('freeFloor + freeTop * freeWander[x] * freeVis');
    expect(f).toContain('k = rimCell(upBar, cellsUp * rimHill(hillCols[x]),');
    // the free cells and the rim go on under the bar's top while no row stands over it (no step along the bar's top)
    expect(f).toContain('(upBar >= freeFloor || (freeFloor <= 0 && upBar < 0))');
    // the sheet's strip too
    expect(f).toContain('255 * featherGain(Math.max(0, up) / SHEET_CELLS_UP)');
    expect(f).not.toContain('TRACE-TEMP');
  });
});

describe('the live card’s tile', () => {
  const art = readFileSync(new URL('../mobile/android/app/src/main/java/io/github/leonxlnx/sable/mobile/LiveArt.java', import.meta.url), 'utf8');
  const cards = readFileSync(new URL('../mobile/android/app/src/main/java/io/github/leonxlnx/sable/mobile/LiveCards.java', import.meta.url), 'utf8');
  it('its band thins out before the system’s round cut, and the large icon is made at the size it is drawn', () => {
    expect(art).toContain('int col = cell(ramp, band(u, w) * edge(u, w), x, y);');
    expect(art).toMatch(/static double edge\(double u, double w\) \{[\s\S]*?\(0\.49 - Math\.sqrt\(dx \* dx \+ dy \* dy\)\) \/ 0\.1;/);
    expect(art).toContain('getDimensionPixelSize(android.R.dimen.notification_large_icon_width)');
    expect(cards).not.toContain('LiveArt.tile(c, agent, 44)');
    expect(cards.match(/LiveArt\.largeIcon\(c, agent\)/g)?.length).toBe(2);
  });
});

describe('the scrim', () => {
  it('leaves the conversation\'s ivory at 25 to 30 / 255', () => {
    const m = /--scrim: rgb\(0 0 0 \/ ([\d.]+)\);/.exec(src('styles/base.css'));
    expect(m).not.toBeNull();
    const left = 242 * (1 - Number(m![1]));
    expect(left).toBeGreaterThanOrEqual(25);
    expect(left).toBeLessThanOrEqual(30);
  });
});

describe('the sheets on one edge', () => {
  it('a plain sheet puts its refusal on the ivory key\'s line; more answers, or long words, keep their rows', () => {
    expect(pairRow(['Allow'], ['Deny'], 372)).toBe(true);
    expect(pairRow(['Allow once'], ['Decline'], 372)).toBe(true);
    expect(pairRow(['Allow edit'], ['Deny'], 320)).toBe(true);
    expect(pairRow(['Allow edit', 'Allow all edits this session'], ['Deny'], 372)).toBe(false);
    expect(pairRow(['Allow once'], ['Decline', 'Decline and stop'], 372)).toBe(false);
    expect(pairRow(['Allow'], ['No, and tell the agent what to do instead'], 372)).toBe(false);
    expect(pairRow(['Allow Bash(npm run test:integration -- --watch) for this project'], ['Deny'], 372)).toBe(false);
    const tsx = src('screens/Prompts.tsx');
    expect(tsx).toContain('data-pair={pair || undefined}');
    const css = src('styles/sheets.css');
    expect(rule(css, '.ask-actions[data-pair]')).toContain('flex-direction: row-reverse;');
  });

  it('every word under the ivory key in one tone, the refusals\' and the grants\' alike', () => {
    const css = src('styles/sheets.css');
    expect(rule(css, '.ask-word')).toContain('color: var(--text-2);');
    expect(rule(css, '.ask-word.ask-deny')).toContain('color: var(--text-2);');
    // Skip and Later too
    expect(rule(css, '.q-skip,\n.q-later')).toContain('color: var(--text-2);');
  });

  it('an agent\'s straight quotes read as typographic ones; anything else stands as written', () => {
    expect(curlyQuotes('Always allow "npm test"')).toBe('Always allow “npm test”');
    expect(curlyQuotes("Allow 'git status' here")).toBe('Allow ‘git status’ here');
    expect(curlyQuotes("Don't ask again")).toBe("Don't ask again");
    expect(curlyQuotes('Deny')).toBe('Deny');
    expect(curlyQuotes('a "b')).toBe('a "b');
    expect(src('screens/Prompts.tsx')).toContain('curlyQuotes(o.label)');
  });

  it('the description stands on the title\'s edge, the mark hanging in its own column', () => {
    const css = src('styles/sheets.css');
    expect(css).toContain('.ask-head .ask-sub {\n  grid-area: 2 / 2 / 3 / -1;\n}');
  });

  it('the model panel: the agents\' marks only where agents differ; pill, hairline and speeds on one inset', () => {
    expect(panelMarks(undefined)).toBe(false);
    expect(panelMarks([])).toBe(false);
    expect(panelMarks([{ provider: 'codex' }])).toBe(true);
    expect(src('screens/Setup.tsx')).toContain('mark={panelMarks(s.others) ? s.agent : undefined}');
    const css = src('styles/sheets.css');
    // the row's pill: 4 px in the body's 8 (12 from the sheet's edge); the hairline and the speeds the same
    expect(rule(css, '.mp-row')).toContain('margin-inline: 4px;');
    const line = rule(css, '.mp-foot::before');
    expect(line).toContain('left: 4px;');
    expect(line).toContain('right: 4px;');
    expect(rule(css, '.mp-foot .seg')).toContain('margin: 0 4px;');
  });

  it('"Something else" on the answers\' pill edge, its pencil in the radios\' column', () => {
    const q = rule(src('styles/sheets.css'), '.q-other');
    expect(q).toContain('margin: 16px 0 0;');
    expect(q).toContain('padding: 4px 4px 4px 8px !important;');
  });

  it('the command well one step clearer than the sheet', () => {
    const c = rule(src('styles/sheets.css'), '.ask-code');
    expect(c).toContain('background: var(--fill-1);');
    expect(c).toContain('box-shadow: inset 0 0 0 1px var(--line-2);');
  });
});

describe('smaller', () => {
  it('the keys concentric in the pane\'s corners: as far from its side as from its foot', () => {
    const css = src('styles/chat.css');
    const pane = rule(css, '.composer');
    const pad = /padding: (\d+)px (\d+)px (\d+)px;/.exec(pane)!;
    const bar = Number(/height: (\d+)px;/.exec(rule(css, '.composer-bar'))![1]);
    const key = Number(/width: (\d+)px;/.exec(rule(css, '.tool-key'))![1]);
    const side = Number(pad[2]);
    const foot = Number(pad[3]) + (bar - key) / 2;
    expect(foot).toBe(side);
  });

  it('the jump key has its own air over the pane, inside the ink laid for it', async () => {
    const jump = rule(src('styles/chat.css'), '.jump');
    expect(jump).toContain('bottom: calc(var(--foot-h, 0px) + 18px);');
    const { FOOT_ZONE } = await import('../mobile/src/lib/whole-lines');
    expect(FOOT_ZONE).toBeGreaterThanOrEqual(18 + 36 + 10);
  });

  it('a file chip at the body\'s weight', () => {
    expect(rule(src('styles/chat.css'), '.md-file')).toContain('font-weight: 400;');
  });

  it('Now says a line once: the activity under it only when it says more', () => {
    expect(moreThanLine('Thinking', 'Thinking')).toBeUndefined();
    expect(moreThanLine('thinking…', 'Thinking')).toBeUndefined();
    expect(moreThanLine('Read webhooks.ts', 'Reading 1 file')).toBe('Read webhooks.ts');
    expect(moreThanLine(undefined, 'Thinking')).toBeUndefined();
    expect(moreThanLine('  ', 'Thinking')).toBeUndefined();
    expect(src('screens/Now.tsx')).toContain('moreThanLine(s.activity, w.line)');
  });

  it('a live row\'s new words stand whole off screen (no paused first frame)', () => {
    expect(src('styles/home.css')).toContain('html[data-away] .live-text {\n  animation: none;\n}');
  });
});

describe('Limits on the desktop\'s rule', () => {
  const NOW = new Date(2026, 11, 7, 10, 0, 0).getTime();
  const H = 3_600_000;
  const win = (percent: number, resetH?: number, mins = 300): RateLimit => ({ id: 'five_hour', label: '5-hour', percent, windowMins: mins, ...(resetH !== undefined ? { resetsAt: NOW + resetH * H } : {}) }) as RateLimit;
  const pace = (p: Partial<LimitPace>): LimitPace => ({ perHour: 10, ...p }) as LimitPace;

  it('one line at most: a run-out before the reset, or free again; the same verdicts as the desktop', () => {
    const cases: [RateLimit, LimitPace | undefined][] = [
      [win(40, 3), pace({ fullAt: NOW + 2 * H })],
      [win(40, 3), pace({ fullAt: NOW + 4 * H })],
      [win(100, 1), pace({})],
      [win(100), undefined],
      [win(20, 3), pace({ atReset: 66 })],
      [win(20, -1), pace({ fullAt: NOW + H })],
      [win(10, 30, 10_080), pace({ fullAt: NOW + 26 * H })],
    ];
    for (const [l, p] of cases) {
      const a = windowLine(l, p, NOW);
      const b = deskLine(l, p, NOW);
      expect(!!a, JSON.stringify(l)).toBe(!!b);
      expect(a?.warn).toBe(b?.warn);
    }
    expect(windowLine(win(40, 3), pace({ fullAt: NOW + 2 * H }), NOW)?.text).toMatch(/^On pace to run out at /);
    expect(windowLine(win(100, 1), undefined, NOW)?.text).toMatch(/^Free again at /);
    expect(windowLine(win(10, 30, 10_080), pace({ fullAt: NOW + 26 * H }), NOW)?.text).toBe(`On pace to run out ${clock(NOW + 26 * H, NOW)}`);
    // a calm pace says nothing
    expect(windowLine(win(20, 3), pace({ atReset: 66 }), NOW)).toBeUndefined();
  });

  it('a reset drops a zero part', () => {
    expect(resetsText(NOW + 2 * H, NOW)).toBe('resets in 2h');
    expect(resetsText(NOW + 2 * H + 5 * 60_000, NOW)).toBe('resets in 2h 5m');
  });

  it('the screen: no even pace\'s tick or words', () => {
    const tsx = src('screens/Limits.tsx');
    expect(tsx).toContain('const line = windowLine(w, report?.pace?.[w.id], now);');
    expect(tsx).not.toMatch(/evenPace|paceText|lm-tick|on pace for|starts with your next message/i);
    const words = src('lib/usage-words.ts');
    expect(words).not.toMatch(/export function (evenPace|paceText)/);
    expect(src('styles/screens.css')).not.toContain('.lm-tick');
  });
});

describe('the glow over the bar', () => {
  it('whole at the bar and behind it, gone at the ink’s top, and not behind the foot’s rows', async () => {
    const { barGlow, BAR_GLOW } = await import('../mobile/src/lib/band');
    expect(barGlow(-20, 58)).toBe(BAR_GLOW);
    expect(barGlow(0, 58)).toBe(BAR_GLOW);
    expect(barGlow(58, 58)).toBe(0);
    expect(barGlow(29, 58)).toBeLessThan(BAR_GLOW / 2);
    expect(barGlow(29, 58)).toBeGreaterThan(0);
    // low: a tint, never a cell's colour
    expect(BAR_GLOW).toBeLessThan(0.12);
    expect(src('ui/Field.tsx')).toContain('(hz.length && footOver <= 0 ? barGlow((barRow - y - 0.5) * CELL, riseUp) * tintCols[x] * ink : 0)');
  });
});
