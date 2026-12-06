/**
 * The backdrop config: its default, the built-in presets, and `normalizeBackdrop`, which every
 * stored or user-supplied value passes through (bridge migration, settings handler and UI).
 * Pure: no imports with side effects, so both the bridge and the UI use it.
 */
import { DEFAULT_BACKDROP, type BackdropColour, type BackdropConfig, type BackdropPattern, type BackdropSource, type BackdropStyle } from './protocol';

export { DEFAULT_BACKDROP };

const SOURCES: readonly BackdropSource[] = ['pattern', 'image', 'off'];
export const BACKDROP_PATTERNS: readonly BackdropPattern[] = ['streaks', 'tubes', 'tiles', 'aurora'];
const STYLES: readonly BackdropStyle[] = ['dither', 'ascii', 'halftone', 'soft'];
const COLOURS: readonly BackdropColour[] = ['agent', 'mono', 'custom', 'image'];

/** Patterns with a direction (`angle` applies). */
export const DIRECTIONAL: readonly BackdropPattern[] = ['streaks', 'tubes'];

export interface BackdropPreset {
  id: string;
  name: string;
  config: BackdropConfig;
}

const preset = (id: string, name: string, patch: Partial<BackdropConfig>): BackdropPreset => ({ id, name, config: { ...DEFAULT_BACKDROP, ...patch } });

/** The whole stage evenly (the default keeps its light low on the stage instead). */
const FULL = { reach: 100, focus: { x: 0.72, y: 0.78 } } as const;

export const BACKDROP_PRESETS: readonly BackdropPreset[] = [
  // Quiet, the default (8, low on the stage), Streaks and Vivid are spaced so each step reads at
  // thumbnail size; the others are looks of their own.
  preset('quiet', 'Quiet', { amount: 4, sessionAmount: 8, reach: 60, speed: 20 }),
  preset('streaks', 'Streaks', { ...FULL, amount: 22, detail: 86, speed: 40, sessionAmount: 26 }),
  preset('corner', 'Corner', { pattern: 'aurora', amount: 50, reach: 46, focus: { x: 1, y: 1 }, speed: 30 }),
  preset('ascii', 'ASCII', { ...FULL, style: 'ascii', pattern: 'streaks', amount: 36, detail: 76 }),
  preset('halftone', 'Halftone', { style: 'halftone', pattern: 'aurora', amount: 44, reach: 64, focus: { x: 0.5, y: 0 }, detail: 76 }),
  preset('still', 'Still', { pattern: 'tiles', amount: 34, speed: 0, reach: 72, focus: { x: 0.2, y: 1 } }),
  preset('mono', 'Mono', { ...FULL, colour: 'mono', pattern: 'tubes', amount: 30 }),
  // The old colourful look: the full stage at full strength.
  preset('vivid', 'Vivid', { ...FULL, amount: 60, detail: 82, speed: 50, sessionAmount: 60 }),
];

/** The default before the quieter one (rev 4): a profile that still holds one of these values never chose it. */
const OLD_DEFAULT = { amount: 14, sessionAmount: 30, focus: { x: 0.72, y: 0.78 }, reach: 100, detail: 90 } as const;

/**
 * Moves a stored config to the quieter default field by field: only values that still equal the
 * old default change (amount, session amount, focus, reach, detail); everything the user set stays.
 */
export function migrateQuietDefault(input: unknown): BackdropConfig {
  const c = normalizeBackdrop(input);
  const d = DEFAULT_BACKDROP;
  const o = OLD_DEFAULT;
  return {
    ...c,
    amount: c.amount === o.amount ? d.amount : c.amount,
    sessionAmount: c.sessionAmount === o.sessionAmount ? d.sessionAmount : c.sessionAmount,
    focus: c.focus.x === o.focus.x && c.focus.y === o.focus.y ? { ...d.focus } : c.focus,
    reach: c.reach === o.reach ? d.reach : c.reach,
    detail: c.detail === o.detail ? d.detail : c.detail,
  };
}

const clamp = (v: unknown, lo: number, hi: number, fallback: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return n < lo ? lo : n > hi ? hi : n;
};

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);

const IMAGE_ID = /^[a-f0-9]{8,64}$/;

/** True for an id the bridge could have made (hex only, so it can never name a path). */
export const isBackdropImageId = (id: unknown): id is string => typeof id === 'string' && IMAGE_ID.test(id);

/**
 * A complete, valid config from anything: numbers clamped (and rounded where they are steps),
 * unknown values replaced by the default, unknown keys dropped. With `images` (the ids that
 * exist), an image that is gone is cleared.
 */
export function normalizeBackdrop(input: unknown, images?: readonly string[]): BackdropConfig {
  const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const d = DEFAULT_BACKDROP;
  const focus = o.focus && typeof o.focus === 'object' ? (o.focus as Record<string, unknown>) : {};
  let image = isBackdropImageId(o.image) ? o.image : null;
  if (image && images && !images.includes(image)) image = null;
  const source = pick(o.source, SOURCES, d.source);
  let colour = pick(o.colour, COLOURS, d.colour);
  // The image's own colours exist only when an image is drawn.
  if (colour === 'image' && source !== 'image') colour = 'agent';
  const round = (v: unknown, lo: number, hi: number, f: number) => Math.round(clamp(v, lo, hi, f));
  return {
    source,
    pattern: pick(o.pattern, BACKDROP_PATTERNS, d.pattern),
    image,
    style: pick(o.style, STYLES, d.style),
    amount: round(o.amount, 0, 100, d.amount),
    sessionAmount: round(o.sessionAmount, 0, 100, d.sessionAmount),
    focus: { x: Math.round(clamp(focus.x, 0, 1, d.focus.x) * 1000) / 1000, y: Math.round(clamp(focus.y, 0, 1, d.focus.y) * 1000) / 1000 },
    reach: round(o.reach, 0, 100, d.reach),
    detail: round(o.detail, 0, 100, d.detail),
    speed: round(o.speed, 0, 100, d.speed),
    angle: round(o.angle, 0, 180, d.angle),
    colour,
    hue: round(o.hue, 0, 360, d.hue),
    saturation: round(o.saturation, 0, 100, d.saturation),
    react: typeof o.react === 'boolean' ? o.react : d.react,
    effect: o.effect === 'none' ? 'none' : pick(o.effect, BACKDROP_PATTERNS, d.effect as BackdropPattern),
    effectAmount: round(o.effectAmount, 0, 100, d.effectAmount),
  };
}

/** Whether two configs draw the same thing. */
export function sameBackdrop(a: BackdropConfig, b: BackdropConfig): boolean {
  for (const k of Object.keys(a) as (keyof BackdropConfig)[]) {
    if (k === 'focus') {
      if (a.focus.x !== b.focus.x || a.focus.y !== b.focus.y) return false;
    } else if (a[k] !== b[k]) return false;
  }
  return true;
}

/**
 * The config for a profile saved before `backdropConfig` existed, from its old switches:
 * ambience off → source off, calm → low and still, full → the new default. The pattern and
 * texture chosen then are kept.
 */
export function migrateBackdrop(old: { ambience?: unknown; backdrop?: unknown; texture?: unknown }): BackdropConfig {
  const pattern = pick(old.backdrop, BACKDROP_PATTERNS, DEFAULT_BACKDROP.pattern);
  const style = old.texture === 'ascii' ? 'ascii' : 'dither';
  const base = { ...DEFAULT_BACKDROP, pattern, style } satisfies BackdropConfig;
  if (old.ambience === 'off') return { ...base, source: 'off' };
  if (old.ambience === 'calm') return { ...base, amount: 6, sessionAmount: 18, speed: 0 };
  return base;
}

/**
 * Home's light for a pattern at the default's focus and reach (round 7): under the composer, a little
 * left of the middle, and shorter, so the far corners fall toward ink. The default itself (the stage's
 * lower edge right of the middle, reach 72) put the brightest cells in the lower right corner, 600 px
 * from the mark and the heading. Only the untouched default is drawn so: a focus or a reach the person
 * set is theirs. In the rendering, not in the stored config: no migration, and a chat's ground, the
 * presets and Settings' sliders read the config as it is. Here (not in src/art/backdrop-look.ts, which
 * re-exports it) so the bridge writes a change the way Settings does (`sable_app backdrop`).
 */
export const HOME_FOCUS: readonly [number, number, number] = [0.47, 0.84, 0.46];
export const homeDefault = (cfg: Pick<BackdropConfig, 'focus' | 'reach'>) => cfg.focus.x === DEFAULT_BACKDROP.focus.x && cfg.focus.y === DEFAULT_BACKDROP.focus.y && cfg.reach === DEFAULT_BACKDROP.reach;

/**
 * The focus and reach Settings shows (the Home preview's handle, the Reach slider) and writes from: home's
 * light where home draws it (a pattern at the untouched default), else the config's own. A change
 * writes all three from here, so the first nudge moves the light on from where it stands, never 15% of the
 * stage over at a larger reach; from then on they are the person's and stored as such.
 */
export function settingsSpot(cfg: Pick<BackdropConfig, 'focus' | 'reach' | 'source'>): Pick<BackdropConfig, 'focus' | 'reach'> {
  if (cfg.source === 'image' || !homeDefault(cfg)) return { focus: cfg.focus, reach: cfg.reach };
  return { focus: { x: HOME_FOCUS[0], y: HOME_FOCUS[1] }, reach: Math.round(HOME_FOCUS[2] * 100) };
}

/** Cell size in CSS px for the dither texture (detail 100 = 3px, 0 = 14px). */
export const backdropCell = (detail: number) => Math.round(3 + ((100 - detail) / 100) * 11);
