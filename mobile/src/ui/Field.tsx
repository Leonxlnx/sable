import { createContext, useContext, useEffect, useRef } from 'react';
import type { ProviderId } from '@shared/protocol';
import { onScreen, onScreenChange } from '@m/lib/screen';
import { onSaver, saver } from '@m/lib/saver';
import { across, acrossTint, BEAT_OVER_WORDS, hazeAt, hazeRise, hazeRiseUp, reach, SHEET_CELLS_UP, SHEET_LIGHT_UP, sheetCells, sheetTint, side } from '@m/lib/haze';
import { axisLight, axisSource, AXIS_TOP_STEP, landBand, sourceCap, bandCell, bandInk, bandLight, barGlow, beatCell, calmRow, featherGain, footFade, footGain, gutter, hill, freeCell, freeReach, freeTint, freeVisible, FREE_GAP, rimCell, rimHill, rimReach, groundCover, groundMix, inkRows, litRows, paneCells, underlight, type PaneBox } from '@m/lib/band';
import { keyboardLift, onEdges, onKeyboard } from '@m/lib/keyboard';
import { halfRows, WARM_AFTER_MS, WARM_RING, WARM_WAVE, warmDone } from '@m/lib/field-press';
import { ridgeFree, ridgeImage, ridgeStep, ridgeThreshold, seedOf, type RidgeImage } from '@m/lib/ridge';

/** The field's cell (CSS px): 2 for the fine fields on a phone (3 for the coarse), a px more from a tablet's width on (cook r09). */
export const FIELD_WIDE = 700;
export function fieldCell(fine: boolean, width: number): number {
  return (fine ? 2 : 3) + (width >= FIELD_WIDE ? 1 : 0);
}

/**
 * The dither field behind home and chats, as on the desktop: light that gathers at the lower edge,
 * soft diagonal streaks, a 4x4 ordered dither in the agent's palette. Battery first: one still
 * frame at rest, a slow drift (8 fps) only while a turn runs on screen, one-shot beats (a wave from
 * the send key, a ring that closes when a turn is done, a pulse), nothing at all while the app is
 * hidden or under reduced motion. Waiting on you, it stills in amber.
 *
 * Home is its stage (`stage`): a second gather hangs from the top edge behind the title (the
 * horizon; amber while something waits on you), a sparse floor of cells lies under the whole page,
 * and the light breathes: it drifts for a while after home comes forward or is touched (`fieldWake`),
 * quicker while a turn runs, then rests on a still frame with no timer and no frame.
 */

type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

export type Palette = 'ember' | 'iris' | 'mint' | 'mono' | 'amber';
const PALETTES: Record<Palette, [RGB, RGB, RGB]> = {
  ember: [hex('#7a2608'), hex('#f2702e'), hex('#ffe2bc')],
  iris: [hex('#262c84'), hex('#6c88ff'), hex('#e2ebff')],
  mint: [hex('#0b6444'), hex('#45dc98'), hex('#e4ffec')],
  mono: [hex('#2c2c30'), hex('#909096'), hex('#f2f2f0')],
  amber: [hex('#5c3c06'), hex('#e0a838'), hex('#fff0c8')],
};

export const paletteFor = (p: ProviderId | undefined): Palette => (p === 'codex' ? 'iris' : p === 'demo' || p === 'opencode' ? 'mint' : 'ember');

/** The palette's middle colour, for pieces of the field drawn elsewhere (CSS). */
export const paletteRgb = (p: Palette) => PALETTES[p];

/** The page's ink (base.css --bg), for a band's ground. */
const INK: RGB = [7, 7, 8];

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
/** How far a band's side fall-off wanders from row to row (CSS px each way): no column where the cells thin the same on every row. */
const SIDE_WANDER = 30;
/** How long the haze takes to rise when a turn starts, and to settle when it ends (ms). */
const LIFT_MS = 700;
const easeLift = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - (1 - t) ** 3);
/** How far down a band's top edge wanders along its width (CSS px, up to twice this). */
const TOP_WANDER = 10;
/** Under a list on the ink (`clear`): how far under its lowest row the cells begin, and how far they take to come in (CSS px). */
const CLEAR_GAP = 12;
const CLEAR_RAMP = 40;

/** The bar's left and right edge in its screen's layout (CSS px; a lift by the keyboard is a transform and does not count). */
function spanOf(bar: HTMLElement | null, host: HTMLElement | null): { left: number; right: number } | null {
  if (!bar || !host) return null;
  let left = 0;
  for (let el: HTMLElement | null = bar; el && el !== host; el = el.offsetParent as HTMLElement | null) left += el.offsetLeft;
  return { left, right: left + bar.offsetWidth };
}

/** The bar's box in its screen's layout (CSS px; a lift by the keyboard is a transform and does not count). */
function boxOf(bar: HTMLElement | null, host: HTMLElement | null): PaneBox | null {
  const span = spanOf(bar, host);
  if (!span || !bar) return null;
  let top = 0;
  for (let el: HTMLElement | null = bar; el && el !== host; el = el.offsetParent as HTMLElement | null) top += el.offsetTop;
  const bottom = top + bar.offsetHeight;
  // (a box that cannot be read is no box: a NaN here made every cell's step NaN, and the draw read no colour)
  return [span.left, span.right, top, bottom].every(Number.isFinite) ? { ...span, top, bottom } : null;
}

/**
 * The grain of the light (2.18): smooth value noise over a fixed lattice, the same on every start, so
 * the bands of light break into the desktop field's slow currents instead of a perfect blob. Worked
 * out once per size (shape), never per frame.
 */
const LATTICE = (() => {
  let seed = 0x5ab1e;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  return Float32Array.from({ length: 64 * 64 }, rnd);
})();
const smooth = (t: number) => t * t * (3 - 2 * t);
function noise2(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = smooth(x - xi);
  const fy = smooth(y - yi);
  const at = (i: number, j: number) => LATTICE[((j & 63) << 6) | (i & 63)];
  const a = at(xi, yi);
  const b = at(xi + 1, yi);
  const c = at(xi, yi + 1);
  const d = at(xi + 1, yi + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/**
 * Battery first (2.22): under the system's battery saver (lib/saver.ts: Android's own switch, or a
 * phone running low and not charging where it cannot be asked) the field keeps its still frame: no
 * drift, no breathing, no beat.
 */

export type BeatKind = 'send' | 'done' | 'pulse' | 'open' | 'fail';
type Beat = { at: number; kind: BeatKind; x?: number; y?: number };
const beats = new Set<(b: Beat) => void>();

/** A one-shot beat through every field on screen; `at` is a point on the screen (the send key) it starts from. */
export function fieldBeat(kind: BeatKind, at?: { x: number; y: number } | Element | null) {
  let x: number | undefined;
  let y: number | undefined;
  if (at instanceof Element) {
    const r = at.getBoundingClientRect();
    x = r.left + r.width / 2;
    y = r.top + r.height / 2;
  } else if (at) ({ x, y } = at);
  const b = { at: performance.now(), kind, x, y };
  for (const f of beats) f(b);
}

const LIFE: Record<BeatKind, number> = { send: 1.15, done: 1.3, pulse: 1.0, open: 0.9, fail: 1.1 };

/**
 * cook r14: the field draws on the page's own thread, so it never draws more often than this (ms between two draws:
 * every other frame at 60 Hz, every fourth at 120). A beat and the lift's ease asked for a frame on every vsync, and
 * the free ink's follow drew in every frame the conversation grew: measured on M06, 290 draws in 6.5 s at 60 Hz and 390
 * at 120 (3 to 3.6 ms each, 1.5 to 2 s of the stream's main thread). Only a draw that takes cells away from under words
 * (the free ink shrank) is never held back.
 */
export const FIELD_FRAME_MS = 30;
/** cook r15: for this long after a send's press the field draws nothing that can wait (the press's own frames go first). */
export const SEND_HOLD_MS = 48;
/** cook r14: the free ink over the bar is followed in steps of this many px (the cells keep 10 to 26 px under the content's end). */
export const FREE_STEP = 16;

/** How long the stage drifts after it was woken, then it rests. */
const AWAKE_MS = 8_000;
const wakes = new Set<() => void>();
/** Input on home, or home coming forward: the stage drifts again for a while. */
export function fieldWake() {
  for (const w of wakes) w();
}

/**
 * The horizon: a band of light across the top of the stage, behind the title. `y` is its line (0..1 of
 * the height), `up` and `down` how far it reaches above and below it, `x` where it is strongest and
 * `spread` how far it reaches sideways from there.
 */
export interface Horizon {
  x: number;
  y: number;
  up: number;
  down: number;
  spread: number;
  amount: number;
  /** False: the horizon is a tint alone, no cell is lit by it (a glow behind words). */
  cells?: boolean;
}

export function Field({
  palette,
  amount = 1,
  focusX = 0.58,
  focusY = 1.06,
  spread = 0.62,
  active = false,
  hidden = false,
  waiting = false,
  stage,
  floor = 0,
  alert = false,
  under,
  steady = 0,
  band,
  lift = false,
  clear,
  glow = 0,
  fine = false,
  ridge,
  indicator = false,
  free,
  room,
  axis,
  className,
}: {
  palette: Palette;
  amount?: number;
  focusX?: number;
  focusY?: number;
  spread?: number;
  active?: boolean;
  /** Covered by another screen: draws nothing (not even on a resize) until it shows again. */
  hidden?: boolean;
  /** Waiting on you: amber, still. */
  waiting?: boolean;
  /** Home's stage: a second gather at the top edge, and the light breathes while awake. */
  stage?: Horizon;
  /** A sparse floor of cells under the whole page (0: none). */
  floor?: number;
  /** Something waits on you: the horizon is amber. */
  alert?: boolean;
  /**
   * The prompt bar (a selector in the field's screen): the foot's light lives only under the bar's
   * top edge (2.21), so the bar lies over the list with nothing between them; the glass shows it frosted.
   */
  under?: string;
  /**
   * How much of the light keeps out of the currents (0: all of it drifts in bands, as everywhere; 1: none).
   * A small light (a screen's head) would otherwise be dense on a crest and gone in a trough.
   */
  steady?: number;
  /**
   * The foot's light as one band (2.35): it rises from the screen's bottom edge, the same across the whole
   * width (a little fuller round `focusX`), and ends `rise` px above the bar's top edge (`under`), so the
   * bar floats on a lit ground and the glass over it is tinted evenly, never a pool inside the pane.
   * r05: it ends well inside the screen's sides (lib/haze.ts `reach`: under the bar less 28 px at each end,
   * never within 40 px of a side), level across its middle, 40% under 2.37's strength. `haze`: a Haze lies
   * behind the conversation, and the band's ink is the haze's own ground, so the two meet with no edge.
   */
  band?: { rise: number; ink?: boolean; haze?: boolean; cells?: number; solid?: number; ramp?: number };
  /** A turn runs: the haze behind (`band.haze`) stands higher, and the band's ground with it (lib/haze.ts `hazeAt` lift). */
  lift?: boolean;
  /**
   * A list that lies on the ink over the foot (a selector in the field's screen: the Changes list, a diff). No cell
   * stands under its rows (review r06 #3): the cells begin under the lowest place a row of it can stand (its last
   * row when it does not scroll, its own lower edge when it does) and come in by density; the tint stays edge to edge.
   */
  clear?: string;
  /** Finer cells (2 px): a field that is looked at whole (the welcome). */
  fine?: boolean;
  /**
   * An underlight (2.35): under the cells the light is also there as a soft tint of the palette's deepest
   * step, its strength dithered per cell (no rings at 8 bits). The cells are the light's grain, this is its depth.
   */
  glow?: number;
  /**
   * r07: the foot of a screen without a prompt bar as a ridge of light (lib/ridge.ts), seeded by this name (each
   * screen its own): one still frame, no currents, no beat. `clear` still keeps its cells under a list's rows.
   */
  ridge?: string;
  /** r07: a field whose light reaches the screen's foot keeps its fullest cells out from under the home indicator (lib/band.ts `paneCells`). */
  indicator?: boolean;
  /**
   * r08: the free space over a band's bar (a selector in the field's screen: the element whose top edge is the
   * content's end, inside its `[data-head-scroller]`). The band's
   * sparse cells rise into the empty ink between that end and the bar (lib/band.ts `freeCell`): up to a third of
   * the screen, thinning as they rise, higher and fuller while a turn runs (`lift`). Where words stand: none.
   */
  free?: string;
  /**
   * r08: a ridge's screen (a selector: its scroller). While its content does not fill it, the ridge stands as high
   * as the free space under the content allows (lib/ridge.ts `ridgeRaise`). With `clear` the list named there counts.
   */
  room?: string;
  /**
   * cook r14: a light that is looked at whole (pairing) keeps to the content's axis: a mound about the middle with
   * mirrored currents, calm from its controls down (a selector in the field's screen: the block that holds them;
   * lib/band.ts `axisLight`, `calmRow`), and it falls to ink before the screen's foot (`footFade`).
   */
  axis?: string;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ palette, amount, active, focusX, focusY, spread, hidden, waiting, stage, floor, alert, under, steady, band, glow, fine, lift, clear, ridge, indicator, free, room, axis });
  live.current = { palette, amount, active, focusX, focusY, spread, hidden, waiting, stage, floor, alert, under, steady, band, glow, fine, lift, clear, ridge, indicator, free, room, axis };
  const stageKey = stage ? `${stage.x}|${stage.y}|${stage.up}|${stage.down}|${stage.spread}|${stage.amount}` : '';
  const api = useRef<{ kick: () => void; reshape: () => void; lift: () => void } | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The stage is seen whole, so its cells are finer; it draws only the rows its light reaches (`lit`).
    // cook r09: a cell at the phone's own scale on a wide screen too (a tablet, the split layout): 2 CSS px there read
    // as static noise beside a column of words, one more px keeps the grain of the phone's dither (`fieldCell`).
    // 0.3.2 review #8: read again at every resize (`cellNow`): a mounted screen that crossed 700 px (a rotation, a
    // split window) kept the grain of the width it was made at until it was mounted again.
    const cellNow = () => fieldCell(!!(live.current.stage || live.current.band || live.current.fine || live.current.ridge), window.innerWidth || 0);
    let CELL = cellNow();
    // Rows that can show light, as [from, to) ranges: the rest of the canvas is never touched.
    let lit: [number, number][] = [];
    // The whole image goes to the canvas once after the shape changed (rows that went dark are cleared).
    let whole = true;
    let touching = false;
    let cols = 0;
    let rows = 0;
    let base = new Float32Array(0);
    // The grain under each cell (0..1), and the light it may take at the most (the reading column is spared).
    let flow = new Float32Array(0);
    // The horizon's share of each cell (stage only).
    let high = new Float32Array(0);
    // cook r16: the streaks' and the free cells' phases per cell, as sine and cosine (`fillPhase`): a draw turns them by
    // the clock with two products instead of a sine per cell (the look is the same, to float precision)
    let phS = new Float32Array(0);
    let phC = new Float32Array(0);
    let frS = new Float32Array(0);
    let frC = new Float32Array(0);
    let phKey = '';
    const fillPhase = () => {
      const mul = live.current.stage ? 9 : 12;
      const mir = !!(live.current.band || live.current.axis);
      phKey = `${mul}|${mir}|${cols}|${rows}`;
      const n = cols * rows;
      if (phS.length !== n) {
        phS = new Float32Array(n);
        phC = new Float32Array(n);
        frS = new Float32Array(n);
        frC = new Float32Array(n);
      }
      const ca = Math.cos(0.61);
      const sa = Math.sin(0.61);
      for (let y = 0; y < rows; y++) {
        const ny = y / rows;
        for (let x = 0, i = y * cols; x < cols; x++, i++) {
          const nx = x / cols;
          const g = flow[i];
          const a = ((mir ? 0.5 - Math.abs(nx - 0.5) : nx) * ca + ny * sa) * mul + g * 5.4;
          phS[i] = Math.sin(a);
          phC[i] = Math.cos(a);
          const b = nx * 9 + g * 5.4 + y * 0.03;
          frS[i] = Math.sin(b);
          frC[i] = Math.cos(b);
        }
      }
    };
    let img: ImageData | null = null;
    // The drift's own clock: it runs only while frames are drawn, quicker while a turn runs.
    let phase = 0;
    let lastDraw = 0;
    let awakeUntil = 0;
    let beat: (Beat & { nx: number; ny: number }) | null = null;
    let timer = 0;
    let raf = 0;
    let box = { left: 0, top: 0, width: 1, height: 1 };
    const t0 = performance.now();
    // The first row of the foot's light (the bar's top edge and a little): nothing of it above (2.21).
    let cutRow = 0;
    const barOf = () => (live.current.under ? (canvas.parentElement?.querySelector<HTMLElement>(live.current.under) ?? null) : null);
    const cutOf = () => {
      const bar = barOf();
      const host = canvas.parentElement;
      if (!bar || !host) return 0;
      // Its place in the layout (a lift by the keyboard is a transform and does not count).
      let top = 0;
      for (let el: HTMLElement | null = bar; el && el !== host; el = el.offsetParent as HTMLElement | null) top += el.offsetTop;
      return Math.max(0, Math.floor((top + (live.current.band ? -live.current.band.rise : 20)) / CELL));
    };
    // The band's reach across the screen (lib/haze.ts), per column; and the haze's cover under it, per cell.
    let sideCols = new Float32Array(0);
    let hz = new Float32Array(0);
    // The cells' own side fade, per cell: the reach's ends wander a little from row to row (the grain), so the
    // cells thin out along an uneven edge (one straight edge for every row read as a block with ruled sides).
    let sideCells = new Float32Array(0);
    let topOff = new Float32Array(0);
    // r07: the share of the band's cells each cell keeps against the pane (lib/band.ts `paneCells`): beside it only
    // up to its mid height, little under the home indicator, nothing under it with the keyboard up.
    let paneK = new Float32Array(0);
    let kbUp = keyboardLift() > 0;
    // review r07 #9: the keyboard came or went while the field was covered: its pane share is worked out on show
    let paneDirty = false;
    // cook r14: the share of the light each row keeps before the edge the canvas ends on (the keys, the screen's foot:
    // lib/band.ts `footFade`), for the cells (in `paneK`), their colour and the tint under them
    let footK = new Float32Array(0);
    const fillPane = () => {
      paneDirty = false;
      if (!paneK.length) return;
      const pane = boxOf(barOf(), canvas.parentElement);
      kbUp = keyboardLift() > 0;
      for (let y = 0; y < rows; y++) {
        const fk = (footK[y] = footFade(box.height - (y + 0.5) * CELL, kbUp));
        for (let x = 0; x < cols; x++) paneK[y * cols + x] = paneCells((x + 0.5) * CELL, (y + 0.5) * CELL, pane, box.width, box.height, kbUp) * fk;
      }
    };
    // cook r14: the light's top across the width, as a share of its reach (lib/band.ts `hill`)
    let hillCols = new Float32Array(0);
    // cook r14: the controls' top edge on an `axis` screen (CSS px in the field's box; -1: none)
    let axisTop = -1;
    // cook r15: and their lower edge (the calm lies round them only: lib/band.ts `calmRow`)
    let axisEnd = -1;
    const axisEl = () => (live.current.axis ? (canvas.parentElement?.querySelector<HTMLElement>(live.current.axis) ?? null) : null);
    const axisOf = () => {
      const el = axisEl();
      if (!el) return -1;
      // (its first control's top: the block may be taller than what it holds)
      let top = Infinity;
      let end = -Infinity;
      for (const c of Array.from(el.querySelectorAll<HTMLElement>('button, input, [role="button"]'))) {
        const r = c.getBoundingClientRect();
        if (r.height > 0) {
          top = Math.min(top, r.top);
          end = Math.max(end, r.bottom);
        }
      }
      axisEnd = Number.isFinite(top) ? Math.round(end - canvas.getBoundingClientRect().top) : -1;
      return Number.isFinite(top) ? Math.round(top - canvas.getBoundingClientRect().top) : -1;
    };

    let tintCols = new Float32Array(0);
    // The ridge (`ridge`): its cells' density, bright share and tint per cell, worked out once per shape.
    let rg: RidgeImage | null = null;
    // How far the haze stands lifted (0 at rest, 1 while a turn runs), eased over LIFT_MS from `liftFrom` at `liftAt`.
    let liftNow = live.current.lift ? 1 : 0;
    let liftFrom = liftNow;
    let liftAt = -1e9;
    const fillHaze = () => {
      if (!hz.length) return;
      for (let y = cutRow; y < rows; y++) {
        const up = (rows - y - 0.5) * CELL;
        for (let x = 0; x < cols; x++) hz[y * cols + x] = hazeAt(up, box.height, tintCols[x], liftNow, box.width);
      }
    };
    // The lift's ease moves on its own clock, drawn or not (review r06 #1: it moved only inside a drawn frame, so a
    // hidden field asked for a frame on every vsync until it showed again). Hidden, under the saver or reduced motion
    // it is simply where it goes. (It only changes the ground's rows, which every frame draws: no whole image.)
    const stepLift = (now: number) => {
      const liftTo = live.current.lift ? 1 : 0;
      if (liftNow === liftTo) return;
      const t = (now - liftAt) / LIFT_MS;
      liftNow = reduced || saver() || live.current.hidden || t >= 1 ? liftTo : liftFrom + (liftTo - liftFrom) * easeLift(t);
      fillHaze();
    };
    // Under a list on the ink (`clear`): the first row a cell may light in (0: anywhere), from the lowest place one of
    // its rows can stand: its last row while it does not scroll, its own lower edge while it does (a row passes
    // there at some scroll). Read when the shape, the list or its rows change; never per scroll.
    let clearRow = 0;
    const clearEl = () => (live.current.clear ? (canvas.parentElement?.querySelector<HTMLElement>(live.current.clear) ?? null) : null);
    // r08: the free ink under a ridge screen's content (CSS px over the bottom edge; 0 while the content scrolls).
    const roomEl = () => clearEl() ?? (live.current.room ? (canvas.parentElement?.querySelector<HTMLElement>(live.current.room) ?? null) : null);
    let roomFree = 0;
    const roomOf = () => {
      const el = roomEl();
      if (!el || !live.current.ridge || el.scrollHeight > el.clientHeight + 1) return 0;
      let end = el.getBoundingClientRect().top;
      for (const c of Array.from(el.children)) end = Math.max(end, c.getBoundingClientRect().bottom);
      // (in steps: a row that grows by a hair, or a card by a line, is no new ridge)
      return ridgeFree(canvas.getBoundingClientRect().bottom - end);
    };
    // r08: the free ink over a band's bar (CSS px over the bar's top edge): from the content's end, wherever the
    // scroll has it, to the bar. 0 once the content's end is under the bar's top (a long chat scrolled up).
    let freePx = 0;
    let freeWander = new Float32Array(0);
    // review r08 #3: the free cells end at the foot's first row, not at the bar: what stands in the foot over the bar
    // (the queue tray's bare words, the "more queued" line) has no cell behind it. CSS px over the bar's top edge.
    let freeFloor = 0;
    // cook r13: how far the foot's rows stand over the bar (CSS px; 0: none, the bar is the foot's first row). While any
    // stand there (the queue tray's words, a waiting line) the light's cells do not rise over the bar.
    let footOver = 0;
    // cook r13: where the content's end stands over the bar's top edge (CSS px, under it negative; no content: Infinity),
    // for how high the light's own cells may rise (lib/band.ts `rimReach`)
    let freeEnd = Infinity;
    // (the rows the light's own cells rose last frame: a scroll that changes them draws again)
    let rimDrawn = 0;
    // cook r14: when the field last drew (`FIELD_FRAME_MS`), and a draw that may not wait (cells to take from under words)
    let drawnAt = -1e9;
    let urgent = false;
    // cook r17 (lib/field-press.ts): `warm`: this draw runs the wave's branch with a wave that moves no cell and puts
    // nothing on the canvas; `part`: this draw covers one half of its rows (a send's first draw, in two frames);
    // `splitFor`: the send whose first draw was split, `splitNext`: its second half is due with the next frame
    let warm = false;
    let part: 0 | 1 | 2 = 0;
    let splitFor: object | null = null;
    let splitNext = false;
    const rimRows = () => (live.current.band?.cells && footOver <= 0 ? Math.round(rimReach(live.current.band.cells, freeEnd) / CELL) : 0);
    // review r08 #7: the content's end, its scroller and the foot are found once (`hookFree`), never per scroll
    let freeAt: HTMLElement | null = null;
    let freeSc: HTMLElement | null = null;
    let freeFoot: HTMLElement | null = null;
    // (the rows over the bar drawn last frame: drawn again once after the free cells go, so none is left standing)
    let freeDrawn = 0;
    const freeEl = () => (live.current.free && live.current.band ? (canvas.parentElement?.querySelector<HTMLElement>(live.current.free) ?? null) : null);
    // review r08 #2: how much higher the canvas will stand where its glide with the keyboard ends than it stands now
    // (CSS px; 0 when it stands still or goes down; `nowY` its translate now). The cells are part of the canvas and
    // ride its glide: worked out against the higher of the two places, none rides up over the words.
    const liftAhead = (nowY: number) => {
      let up = 0;
      for (const a of canvas.getAnimations()) {
        const ks = a.effect instanceof KeyframeEffect ? a.effect.getKeyframes() : [];
        const to = ks[ks.length - 1]?.translate;
        if (typeof to !== 'string') continue;
        up = Math.max(up, nowY - (parseFloat(to.trim().split(/\s+/)[1] ?? '0') || 0));
      }
      return up;
    };
    const freeOf = () => {
      const el = freeAt;
      const host = canvas.parentElement;
      if (!el || !el.isConnected || !host || !freeSc || !live.current.band) {
        freeEnd = Infinity;
        return 0;
      }
      // the bar's top edge where the canvas stands now (review r08 #2: not where the keyboard's lift will put it, nor
      // `--kb`, which is 12 px short of the field's own lift on a gesture phone)
      const c = canvas.getBoundingClientRect();
      const barNow = c.top + cutRow * CELL + live.current.band.rise;
      let stop = barNow;
      for (let r = freeFoot?.firstElementChild ?? null; r; r = r.nextElementSibling) {
        const b = r.getBoundingClientRect();
        if (b.height > 0) {
          stop = Math.min(stop, b.top);
          break;
        }
      }
      // (and the cells' own gap under it, as under the content's end: none stands on the tray's words)
      freeFloor = stop < barNow - 1 ? Math.ceil(barNow - stop) + FREE_GAP : 0;
      footOver = stop < barNow - 4 ? Math.ceil(barNow - stop) : 0;
      const barTop = barNow - liftAhead(c.top - host.getBoundingClientRect().top);
      // cook r14: in steps of `FREE_STEP` px, rounded down (never more room than there is): a conversation that grows or
      // glides by a px or two a frame is not a new field in every frame (it drew in six frames of ten while streaming)
      freeEnd = Math.floor((barTop - el.getBoundingClientRect().top) / FREE_STEP) * FREE_STEP;
      return Math.max(0, freeEnd);
    };
    const clearOf = () => {
      const el = clearEl();
      if (!el) return 0;
      const r = el.getBoundingClientRect();
      // cook r11, part two: a list that scrolls to the screen's foot under an ink fade of its own (the diff: changes.css
      // `--clear-foot`) lets the cells into that fade, where no word reads: before, its field drew nothing at all
      let end = r.bottom - (parseFloat(getComputedStyle(el).getPropertyValue('--clear-foot')) || 0);
      if (el.scrollHeight <= el.clientHeight + 1) {
        end = r.top;
        for (const c of Array.from(el.children)) end = Math.max(end, c.getBoundingClientRect().bottom);
      }
      return Math.max(0, Math.ceil((end - canvas.getBoundingClientRect().top + CLEAR_GAP) / CELL));
    };
    const shape = () => {
      const { focusX: fx, focusY: fy, spread: sp } = live.current;
      cutRow = cutOf();
      clearRow = clearOf();
      if (live.current.ridge) {
        roomFree = roomOf();
        rg = ridgeImage(box.width, box.height, CELL, seedOf(live.current.ridge), window.innerHeight || box.height, roomFree);
        const any = new Float32Array(cols * rows);
        for (let i = 0; i < any.length; i++) any[i] = rg.density[i] + rg.tint[i];
        lit = litRows(any, cols, rows);
        whole = true;
        img?.data.fill(0);
        return;
      }
      const aspect = rows / Math.max(1, cols);
      // A phone on its side: the light stays a pool at the foot, as tall as in portrait, never a wash
      // over the whole conversation (its distances were measured against the short height).
      const wide = cols > rows ? (cols / rows) ** 1.5 : 1;
      if (live.current.band) {
        const span = spanOf(barOf(), canvas.parentElement);
        // A beat's cells over the words keep to r05's reach (out of the margins); the light itself is edge to edge.
        const rc = reach(box.width, span);
        sideCols = new Float32Array(cols);
        tintCols = new Float32Array(cols);
        for (let x = 0; x < cols; x++) {
          sideCols[x] = side((x + 0.5) * CELL, rc);
          tintCols[x] = acrossTint((x + 0.5) * CELL, box.width);
        }
        topOff = Float32Array.from({ length: cols }, (_, x) => noise2((x * CELL) / 52 + 2.2, 4.4) * ((2 * TOP_WANDER) / CELL));
        sideCells = new Float32Array(cols * rows);
        paneK = new Float32Array(cols * rows);
        footK = new Float32Array(rows);
        fillPane();
        hillCols = Float32Array.from({ length: cols }, (_, x) => hill((x + 0.5) / cols, noise2((x * CELL) / 64 + 9.3, 2.7)));
        const mid = box.width / 2;
        for (let y = 0; y < rows; y++) {
          const yy = (y * CELL) / 46;
          // r07: one wander for both sides, mirrored (the left fell off along another edge than the right: dots on
          // one side of the pane and barely any on the other)
          const w = (noise2(yy + 5.1, 1.3) - 0.5) * 2 * SIDE_WANDER;
          for (let x = 0; x < cols; x++) {
            const px = (x + 0.5) * CELL;
            // (cook r14: and on a wide screen they thin over the empty margins beside the pane, lib/band.ts `gutter`)
            sideCells[y * cols + x] = across(px < mid ? Math.max(0, px - w) : Math.min(box.width, px + w), box.width) * (span ? gutter(px < mid ? px - w : px + w, span.left, span.right, box.width) : 1);
          }
        }
        hz = new Float32Array(live.current.band.haze ? cols * rows : 0);
        fillHaze();
        // (the free cells' top wanders along the width: 78 to 100% of their reach)
        // (cook r14: on the hill's line, `hillCols`: a crest and a falloff, where r13's even top read as a carpet)
        freeWander = live.current.free ? hillCols : new Float32Array(0);
        freePx = freeOf();
      }
      const onAxis = !live.current.band && !!live.current.axis;
      if (onAxis) {
        axisTop = axisOf();
        paneK = new Float32Array(cols * rows);
        footK = new Float32Array(rows);
        for (let y = 0; y < rows; y++) {
          footK[y] = footFade(box.height - (y + 0.5) * CELL);
          const calm = axisTop < 0 ? 1 : calmRow(axisTop - (y + 0.5) * CELL, (y + 0.5) * CELL - axisEnd);
          for (let x = 0; x < cols; x++) paneK[y * cols + x] = calm;
        }
      }
      let axisPeak = 0;
      for (let y = 0; y < rows; y++) {
        const ny = y / rows;
        for (let x = 0; x < cols; x++) {
          const dx = (x / cols - fx) * 1.1;
          const dy = (ny - fy) * aspect;
          const d = (Math.sqrt(dx * dx + dy * dy) / sp) * wide;
          const i = y * cols + x;
          if (live.current.band) {
            // One band from the bottom edge: fullest there, thinning to nothing at its top; a hair fuller round the focus.
            // 2.37: its foot is held level (BAND_FULL), so the light under the bar glows evenly across the width
            // instead of gathering into one bright core under the pane; r05: no lean to the focus at all, and the
            // sides fade out well inside the screen (no cell beside the pane or in a margin).
            // (its top wanders a little along the width too, never above its first row: no ruled top edge)
            base[i] = bandLight(y, cutRow, rows, topOff[x], sideCells[i]);
          } else {
            base[i] = y < cutRow ? 0 : Math.max(0, 1 - d) ** 1.6;
            // (the welcome's light is fuller than a band's: the dip taken to a power; r08: a gentler one, cubed it was a dark hole in the
            // brightest part, right under the keys)
            // cook r14: on an `axis` screen the light is a mound about the middle that falls to ink before the foot
            // (the indicator's dip pushed its hottest cells out into the corners, cut by the screen's edge)
            // (cook r15: with a source low in the frame, `axisSource`, reaching the edge, `footFade`; on its side a band of
            // its own along the bottom, `landBand`: the pool's distances left stray cells there)
            if (onAxis) {
              const up = 1 - (y + 0.5) / rows;
              if (cols > rows) base[i] = y < cutRow ? 0 : landBand(up);
              // (cook r16: the source is laid on after this loop, capped at the light's own peak, `sourceCap`)
              base[i] *= axisLight((x + 0.5) / cols) * footK[y];
              if (base[i] > axisPeak) axisPeak = base[i];
            }
            else if (live.current.indicator) base[i] *= paneCells((x + 0.5) * CELL, (y + 0.5) * CELL, null, box.width, box.height) ** 1.5;
          }
          // two octaves of the grain, in square units (the bands keep their shape on any screen)
          // (cook r14: an `axis` light's grain is mirrored about the middle with its currents: no plume on one side alone)
          const u = onAxis ? 0.5 - Math.abs(x / cols - 0.5) : x / cols;
          const v = ny * aspect;
          flow[i] = 0.68 * noise2(u * 2.6 + 3.1, v * 2.6 + 7.7) + 0.32 * noise2(u * 6.3 + 11.4, v * 6.3 + 1.9);
        }
      }
      // cook r16: the source a glow, never a flame (critic r31 P07k: a near-ivory cone of cells at the bottom centre,
      // the brightest thing on the screen): its gain is eased into the light's own peak without it (lib/band.ts `sourceCap`)
      if (onAxis)
        for (let y = 0; y < rows; y++) {
          const up = 1 - (y + 0.5) / rows;
          for (let x = 0, i = y * cols; x < cols; x++, i++) if (base[i] > 0) base[i] = sourceCap(base[i] * axisSource((x + 0.5) / cols, up), axisPeak);
        }
      fillPhase();
      const st = live.current.stage;
      whole = true;
      if (!st) {
        // A chat's light gathers at its foot: its drift draws only the rows any light reaches (a beat,
        // which can reach every row, draws them all; the image is cleared once it has passed).
        // A band's ink lies across the whole width from its first row, wherever its light's top wanders: those rows
        // are drawn too (review r05: its first rows were skipped, and the ink began a third in along a ruled line).
        const inked = !!live.current.band && live.current.band.ink !== false;
        // (r08: the rows the free cells reach over the bar are added per frame, only while there are any: review r08 #7)
        lit = live.current.floor > 0 ? [[0, rows]] : litRows(base, cols, rows, inked ? cutRow : -1);
        freeDrawn = cutRow;
        img?.data.fill(0);
        return;
      }
      img?.data.fill(0);
      // The far tail of the lower light would be a few lonely cells over half the page: cut.
      for (let i = 0; i < base.length; i++) base[i] = Math.max(0, base[i] - 0.04);
      // The horizon: a band that falls off quickly above its line (the status bar and the tools stay
      // clear) and slowly below it, strongest on its own side.
      for (let y = 0; y < rows; y++) {
        const ny = y / rows;
        const v = (ny - st.y) / (ny < st.y ? st.up : st.down);
        const band = Math.exp(-v * v);
        for (let x = 0; x < cols; x++) {
          const side = Math.max(0, 1 - Math.abs(x / cols - st.x) / st.spread);
          high[y * cols + x] = band < 0.03 ? 0 : (band - 0.03) * side ** 1.3 * st.amount;
        }
      }
      // The rows a cell of which can light up at the light's strongest (a swell, a breath).
      const amt = live.current.amount;
      lit = [];
      for (let y = 0; y < rows; y++) {
        let on = false;
        for (let x = 0, i = y * cols; x < cols && !on; x++, i++) on = base[i] * amt + high[i] > 0.005;
        if (!on) continue;
        const last = lit[lit.length - 1];
        if (last && y - last[1] < 6) last[1] = y + 1;
        else lit.push([y, y + 1]);
      }
    };

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      CELL = cellNow();
      box = { left: r.left, top: r.top, width: Math.max(1, r.width), height: Math.max(1, r.height) };
      cols = Math.max(1, Math.ceil(r.width / CELL));
      rows = Math.max(1, Math.ceil(r.height / CELL));
      canvas.width = cols;
      canvas.height = rows;
      img = ctx.createImageData(cols, rows);
      base = new Float32Array(cols * rows);
      flow = new Float32Array(cols * rows);
      high = new Float32Array(live.current.stage ? cols * rows : 0);
      shape();
    };

    // cook r14: a rig that has put a list in `window.__fieldMs` gets each draw's time in it (cook/harness phone-rig's
    // M06 measure); nobody else pays more than the look for it.
    const draw = () => {
      const log = (window as unknown as { __fieldMs?: number[] }).__fieldMs;
      if (!log) return drawNow();
      const t = performance.now();
      drawNow();
      log.push(Math.round((performance.now() - t) * 100) / 100);
    };
    const drawNow = () => {
      // Hidden: skipped; showing again kicks a fresh frame (the effect on `hidden` below).
      if (!img || live.current.hidden) return;
      const { amount: amt, waiting, stage, floor, alert, active, steady: even, glow } = live.current;
      const stops = PALETTES[waiting ? 'amber' : live.current.palette];
      if (rg) {
        drawRidge(rg, stops);
        return;
      }
      const topStops = alert ? PALETTES.amber : stops;
      const onAxisNow = !live.current.band && !!live.current.axis;
      const now = performance.now();
      // The stage's drift has its own clock (it does not jump after a rest); a turn at work quickens it.
      if (stage && !reduced) phase += Math.min(0.25, (now - (lastDraw || now)) / 1000) * (active ? 2.1 : 1);
      lastDraw = now;
      // Waiting stills the drift where it is.
      const t = reduced || waiting ? 0 : stage ? phase : (now - t0) / 1000;
      // The stage breathes: the whole light swells and eases, slowly.
      const breath = stage && !reduced ? 1 + 0.07 * Math.sin(phase * 0.8) : 1;
      const hasHigh = !!stage && high.length === cols * rows;
      const data = img.data;
      // (cook r16: the clock's turn of every cell's phase, `fillPhase`)
      if (phKey !== `${stage ? 9 : 12}|${!!(live.current.band || live.current.axis)}|${cols}|${rows}`) fillPhase();
      const turnC = Math.cos(t * 0.3);
      const turnS = Math.sin(t * 0.3);
      const aspect = rows / Math.max(1, cols);
      let wave = 0;
      let waveR = 0;
      let swell = 1;
      let kind: BeatKind | null = null;
      let bx = 0.5;
      let by = 1;
      if (beat) {
        const life = LIFE[beat.kind];
        const age = (now - beat.at) / 1000;
        if (age > life) {
          beat = null;
          // A chat's beat lit rows its drift does not draw: cleared, then the whole image goes once.
          if (!stage) {
            data.fill(0);
            whole = true;
          }
        }
        else {
          kind = beat.kind;
          bx = beat.nx;
          by = beat.ny;
          const k = age / life;
          if (kind === 'send') {
            waveR = age * 1.45;
            wave = (1 - k) * 0.7;
          } else if (kind === 'pulse') {
            waveR = age * 1.2;
            wave = (1 - k) * 0.45;
          } else if (kind === 'done') {
            // A ring closes in on the point, then the light exhales.
            waveR = Math.max(0, 0.9 - age * 1.25);
            wave = k < 0.6 ? 0.5 * Math.sin((k / 0.6) * Math.PI * 0.5 + 0.2) : 0;
            swell = 1 + (k > 0.55 ? 0.35 * Math.sin(((k - 0.55) / 0.45) * Math.PI) : 0);
          } else if (kind === 'open') {
            swell = 0.35 + 0.65 * (1 - (1 - k) ** 3);
          } else if (kind === 'fail') {
            // The light dips at once and comes back slowly (the desktop's `fail`): no wave, no colour.
            swell = k < 0.18 ? 1 - 0.75 * (k / 0.18) : 0.25 + 0.75 * (1 - (1 - (k - 0.18) / 0.82) ** 2);
          }
        }
      }
      // cook r17: the warm draw: a send's wave too weak to move a cell, its ring over the light's rows
      if (warm && !kind) {
        kind = 'send';
        waveR = WARM_RING;
        wave = WARM_WAVE;
      }
      // A chat's beat may reach any row; otherwise only the rows the light reaches.
      const all = !!wave && !stage && !(live.current.band && !BEAT_OVER_WORDS);
      // cook r16: where a chat's wave can still move a cell (its crest within 4 widths, the send's trough too)
      const ringIn = waveR - (kind === 'send' ? 0.29 : 0.22);
      const ringOut = waveR + 0.22;
      // How many rows the band's ink takes to come in (0: no band).
      // (over 20 px at the most: a longer rise left half-faded lines standing over the bar)
      const inkRise = inkRows(live.current.band, CELL);
      // Where the light thins out no cell is lit (a band's tail is longer: more of it is tint alone).
      const tail = !glow ? 0 : live.current.band ? 0.1 : 0.045;
      // The bar's top row (the free cells' origin) and the row the band's own cells start in: cook r13, `cells` px over the
      // bar, so the light passes behind the glass and stands a little over it (not while the foot holds rows over the bar:
      // no cell behind the queue tray's words, review r08 #3).
      const barRow = live.current.band ? cutRow + Math.round(live.current.band.rise / CELL) : 0;
      const cellsUp = live.current.band?.cells && footOver <= 0 ? rimReach(live.current.band.cells, freeEnd) : 0;
      rimDrawn = Math.round(cellsUp / CELL);
      const cellRow = live.current.band ? cutRow + Math.round((live.current.band.rise - cellsUp) / CELL) : 0;
      const riseUp = live.current.band?.rise ?? 0;
      const clearIn = CLEAR_RAMP / CELL;
      const dissolve = !!live.current.band || live.current.fine;
      // r08: how far over the foot's first row the free cells reach now (CSS px; 0: none), and from how far over the bar
      const freeTop = freeWander.length ? freeReach(freePx - freeFloor, box.height, liftNow) : 0;
      // review r08 #7: their rows are drawn only while they reach somewhere, and once more as they go (to clear them)
      const freeRow = freeTop > 0 ? Math.max(0, Math.floor(barRow - (freeFloor + freeTop) / CELL) - 1) : cutRow;
      // cook r13: the light's top at a column (px over the bar's top edge): the band's own cells, or the free cells where
      // they reach higher. A cell over the bar is drawn at `featherGain` of its colour by how far up it stands.
      // (the free cells' top where they can still stand, `freeVisible`: their highest cells are the dimmest)
      const freeVis = freeTop > 0 ? freeVisible(liftNow) : 0;
      const topAt = (x: number) => Math.max(cellsUp * (hillCols.length ? rimHill(hillCols[x]) : 1), freeTop > 0 ? freeFloor + freeTop * freeWander[x] * freeVis : 0);
      const gainAt = (x: number, y: number) => {
        const up = (barRow - y - 0.5) * CELL;
        const top = up > 0 ? topAt(x) : 0;
        return top > 0 ? featherGain(Math.min(1, up / top)) : 1;
      };
      const freeFromNow = Math.min(freeRow, freeDrawn, cutRow);
      freeDrawn = freeRow;
      const every: [number, number][] = all ? [[0, rows]] : freeFromNow < cutRow && !(lit.length && lit[0][0] <= freeFromNow) ? [[freeFromNow, cutRow], ...lit] : lit;
      // (cook r17: one half of them for a send's first draw)
      const drawn = part ? halfRows(every, part) : every;
      for (const [y0, y1] of drawn)
      for (let y = y0; y < y1; y++) {
        const ny = y / rows;
        // Above the bar a chat's light never shows (the bar lies over the conversation, 2.21). A beat
        // passes there once (2.22: under the glass alone it read as a glow nobody saw at hand size): the
        // crest from the send key rising behind the conversation, the ring closing in on the bar, a pulse;
        // its own cells only, sparse, in the palette's deepest step, thinning as it rises, gone with it.
        if (!stage && y < cutRow) {
          // r08: the free ink over the bar: the band's sparse cells rise into it (lib/band.ts `freeCell`)
          if (freeTop > 0 && live.current.band) {
            const up = (barRow - y - 0.5) * CELL - freeFloor;
            const tint = stops[0];
            for (let x = 0, i = y * cols; x < cols; x++, i++) {
              const reachX = freeTop * freeWander[x];
              const kf = up >= 0 && up < reachX ? freeCell(up, reachX, liftNow, sideCells[i] * (0.55 + 0.9 * flow[i]) * (0.8 + 0.4 * (frS[i] * turnC - frC[i] * turnS)), ridgeThreshold(x, y)) : 0;
              if (!kf) {
                // cook r13: the free ink's own glow under its cells (lib/band.ts `freeTint`), dithered per cell
                const a = freeTint(up + freeFloor, reachX + freeFloor, liftNow, riseUp) * tintCols[x] * 255 + BAYER[(y & 3) * 4 + (x & 3)] - 0.5;
                if (a < 1) {
                  data[i * 4 + 3] = 0;
                  continue;
                }
                data[i * 4] = tint[0];
                data[i * 4 + 1] = tint[1];
                data[i * 4 + 2] = tint[2];
                data[i * 4 + 3] = a;
                continue;
              }
              const c = stops[kf - 1];
              const g = gainAt(x, y);
              data[i * 4] = INK[0] + (c[0] - INK[0]) * g;
              data[i * 4 + 1] = INK[1] + (c[1] - INK[1]) * g;
              data[i * 4 + 2] = INK[2] + (c[2] - INK[2]) * g;
              data[i * 4 + 3] = 255;
            }
            continue;
          }
          // (r06: over a band's conversation no beat cell at all, lib/haze.ts BEAT_OVER_WORDS)
          if (!wave || (live.current.band && !BEAT_OVER_WORDS)) {
            for (let x = 0, i = y * cols; x < cols; x++, i++) data[i * 4 + 3] = 0;
            continue;
          }
          const low = kind === 'pulse' ? 1 - ny * 0.6 : Math.max(0, (ny - 0.35) / 0.65);
          const dy = (ny - by) * aspect;
          for (let x = 0, i = y * cols; x < cols; x++, i++) {
            const dx = x / cols - bx;
            const crest = Math.exp(-(((Math.sqrt(dx * dx + dy * dy) - waveR) / 0.05) ** 2));
            // r05: within the band's reach (no cell of a beat in the side margins beside the words either)
            const kb = beatCell(crest, wave, low, sideCols.length ? sideCols[x] : 1, BAYER[(y & 3) * 4 + (x & 3)]);
            if (!kb) {
              data[i * 4 + 3] = 0;
              continue;
            }
            const c = stops[kb - 1];
            data[i * 4] = c[0];
            data[i * 4 + 1] = c[1];
            data[i * 4 + 2] = c[2];
            data[i * 4 + 3] = 255;
          }
          continue;
        }
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          const b0 = base[i];
          let b = b0;
          const h = hasHigh ? high[i] : 0;
          const bay = BAYER[(y & 3) * 4 + (x & 3)];
          // r07: a band's and the welcome's cells dissolve on the R2 threshold (lib/ridge.ts): the ordered one lit
          // their sparsest cells on a lattice, shelves and towers along the axes where the light thins
          const thr = dissolve ? ridgeThreshold(x, y) : bay;
          // Too dark to light this cell whatever the streaks do: nothing to work out (most of the page).
          // (On the stage a wave only moves the light that is there, so this holds during a beat too.)
          const lightAt = b * amt + h;
          let k = 0;
          let top = false;
          // cook r16: a chat's wave is worked out only near its ring (`ringIn` to `ringOut`); further off its crest and
          // trough are under a ten millionth, so the cell is drawn as with no wave (and may be skipped as too dark)
          const nx = x / cols;
          let d = 0;
          let waveHere = wave;
          if (wave) {
            const dx = nx - bx;
            const dy = (ny - by) * aspect;
            d = Math.sqrt(dx * dx + dy * dy);
            if (!stage && (d < ringIn || d > ringOut)) waveHere = 0;
          }
          if (!((!waveHere || stage) && (lightAt + floor) * (waveHere ? 7.5 : 4.8) + thr < 1)) {
            // r07: a band's currents are mirrored about the middle, so its two sides match (the pane hides the seam)
            // (the stage's streaks are softer: it is looked at, not only glimpsed under a list)
            // Slow currents, as the desktop's field: diagonal bands bent by the grain, thin where the grain is
            // low (2.18; the old two crossed sines read as stripes on a blob).
            // (cook r16: sin(phase - t * 0.3) from the cell's own phase, `fillPhase`, turned by the clock)
            const g = flow[i];
            // (never under 0: float sines may turn a hair past -1, and the root of a negative is NaN)
            const band = Math.max(0, 0.5 + 0.5 * (phS[i] * turnC - phC[i] * turnS));
            const streak = even + (1 - even) * (0.1 + 0.9 * band * band * Math.sqrt(band)) * (0.4 + 1.15 * g);
            // The horizon leads here: its palette (amber while something waits on you).
            top = h > b * amt;
            b = lightAt * streak * swell * breath + floor * (0.35 + streak);
            if (waveHere) {
              const crest = Math.exp(-(((d - waveR) / 0.055) ** 2));
              // A trough just inside the crest: the pattern seems to bend as it passes.
              const trough = kind === 'send' ? Math.exp(-(((d - waveR + 0.09) / 0.05) ** 2)) * 0.45 : 0;
              // Low on the screen it is strong; it thins as it rises (never over what you read).
              // On the stage a beat is seen wherever it happens (the page is cards over the field), a little softer.
              const low = stage ? 0.78 : kind === 'pulse' ? 1 - ny * 0.6 : Math.max(0, (ny - 0.4) / 0.6);
              b += (crest - trough) * wave * (stage ? lightAt * 1.7 : 0.25 + base[i]) * low * low;
            }
            // With an underlight the far tail is the tint alone: no lonely cells, no dotted rows where the light ends.
            // r05: in a band the tail follows the side fade, so the cells thin out evenly across it (with the full
            // tail they stopped within some 30 px: a block of cells with straight sides)
            // Under a list on the ink no cell stands above its lowest row; below, they come in by density (its edge wanders as the band's top).
            const gate = clearRow ? Math.min(1, Math.max(0, (y - clearRow - (topOff.length ? topOff[x] : 0)) / clearIn)) : 1;
            const level = Math.max(0, b * (paneK.length ? paneK[i] : 1) - (sideCells.length ? tail * sideCells[i] : tail)) * 3 * gate + thr - 0.5;
            // r05: a band's light lights no cell above the bar's top edge (over the words it is ink and tint alone);
            // a beat's crest passes there with its own cells, as over the conversation above (review r05: its ring
            // was cut for the 56 px over the bar).
            const beatHere =
              wave && BEAT_OVER_WORDS && y < cellRow + (topOff.length ? topOff[x] : 0)
                ? beatCell(Math.exp(-(((d - waveR) / 0.05) ** 2)), wave, kind === 'pulse' ? 1 - ny * 0.6 : Math.max(0, (ny - 0.35) / 0.65), sideCols.length ? sideCols[x] : 1, bay)
                : 0;
            k = top && stage && stage.cells === false ? 0 : bandCell(y, cellRow + (topOff.length ? topOff[x] : 0), level, beatHere);
          }
          // r08: over the bar's top edge, where the band lights no cell of its own, the free cells go on down to it.
          // cook r13: and on beside and behind the pane at their fullest while no row stands over the bar, so their
          // density meets the band's under the pane with no step at the bar's top (on a tablet the margins beside
          // the pane stood sparser than the free ink over it, along a straight line)
          const upBar = (barRow - y - 0.5) * CELL;
          if (k <= 0 && freeTop > 0 && (upBar >= freeFloor || (freeFloor <= 0 && upBar < 0))) {
            const up = Math.max(0, upBar - freeFloor);
            k = freeCell(up, freeTop * freeWander[x], liftNow, sideCells[i] * paneK[i] * (0.55 + 0.9 * flow[i]) * (0.8 + 0.4 * (frS[i] * turnC - frC[i] * turnS)), thr);
          }
          // cook r13: the light's own cells rising over the bar (lib/band.ts `rimCell`) where its band lit none, and
          // under the bar's top at their fullest, for the same reason
          if (k <= 0 && cellsUp > 0 && y >= cellRow) k = rimCell(upBar, cellsUp * rimHill(hillCols[x]), sideCells[i] * paneK[i] * (0.55 + 0.9 * flow[i]), thr);
          if (k <= 0) {
            // No cell here (too dark, or between the streaks): the underlight alone. The same light before its
            // currents, as a tint of the deepest step (dithered per cell: no rings at 8 bits). In a band the
            // ground under it is the page's ink, coming in over the first rows, so what scrolls there goes into
            // ink and the bar stands on the lit ground alone. (Written out here: no closure per cell.)
            const under = underlight(lightAt, glow, swell * breath);
            const ink = bandInk(y, cutRow, inkRise);
            const cover = groundCover(ink, under);
            const a = cover * 255 + bay - 0.5;
            if (a < 1) {
              data[i * 4 + 3] = 0;
              continue;
            }
            const tint = (hasHigh && h > b0 * amt ? topStops : stops)[0];
            // The ink is the haze's own ground where a haze lies behind (no edge where the two meet); with none
            // (home) the ground under the ink is the underlight, so the dock floats on lit ground (review r05).
            // (cook r13: and a glow over the bar in the ink, lib/band.ts `barGlow`: light over the glass where no cell may
            // stand; not while the foot holds rows over the bar, whose words keep the plain ink behind them)
            // (cook r14: the tint falls to ink with the cells before the keys or the screen's foot, `footK`)
            const mix = (groundMix(ink, under, hz.length ? hz[i] : null) + (hz.length && footOver <= 0 ? barGlow((barRow - y - 0.5) * CELL, riseUp) * tintCols[x] * ink : 0)) * (footK.length ? footK[y] : 1);
            data[i * 4] = INK[0] + (tint[0] - INK[0]) * mix + bay - 0.5;
            data[i * 4 + 1] = INK[1] + (tint[1] - INK[1]) * mix + bay - 0.5;
            data[i * 4 + 2] = INK[2] + (tint[2] - INK[2]) * mix + bay - 0.5;
            data[i * 4 + 3] = a;
            continue;
          }
          // (cook r16: on an `axis` screen no cell takes the palette's top step, near ivory: `AXIS_TOP_STEP`)
          if (onAxisNow && k > AXIS_TOP_STEP) k = AXIS_TOP_STEP;
          const c = (top ? topStops : stops)[k - 1];
          // (cook r13: over the bar the light's cells dim as they rise: its top is feathered, never a row of loose cells)
          // (cook r14: and before the edge the canvas ends on, lib/band.ts `footGain`)
          const g = (y < barRow && !stage ? gainAt(x, y) : 1) * (footK.length ? footGain(footK[y]) : 1);
          data[i * 4] = INK[0] + (c[0] - INK[0]) * g;
          data[i * 4 + 1] = INK[1] + (c[1] - INK[1]) * g;
          data[i * 4 + 2] = INK[2] + (c[2] - INK[2]) * g;
          data[i * 4 + 3] = 255;
        }
      }
      // (cook r17: a warm draw shows nothing: the canvas keeps the frame it has, and a whole image still owed stays owed)
      if (warm) return;
      if ((whole || all) && !part) ctx.putImageData(img, 0, 0);
      else for (const [y0, y1] of drawn) ctx.putImageData(img, 0, 0, 0, y0, cols, y1 - y0);
      if (part !== 1) whole = false;
    };

    // The ridge (`ridge`): every lit row from the still rule, a list's clearance laid over it (`clear`).
    const drawRidge = (r: RidgeImage, stops: [RGB, RGB, RGB]) => {
      if (!img) return;
      const data = img.data;
      const clearIn = CLEAR_RAMP / CELL;
      const tint = stops[0];
      for (const [y0, y1] of lit)
        for (let y = y0; y < y1; y++)
          for (let x = 0; x < cols; x++) {
            const i = y * cols + x;
            const bay = BAYER[(y & 3) * 4 + (x & 3)];
            const gate = clearRow ? Math.min(1, Math.max(0, (y - clearRow) / clearIn)) : 1;
            const k = ridgeStep(r.density[i] * gate, r.bright[i] * gate, ridgeThreshold(x + r.ox, y + r.oy));
            if (k) {
              const c = stops[k - 1];
              data[i * 4] = c[0];
              data[i * 4 + 1] = c[1];
              data[i * 4 + 2] = c[2];
              data[i * 4 + 3] = 255;
              continue;
            }
            const a = r.tint[i] * 255 + bay - 0.5;
            if (a < 1) {
              data[i * 4 + 3] = 0;
              continue;
            }
            data[i * 4] = tint[0];
            data[i * 4 + 1] = tint[1];
            data[i * 4 + 2] = tint[2];
            data[i * 4 + 3] = a;
          }
      ctx.putImageData(img, 0, 0);
      whole = false;
    };

    // A stage with no row its light reaches (home over a list: its light lives at the foot) has nothing
    // to draw: no drift, no wake, no beat (review r04, minor: it woke for 8 s after every touch).
    const dark = () => !!live.current.stage && lit.length === 0;
    const loop = () => {
      raf = 0;
      // Off screen nothing is drawn (lib/screen.ts: the page may be held visible there while a chat works).
      if (!onScreen()) return;
      stepLift(performance.now());
      // Covered by another screen: nothing is drawn and no frame is asked for (review r06 #1). A beat under way ends
      // here; showing again draws the whole frame (the effect on `hidden` kicks).
      if (live.current.hidden) {
        if (beat && !live.current.stage) img?.data.fill(0);
        beat = null;
        whole = true;
        return;
      }
      if (paneDirty) {
        fillPane();
        whole = true;
      }
      const onStage = !!live.current.stage;
      const host = canvas.parentElement;
      // The stage holds its frame while the page under it scrolls, a finger is down or the keyboard is
      // up (those have the frames); a beat is drawn at the field's own rate (`FIELD_FRAME_MS`).
      const held = onStage && !beat && (touching || !!host?.hasAttribute('data-moving') || !!host?.querySelector('.home-dock[data-focus]'));
      // cook r14: no more often than every `FIELD_FRAME_MS` (the whole image and an urgent draw go at once); a frame
      // that is not due yet asks for the next one, so nothing asked for is lost
      const at = performance.now();
      // (cook r17: the second half of a send's first draw, the frame after the first)
      if (splitNext) {
        splitNext = false;
        part = whole ? 0 : 2;
        draw();
        part = 0;
        drawnAt = at;
        urgent = false;
        raf = requestAnimationFrame(loop);
        return;
      }
      // cook r15: the press. A send's first frames belong to the key's give, the words' dissolve and the card: the
      // field's first draw of the beat (20 to 23 ms, the band and the free ink whole) fell into the frame of the press
      // and made the one frame gap left there (58 ms at 120 Hz). It waits `SEND_HOLD_MS`; the wave is 1.15 s long and
      // starts at nothing, so it loses no frame anyone sees. (Drawing on every frame there instead, 8 to 12 ms a draw,
      // gave two gaps of 50 ms at 120 Hz.)
      const due = whole || urgent || (at - drawnAt >= FIELD_FRAME_MS - 1 && !(beat && beat.kind === 'send' && at - beat.at < SEND_HOLD_MS));
      if (!due) {
        raf = requestAnimationFrame(loop);
        return;
      }
      // cook r17: a send's first draw goes as two halves in two frames (lib/field-press.ts `halfRows`): it is the
      // one draw that falls among the press's own frames, and the engine may meet the wave's branch cold there
      if (beat && beat.kind === 'send' && splitFor !== beat && !whole && !urgent) {
        splitFor = beat;
        splitNext = true;
        part = 1;
        draw();
        part = 0;
        raf = requestAnimationFrame(loop);
        return;
      }
      if (!held || whole) {
        draw();
        drawnAt = at;
        urgent = false;
      }
      if (beat || liftNow !== (live.current.lift ? 1 : 0)) {
        raf = requestAnimationFrame(loop);
        return;
      }
      const awake = onStage && performance.now() < awakeUntil;
      if ((live.current.active || awake) && !live.current.waiting && !live.current.hidden && !reduced && !saver() && !dark())
        timer = window.setTimeout(
          () => {
            timer = 0;
            raf = requestAnimationFrame(loop);
          },
          onStage ? 160 : 125,
        );
    };
    const kick = () => {
      clearTimeout(timer);
      timer = 0;
      if (!raf) raf = requestAnimationFrame(loop);
    };
    api.current = {
      kick,
      lift: () => {
        liftFrom = liftNow;
        liftAt = performance.now();
        kick();
      },
      reshape: () => {
        shape();
        kick();
      },
    };

    resize();
    draw();
    // Its first report is the size just drawn (a second shaping and drawing in the chat's opening task): only a new size draws again.
    const ro = new ResizeObserver(() => {
      const r = canvas.getBoundingClientRect();
      if (cellNow() === CELL && Math.ceil(r.width / CELL) === cols && Math.ceil(r.height / CELL) === rows) {
        box = { left: r.left, top: r.top, width: Math.max(1, r.width), height: Math.max(1, r.height) };
        return;
      }
      resize();
      draw();
    });
    ro.observe(canvas);
    // The bar grows (a second line, its chips) or shrinks: the light's top edge follows it.
    const bar = barOf();
    const barRo = bar
      ? new ResizeObserver(() => {
          if (cutOf() !== cutRow) {
            shape();
            kick();
          }
        })
      : null;
    if (bar) barRo!.observe(bar);
    // cook r14: an `axis` screen's controls come, go and change (pairing's steps): the calm follows their top edge
    const axisBox = axisEl();
    const axisRo = axisBox
      ? new ResizeObserver(() => {
          if (axisOf() !== axisTop) {
            shape();
            kick();
          }
        })
      : null;
    const axisMo = axisBox ? new MutationObserver(() => axisOf() !== axisTop && (shape(), kick())) : null;
    if (axisBox) {
      axisRo!.observe(axisBox);
      axisMo!.observe(axisBox, { childList: true, subtree: true });
    }
    // A list on the ink: its rows come and go (a skeleton, the files, a diff's chunks) and change size.
    const list = roomEl();
    const reclear = () => {
      const r = clearOf();
      // r08: the ridge follows the free ink under the content (a new shape, one still frame)
      if (live.current.ridge && roomOf() !== roomFree) {
        shape();
        kick();
        return;
      }
      if (r === clearRow) return;
      clearRow = r;
      kick();
    };
    const listRo = list ? new ResizeObserver(reclear) : null;
    const watchList = () => {
      if (!list || !listRo) return;
      listRo.disconnect();
      listRo.observe(list);
      for (const c of Array.from(list.children)) listRo.observe(c);
    };
    watchList();
    const listMo = list
      ? new MutationObserver(() => {
          watchList();
          reclear();
        })
      : null;
    if (list) listMo!.observe(list, { childList: true });
    // r08: the free ink over the bar follows the conversation: read where the layout is already made (an observer's
    // callback), drawn in that frame, so a line that arrives never has a cell under it.
    // cook r15: less free ink (a line arrived) needs no whole draw in that frame. Only the rows the cells may no longer
    // reach are cleared at once (a millisecond); what is left of them thins to its new shape with the field's next frame.
    // The whole draw (20 ms: the band and the free ink) fell twice into the frame of a send's press, where the card
    // arrives: the 42 to 58 ms frame gap there. False where it cannot be done so (the caller draws as before).
    const cutFree = (): boolean => {
      const band = live.current.band;
      if (!band || !img || !ctx || !freeWander.length) return false;
      const barRow = cutRow + Math.round(band.rise / CELL);
      const top = freeReach(freePx - freeFloor, box.height, liftNow);
      const row = Math.min(cutRow, top > 0 ? Math.max(0, Math.floor(barRow - (freeFloor + top) / CELL) - 1) : cutRow);
      const from = Math.min(freeDrawn, cutRow);
      if (row <= from) return true;
      const d = img.data;
      for (let i = from * cols * 4 + 3, end = row * cols * 4; i < end; i += 4) d[i] = 0;
      ctx.putImageData(img, 0, 0, 0, from, cols, row - from);
      return true;
    };
    const refree = () => {
      // (the foot moved with its size, as when the system's insets change: the band follows it first)
      if (cutOf() !== cutRow) {
        shape();
        kick();
        return;
      }
      const floor = freeFloor;
      const f = freeOf();
      if (f === freePx && floor === freeFloor && rimRows() === rimDrawn) return;
      // cook r14: only less free ink is drawn in this frame (a line arrived: no cell may stand under it); more of it
      // (the content went up or away) waits for the field's next frame
      const less = f < freePx || floor !== freeFloor || rimRows() < rimDrawn;
      const only = f < freePx && floor === freeFloor && rimRows() >= rimDrawn;
      freePx = f;
      if (live.current.hidden) return;
      if (!less || (only && cutFree())) return kick();
      draw();
      drawnAt = performance.now();
    };
    const freeRo = live.current.free ? new ResizeObserver(refree) : null;
    // The content's end moves with the scroll: only near the conversation's end is there free ink to follow (one
    // frame's draw, asked once per frame; nothing while the end is under the bar).
    const onFreeScroll = () => {
      const floor = freeFloor;
      const f = freeOf();
      if (f === freePx && floor === freeFloor && rimRows() === rimDrawn) return;
      const only = f < freePx && floor === freeFloor && rimRows() >= rimDrawn;
      const less = f < freePx || floor !== freeFloor || rimRows() < rimDrawn;
      freePx = f;
      if (less && !(only && !live.current.hidden && cutFree())) urgent = true;
      kick();
    };
    // review r08 #2: the canvas's glide with the keyboard ended: the free ink is read once more where it stands now
    // (during the glide it was worked out against the higher place: fewer cells, never over the words)
    const onGlideEnd = (e: TransitionEvent) => {
      if (e.target === canvas && e.propertyName === 'translate') refree();
    };
    if (live.current.free) canvas.addEventListener('transitionend', onGlideEnd);
    // The conversation mounts after the field (a chat that is still read): its end is looked for when the screen's
    // own children change, and watched from then on.
    const hookFree = () => {
      const el = freeEl();
      // the foot that holds the bar: the bar's ancestor that is the screen's own child
      let foot = barOf();
      while (foot && foot.parentElement !== canvas.parentElement) foot = foot.parentElement;
      if (el === freeAt && foot === freeFoot) return;
      freeRo?.disconnect();
      freeSc?.removeEventListener('scroll', onFreeScroll);
      freeAt = el;
      freeFoot = el ? foot : null;
      freeSc = el?.closest<HTMLElement>('[data-head-scroller]') ?? null;
      if (el?.parentElement) freeRo?.observe(el.parentElement);
      if (freeFoot) freeRo?.observe(freeFoot);
      if (freeSc) {
        freeRo?.observe(freeSc);
        freeSc.addEventListener('scroll', onFreeScroll, { passive: true });
      }
      refree();
    };
    const freeMo = live.current.free && canvas.parentElement ? new MutationObserver(hookFree) : null;
    if (canvas.parentElement) freeMo?.observe(canvas.parentElement, { childList: true });
    hookFree();
    const onBeat = (b: Beat) => {
      if (reduced || live.current.hidden || saver() || dark() || rg) return;
      const r = canvas.getBoundingClientRect();
      box = { left: r.left, top: r.top, width: Math.max(1, r.width), height: Math.max(1, r.height) };
      const nx = b.x === undefined ? 0.5 : (b.x - box.left) / box.width;
      const ny = b.y === undefined ? (b.kind === 'pulse' ? 0 : 1) : (b.y - box.top) / box.height;
      beat = { ...b, nx, ny };
      kick();
    };
    beats.add(onBeat);
    // cook r17: drawn ahead (lib/field-press.ts). The wave's branch of the draw is run before a send needs it: a while
    // after the field is there and again once the person types (a send is near), each draw in idle time of its own,
    // never while a beat runs, a frame is owed or the field is covered. Nothing is put on the canvas.
    let warmTimer = 0;
    let warmIdle = 0;
    let warmMs: number[] = [];
    const idle = (fn: () => void) =>
      typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(fn, { timeout: 1200 }) : window.setTimeout(fn, 60);
    const unIdle = (id: number) => (typeof window.cancelIdleCallback === 'function' ? window.cancelIdleCallback(id) : window.clearTimeout(id));
    const warmOnce = () => {
      warmIdle = 0;
      if (!img || rg || reduced || saver() || dark() || live.current.hidden || !onScreen()) return;
      // (busy: a beat, or a frame asked for; the next arming tries again)
      if (beat || raf) return;
      const t = performance.now();
      warm = true;
      drawNow();
      warm = false;
      warmMs.push(performance.now() - t);
      if (!warmDone(warmMs)) warmIdle = idle(warmOnce);
    };
    const armWarm = (after: number) => {
      if (warmTimer || warmIdle) return;
      warmTimer = window.setTimeout(() => {
        warmTimer = 0;
        warmMs = [];
        warmIdle = idle(warmOnce);
      }, after);
    };
    armWarm(WARM_AFTER_MS);
    // (the first letter of a message: at most once per two seconds)
    let typedAt = -1e9;
    const onTyped = () => {
      const now = performance.now();
      if (now - typedAt < 2000) return;
      typedAt = now;
      armWarm(120);
    };
    document.addEventListener('input', onTyped, { capture: true, passive: true });
    const onWake = () => {
      if (!live.current.stage || live.current.hidden || reduced || dark()) return;
      const resting = !timer && !raf;
      awakeUntil = performance.now() + AWAKE_MS;
      if (resting) kick();
    };
    wakes.add(onWake);
    // A finger on the stage's screen: the drift waits until it lifts.
    const host = live.current.stage ? canvas.parentElement : null;
    const onDown = () => (touching = true);
    const onUp = () => (touching = false);
    host?.addEventListener('pointerdown', onDown, { passive: true });
    host?.addEventListener('pointerup', onUp, { passive: true });
    host?.addEventListener('pointercancel', onUp, { passive: true });
    if (live.current.stage) awakeUntil = performance.now() + AWAKE_MS;
    const offScreen = onScreenChange((on) => on && kick());
    // The keyboard came or went: a band's cells under and beside the pane follow (lib/band.ts `paneCells`). Only
    // that share is worked out again (review r07 #9: the whole shape, twice over every cell with its noise, was a
    // long task in the keyboard's first frame), and for a covered field (home's, under a chat) not until it shows.
    const offKb = live.current.band
      ? onKeyboard((l) => {
          freePx = freeOf();
          if ((l > 0) === kbUp) {
            if (live.current.free) kick();
            return;
          }
          if (live.current.hidden) {
            paneDirty = true;
            return;
          }
          fillPane();
          whole = true;
          kick();
        })
      : () => {};
    // cook r14: the system's insets arrived or changed: the bar moved without changing size (seen on the emulator: the
    // band, shaped before them, stood 24 px under its bar, and a list's last row was read over the cells). Looked at in
    // the next frame, where the layout is made anyway; only a bar that moved shapes again.
    let edgeRaf = 0;
    const offEdges = live.current.under
      ? onEdges(() => {
          if (edgeRaf) return;
          edgeRaf = requestAnimationFrame(() => {
            edgeRaf = 0;
            if (cutOf() === cutRow) return;
            shape();
            kick();
          });
        })
      : () => {};
    // The saver switched on: a beat under way ends on the still frame; switched off: the drift resumes.
    const offSaver = onSaver((on) => {
      if (on && beat) {
        beat = null;
        img?.data.fill(0);
        whole = true;
      }
      kick();
    });
    return () => {
      offSaver();
      offEdges();
      cancelAnimationFrame(edgeRaf);
      offKb();
      ro.disconnect();
      barRo?.disconnect();
      axisRo?.disconnect();
      axisMo?.disconnect();
      listRo?.disconnect();
      listMo?.disconnect();
      freeRo?.disconnect();
      freeMo?.disconnect();
      freeSc?.removeEventListener('scroll', onFreeScroll);
      canvas.removeEventListener('transitionend', onGlideEnd);
      beats.delete(onBeat);
      document.removeEventListener('input', onTyped, { capture: true });
      clearTimeout(warmTimer);
      if (warmIdle) unIdle(warmIdle);
      wakes.delete(onWake);
      host?.removeEventListener('pointerdown', onDown);
      host?.removeEventListener('pointerup', onUp);
      host?.removeEventListener('pointercancel', onUp);
      offScreen();
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      api.current = null;
    };
  }, []);

  useEffect(() => {
    api.current?.kick();
  }, [palette, amount, active, hidden, waiting, floor, alert, glow]);
  useEffect(() => {
    api.current?.reshape();
  }, [focusX, focusY, spread, stageKey, band?.rise]);
  useEffect(() => {
    api.current?.lift();
  }, [lift]);

  return <canvas ref={ref} className={`field ${className ?? ''}`} aria-hidden />;
}

/**
 * The haze (r05 of the design run): a low, even light of the agent's colour behind the conversation, rising a
 * little from the foot (lib/haze.ts), so the prompt bar never floats over a black void and the band over the
 * conversation (`Field` with `band.haze`) has no top edge: the band's ink is this haze's own ground. Tint
 * alone, no cell, out of the margins; dithered per cell (no rings at 8 bits). One still frame: drawn when its
 * size, its bar's width, its palette or waiting changes, never per frame.
 */
export function Haze({ palette, waiting = false, hidden = false, lift = false, under, className }: { palette: Palette; waiting?: boolean; hidden?: boolean; lift?: boolean; under?: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ palette, waiting, hidden, under, lift });
  live.current = { palette, waiting, hidden, under, lift };
  const api = useRef<(() => void) | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d', { alpha: true });
    if (!canvas || !ctx) return;
    const CELL = 2;
    let key = '';
    let raf = 0;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let liftNow = live.current.lift ? 1 : 0;
    let liftFrom = liftNow;
    let liftAt = -1e9;
    // The canvas and its image are kept: made again only for a new size (review r06 #5: every frame of the lift's
    // ease made a new canvas bitmap and a full-screen image). A frame writes the haze's rows only, from the higher of
    // its last top and its new one (the rows it left are cleared), and puts just those.
    let cols = 0;
    let rows = 0;
    let img: ImageData | null = null;
    let sides = new Float32Array(0);
    let drawnTop = 0;
    const draw = () => {
      raf = 0;
      if (live.current.hidden) return;
      const liftTo = live.current.lift ? 1 : 0;
      if (liftNow !== liftTo) {
        const t = (performance.now() - liftAt) / LIFT_MS;
        liftNow = reduced || saver() || !onScreen() || t >= 1 ? liftTo : liftFrom + (liftTo - liftFrom) * easeLift(t);
        if (liftNow !== liftTo) raf = requestAnimationFrame(draw);
      }
      const r = canvas.getBoundingClientRect();
      const width = Math.max(1, r.width);
      const height = Math.max(1, r.height);
      const tint = PALETTES[live.current.waiting ? 'amber' : live.current.palette][0];
      const c = Math.ceil(width / CELL);
      const rw = Math.ceil(height / CELL);
      const k = `${c}|${rw}|${tint.join()}|${liftNow}`;
      if (k === key) return;
      key = k;
      if (!img || c !== cols || rw !== rows) {
        cols = c;
        rows = rw;
        canvas.width = cols;
        canvas.height = rows;
        img = ctx.createImageData(cols, rows);
        sides = Float32Array.from({ length: cols }, (_, x) => acrossTint((x + 0.5) * CELL, width));
        drawnTop = rows;
      }
      const d = img.data;
      const rise = hazeRise(height, width) + liftNow * (hazeRiseUp(height, width) - hazeRise(height, width));
      const top = Math.max(0, Math.min(rows, Math.floor(rows - rise / CELL - 1)));
      const from = Math.min(top, drawnTop);
      d.fill(0, from * cols * 4, top * cols * 4);
      for (let y = top; y < rows; y++) {
        // (the haze is the same up a row whatever the side: its height once, times each column's share)
        const row = hazeAt((rows - y - 0.5) * CELL, height, 1, liftNow, width);
        for (let x = 0; x < cols; x++) {
          const i = (y * cols + x) * 4;
          const cv = row * sides[x];
          if (cv <= 0) {
            d[i] = d[i + 1] = d[i + 2] = d[i + 3] = 0;
            continue;
          }
          const bay = BAYER[(y & 3) * 4 + (x & 3)] - 0.5;
          d[i] = INK[0] + (tint[0] - INK[0]) * cv + bay;
          d[i + 1] = INK[1] + (tint[1] - INK[1]) * cv + bay;
          d[i + 2] = INK[2] + (tint[2] - INK[2]) * cv + bay;
          d[i + 3] = 255;
        }
      }
      drawnTop = top;
      if (rows > from) ctx.putImageData(img, 0, 0, 0, from, cols, rows - from);
    };
    const ask = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };
    let liftSeen = liftNow;
    api.current = () => {
      const to = live.current.lift ? 1 : 0;
      if (to !== liftSeen) {
        liftSeen = to;
        liftFrom = liftNow;
        liftAt = performance.now();
      }
      ask();
    };
    draw();
    const ro = new ResizeObserver(ask);
    ro.observe(canvas);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
      api.current = null;
    };
  }, []);
  useEffect(() => {
    api.current?.();
  }, [palette, waiting, hidden, lift]);
  return <canvas ref={ref} className={`haze ${className ?? ''}`} aria-hidden />;
}

/** The colour of the screen a sheet rises over (a chat's agent, amber while it waits on you): a sheet's own light takes it (`SheetLight`). */
export const FieldTone = createContext<Palette | null>(null);

/**
 * r08: the field over a sheet (lib/haze.ts `sheetTint`, `sheetCells`): a strip that stands on the sheet's top edge
 * and moves with the sheet by its transform. One still frame, drawn when its size or colour changes; nothing per
 * frame, no timer. `fallback` is the colour where no screen names one.
 */
export function SheetLight({ fallback }: { fallback: Palette }) {
  const tone = useContext(FieldTone) ?? fallback;
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d', { alpha: true });
    if (!canvas || !ctx) return;
    const CELL = 2;
    const stops = PALETTES[tone];
    let key = '';
    const draw = () => {
      const width = canvas.offsetWidth;
      const height = canvas.offsetHeight;
      const cols = Math.ceil(width / CELL);
      const rows = Math.ceil(height / CELL);
      if (!cols || !rows || key === `${cols}|${rows}`) return;
      key = `${cols}|${rows}`;
      canvas.width = cols;
      canvas.height = rows;
      const img = ctx.createImageData(cols, rows);
      const d = img.data;
      // (the strip goes on under the sheet's round corners: its edge is `under` px over the strip's foot)
      const under = height - SHEET_LIGHT_UP;
      for (let y = 0; y < rows; y++) {
        const up = (rows - y - 0.5) * CELL - under;
        for (let x = 0; x < cols; x++) {
          const i = (y * cols + x) * 4;
          const px = (x + 0.5) * CELL;
          const cell = sheetCells(up, px, width) * (0.5 + noise2(px / 37 + 1.7, (y * CELL) / 29 + 4.1)) > ridgeThreshold(x, y);
          const c = stops[0];
          // (cook r13: its cells dim as they rise, so the strip's top is a feather, never a ragged row of loose cells)
          const a = cell ? 255 * featherGain(Math.max(0, up) / SHEET_CELLS_UP) : sheetTint(up, px, width) * 255 + BAYER[(y & 3) * 4 + (x & 3)] - 0.5;
          if (a < 1) continue;
          d[i] = c[0];
          d[i + 1] = c[1];
          d[i + 2] = c[2];
          d[i + 3] = a;
        }
      }
      ctx.putImageData(img, 0, 0);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [tone]);
  return <canvas ref={ref} className="sheet-light" aria-hidden />;
}
