import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ProviderId } from '@shared/protocol';
import { BACKDROP_PRESETS, DEFAULT_BACKDROP, DIRECTIONAL } from '../shared/backdrop';
import { fieldHue2, fieldPalette, fieldStrength } from '../src/art/backdrop-look';
import { ditherSteps, Field, glyphLift, GROUND_LEVELS, type DitherPalette, type Look } from '../src/art/field';
import { GROUND_PACE, GROUND_UPPER, GROUND_UPPER_WAITING, GROUND_WAITING, GROUND_WAITING_CLEAR, groundAmount, groundColumn, groundReach, READING_COLUMN } from '../src/art/ground';
import type { BackdropConfig } from '../shared/protocol';

// Body text over the chat's ground keeps 14:1 or better (CLAUDE.md, the chat's ground). Measured from the
// field itself: the ground's look as Backdrop gives it (its palette, strength, spot, column and second
// hue from the same functions), every cell under the reading column from the top of the stage down to
// the dock, as the style really draws it, laid over the sheet at the canvas's opacity, against the body
// text's ink. Dither: the cell's brightest step (the renderer rounds a cell's light up to its next level at
// most, in the steps `ditherSteps` gives: the column's tone, crisper deep in the foot (`Field.footCrisp`),
// finer where the light is faint (FAINT_STEPS), fewer while waiting (`Field.waitK`)). ASCII and Halftone:
// a glyph's ink, which any lit cell may hold (`glyphLift`, the renderer's own), at full coverage.
// The column on a roomy stage and on a narrow one (the side panel open, a tablet level and upright, a
// small window), the default and every preset at the default amount, in each agent's colour, while the
// chat works and while it waits on the person (the amber band as Backdrop gives it: fewer cells lit,
// those where nothing is read clearer, the canvas at its own opacity).

const tokens = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
const session = readFileSync(new URL('../src/features/session/session.css', import.meta.url), 'utf8');
const hex = (name: string) => {
  const m = new RegExp(`--${name}: #([0-9a-f]{6});`).exec(tokens);
  if (!m) throw new Error(`no --${name}`);
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
};
const SHEET = hex('sheet');
const TEXT = hex('text');
/** The dock at rest (session.css's stand-in for --dock-h): no line of the conversation is read under its top. */
const DOCK = Number(/var\(--dock-h, (\d+)px\)/.exec(session)?.[1]);
/** The top bar's fade over the ground (session.css `.session-ground::after`). */
const TOP = 72;

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (c: readonly number[]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (bg: readonly number[]) => (lum(TEXT) + 0.05) / (lum(bg) + 0.05);

/** A pattern's ground as Backdrop's ground branch gives it to the field (DitherField's own focus and seed). */
function groundLook(cfg: BackdropConfig, agent: ProviderId, narrow: boolean, reading: number, H: number, waiting: boolean) {
  const own = fieldPalette(cfg.colour, agent, 'ground', false);
  const palette: DitherPalette = waiting ? 'amber' : own;
  const { gain, opacity } = fieldStrength(groundAmount(cfg));
  const col = groundColumn(reading, false, narrow);
  const look: Look = {
    variant: cfg.pattern,
    palette,
    focus: [0.74, 0.68],
    gain: waiting ? gain * GROUND_WAITING : gain,
    speed: waiting ? 0 : (cfg.speed / 50) * GROUND_PACE,
    seed: 3.7,
    full: true,
    react: 0,
    spot: [cfg.focus.x, cfg.focus.y, groundReach(cfg.reach) / 100],
    angle: DIRECTIONAL.includes(cfg.pattern) ? cfg.angle : undefined,
    column: [col[0] / 2 / H, col[1] / H, col[2], col[3] / H, col[4]],
    hue2: fieldHue2(own, false, waiting),
    clear: waiting ? GROUND_WAITING_CLEAR : 0,
    // The faint field over the rest of the stage (round 8): its share behind the column is part of the measure.
    upper: waiting ? GROUND_UPPER_WAITING : GROUND_UPPER,
  };
  return { look, opacity };
}

/**
 * Moments of the drift, spread: the field's clock (in its own units, seconds times its eased speed) set before
 * its first step. Stepping one field at later times moved nothing: `step` takes at most a quarter second.
 */
const MOMENTS = [37, 337, 737, 1037, 1537];

/** A field at the drift's moment `clock`, as the renderer of `style` has it, stepped once (the first step takes the look at once). */
function fieldAt(look: Look, aspect: number, clock: number, glyphs = false) {
  const f = new Field(look);
  Object.assign(f, { clock });
  f.glyphs = glyphs;
  f.step(look, 0, aspect);
  return f;
}

/** The worst cell under the reading column over moments of the field's drift: its ratio and its height above the stage's lower edge. */
function worst(cfg: BackdropConfig, agent: ProviderId, narrow: boolean, stage: { W: number; H: number; reading: number }, waiting: boolean) {
  const { W, H, reading } = stage;
  const aspect = W / H;
  const { look, opacity } = groundLook(cfg, agent, narrow, reading, H, waiting);
  const glyphs = cfg.style === 'ascii' || cfg.style === 'halftone';
  const out = new Float32Array(4);
  let low = Infinity;
  let at = 0;
  for (const clock of MOMENTS) {
    const f = fieldAt(look, aspect, clock, glyphs);
    const lut = f.lut;
    for (let y = TOP; y <= H - DOCK; y += 5) {
      const py = y / H;
      const footK = f.footCrisp(py);
      for (let x = -reading / 2; x <= reading / 2; x += 5) {
        const px = aspect / 2 + x / H;
        f.shade(px, py, out);
        const lr = Math.max(0, out[0] - lut[0]);
        const lg = Math.max(0, out[1] - lut[1]);
        const lb = Math.max(0, out[2] - lut[2]);
        const m = Math.max(lr, lg, lb);
        if (m < 0.002) continue;
        let q: number;
        if (glyphs) {
          // A glyph's ink (field.ts asciiRenderer): lifted, never above its own light under the text.
          if (m < 0.004) continue;
          q = glyphLift(Math.min(1, out[3]), m, true, f.inColumn(px) * (1 - footK));
        } else {
          // The renderer's quantization (field.ts, the dither renderer): at most one level up, in its own steps.
          const tone = f.levelsAt(px, GROUND_LEVELS);
          const lv = ditherSteps(tone + (GROUND_LEVELS - tone) * footK, m, tone, GROUND_LEVELS, f.waitK);
          q = Math.ceil(m * lv - 1e-9) / lv / m;
        }
        const cell = [lut[0] + lr * q, lut[1] + lg * q, lut[2] + lb * q].map((v) => Math.min(1, v));
        const r = ratio(cell.map((v, i) => SHEET[i] + (v - SHEET[i]) * opacity));
        if (r < low) {
          low = r;
          at = H - y;
        }
      }
    }
  }
  return { ratio: low, at };
}

const AGENTS: ProviderId[] = ['demo', 'claude', 'codex'];
const CONFIGS: [string, BackdropConfig][] = [
  ['default', DEFAULT_BACKDROP],
  ...BACKDROP_PRESETS.map((p): [string, BackdropConfig] => [p.id, { ...p.config, amount: DEFAULT_BACKDROP.amount, sessionAmount: DEFAULT_BACKDROP.sessionAmount }]),
];
const STAGES = {
  wide: { W: 1440, H: 900, reading: READING_COLUMN, narrow: false },
  narrow: { W: 1440, H: 900, reading: READING_COLUMN, narrow: true },
  tablet: { W: 1180, H: 820, reading: 600, narrow: true },
  upright: { W: 820, H: 1180, reading: 600, narrow: true },
  small: { W: 800, H: 1000, reading: READING_COLUMN, narrow: true },
} as const;

describe('body text over the chat’s ground', () => {
  for (const [name, stage] of Object.entries(STAGES)) {
    for (const waiting of [false, true]) {
      const state = waiting ? 'waiting' : 'working';
      it(`keeps 14:1 under the ${name} column while ${state}, at the default and every preset at the default amount, in every agent’s colour`, () => {
        const rows: string[] = [];
        let low = Infinity;
        for (const [id, cfg] of CONFIGS) {
          // Waiting, every agent's colour is the same amber: one agent says it.
          const agents = cfg.colour === 'mono' || waiting ? AGENTS.slice(0, 1) : AGENTS;
          const cells = agents.map((agent) => ({ agent, ...worst(cfg, agent, stage.narrow, stage, waiting) }));
          rows.push(`${id.padEnd(9)} ${cells.map((c) => `${waiting ? 'amber' : fieldPalette(cfg.colour, c.agent, 'ground', false)} ${c.ratio.toFixed(2)} @${c.at}px`).join('  ')}`);
          for (const c of cells) {
            low = Math.min(low, c.ratio);
            expect(c.ratio, `${name} ${state} ${id} ${c.agent}`).toBeGreaterThanOrEqual(14);
          }
        }
        if (process.env.SABLE_CONTRAST) console.log(`${name} ${state}: worst ${low.toFixed(2)}\n  ${rows.join('\n  ')}`);
      }, 60_000);
    }
  }
});
