import { DEFAULT_BACKDROP, type BackdropConfig, type ProviderId } from '@shared/protocol';
import type { DitherPalette } from './field';
import { groundAmount } from './ground';

/**
 * The backdrop's pure decisions, which `Backdrop` maps onto a `DitherField`: the palette, the strength
 * of a pattern, its second hue, and when the session's band stands aside for a picture. Pure (no page,
 * no store), so the tests read the same rules (tests/ground-contrast.test.ts, field-hue2, ground).
 */

/** A picture tinted in the agent's hue, per agent (home and chat alike). */
export const HOME_PALETTE: Record<ProviderId, DitherPalette> = { claude: 'ember', codex: 'iris', opencode: 'mint', demo: 'forest' };
/**
 * A pattern glows in these on every surface (Demo mint, its own mark's colour: a forest pattern's second
 * hue was olive); a picture tinted in the agent's hue keeps home's palette (`HOME_PALETTE`) everywhere.
 */
export const SESSION_PALETTE: Record<ProviderId, DitherPalette> = { claude: 'ember', codex: 'iris', opencode: 'mint', demo: 'mint' };

/** The amount at which a surface looks as it did before the config existed. */
export const REFERENCE_AMOUNT = 60;
export const SESSION_REFERENCE = 30;

/**
 * Strength → the field's gain (input light) and opacity (output). Low amounts both fade and thin
 * out, so a subtle setting stays a sparse dither over dark ground instead of a faint wash of colour.
 *
 * The low end of the slider: at the default (8) the field lit few cells at a quarter of their colour, and
 * home's brightest cells were rgb(14,23,17): near black with moss in the corners. More cells reach up the
 * ramp now (gain) and they keep more of their colour (opacity); from the reference amount (60) up nothing
 * changes. Measured at the default: home's p99.5 rgb(27,62,48), the chat's side light rgb(25,62,48).
 */
const LOW_GAIN = 0.8;
const LOW_OPACITY = 0.3;

export function fieldStrength(a: number) {
  const k = a / REFERENCE_AMOUNT;
  return { gain: a <= REFERENCE_AMOUNT ? LOW_GAIN + (1 - LOW_GAIN) * k : 1 + ((a - REFERENCE_AMOUNT) / 40) * 0.6, opacity: Math.min(1, LOW_OPACITY + (1 - LOW_OPACITY) * k) };
}

/**
 * Home's light for a pattern at the default's focus and reach (round 7): under the composer, a little
 * left of the middle, and shorter, so the far corners fall toward ink. The default itself (the stage's
 * lower edge right of the middle, reach 72) put the brightest cells in the lower right corner, 600 px
 * from the mark and the heading. Only the untouched default is drawn so: a focus or a reach the person
 * set is theirs. In the rendering, not in the stored config: no migration, and a chat's ground, the
 * presets and Settings' sliders read the config as it is.
 */
export const HOME_FOCUS: readonly [number, number, number] = [0.47, 0.84, 0.46];
/** The default's rise on home (Look.rise): less than a chosen focus gets (`HOME_RISE`), so the far corners fall toward ink. */
export const HOME_RISE_DEFAULT = 0.65;
export const homeDefault = (cfg: Pick<BackdropConfig, 'focus' | 'reach'>) => cfg.focus.x === DEFAULT_BACKDROP.focus.x && cfg.focus.y === DEFAULT_BACKDROP.focus.y && cfg.reach === DEFAULT_BACKDROP.reach;
export function homeSpot(cfg: Pick<BackdropConfig, 'focus' | 'reach'>): [number, number, number] {
  return homeDefault(cfg) ? [HOME_FOCUS[0], HOME_FOCUS[1], HOME_FOCUS[2]] : [cfg.focus.x, cfg.focus.y, cfg.reach / 100];
}

/**
 * The focus and reach Settings shows (the Home preview's handle, the Reach slider) and writes from: home's
 * light where home draws `homeSpot` (a pattern at the untouched default), else the config's own. A change
 * writes all three from here, so the first nudge moves the light on from where it stands, never 15% of the
 * stage over at a larger reach; from then on they are the person's and stored as such.
 */
export function settingsSpot(cfg: Pick<BackdropConfig, 'focus' | 'reach' | 'source'>): Pick<BackdropConfig, 'focus' | 'reach'> {
  if (cfg.source === 'image' || !homeDefault(cfg)) return { focus: cfg.focus, reach: cfg.reach };
  return { focus: { x: HOME_FOCUS[0], y: HOME_FOCUS[1] }, reach: Math.round(HOME_FOCUS[2] * 100) };
}

/** How much of the field takes the second hue of its palette's ramp (field.ts Look.hue2). */
export const FIELD_HUE2 = 0.8;

/**
 * The palette a field is drawn in, before the waiting tone: a pattern in its agent's own colour on every
 * surface, a picture tinted in the agent's hue in home's (the same picture in a chat as on home).
 */
export function fieldPalette(colour: BackdropConfig['colour'], agent: ProviderId, surface: 'home' | 'session' | 'ground' | 'onboarding' | 'preview' | 'swatch', picture: boolean): DitherPalette {
  if (colour === 'mono') return 'mono';
  if (colour === 'custom') return 'custom';
  if (surface === 'onboarding' && colour === 'agent') return 'mono';
  return picture ? HOME_PALETTE[agent] : SESSION_PALETTE[agent];
}

/**
 * The second hue (field.ts Look.hue2): a pattern's in its own palette. Never a picture's, never mono's,
 * and never the waiting tone's: amber's clearer tone in the hue's pools greyed the waiting ground.
 */
export const fieldHue2 = (palette: DitherPalette, picture: boolean, waiting = false) => (picture || waiting || palette === 'mono' ? 0 : FIELD_HUE2);

/**
 * Over a picture the composer stands in the picture's own light (the ground's foot) and the band is
 * not drawn, but only while the ground really draws that picture (decoded, at an Amount above 0): a
 * picture still loading, gone or at nothing leaves the band, the chat's only light and its working and
 * waiting signal.
 */
export const bandHidden = (cfg: Pick<BackdropConfig, 'source' | 'image' | 'amount' | 'sessionAmount'>, pictureReady: boolean) =>
  cfg.source === 'image' && !!cfg.image && pictureReady && groundAmount(cfg) > 0;
