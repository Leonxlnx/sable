import { useEffect, useRef, useState } from 'react';
import type { BackdropConfig, ProviderId, SessionStatus } from '@shared/protocol';
import { backdropCell, DIRECTIONAL } from '@shared/backdrop';
import { backdropImageBlob, selectBackdrop } from '@/state/actions';
import { useStore } from '@/state/store';
import { DitherField, type DitherPalette } from './DitherField';
import { GROUND_BAND, GROUND_CELLS, GROUND_IMAGE_CALM, GROUND_IMAGE_CELLS, GROUND_IMAGE_DEPTH, groundImageGain, GROUND_PACE, GROUND_PACE_WORKING, GROUND_WAITING, groundAmount, groundColumn, groundReach, HOME_IMAGE_TOP, READING_COLUMN } from './ground';

/**
 * The backdrop as configured in Settings (`AppSettings.backdropConfig`, see `shared/backdrop.ts`),
 * for one surface. It maps the config onto a `DitherField`; changes reach the running field as
 * messages. Nothing is mounted (no canvas, no worker) when the source is off or the amount is 0.
 *
 * - home, onboarding: the full stage, with focus and reach.
 * - session: the band of light behind the composer, at `sessionAmount`, breathing with the agent.
 * - ground: the person's backdrop (pattern or image) across a chat's whole stage, at `sessionAmount`,
 *   thinned out behind the reading column so text stands on ink (`Look.column`).
 * - preview: the field inside Settings' miniature (`view` picks home or session); `config` overrides.
 * - swatch: a preset's tiny still frame.
 */

/** A picture tinted in the agent's hue, per agent (home and chat alike). */
const HOME_PALETTE: Record<ProviderId, DitherPalette> = { claude: 'ember', codex: 'iris', opencode: 'mint', demo: 'forest' };
/**
 * A pattern glows in these on every surface (Demo mint, its own mark's colour: a forest pattern's second
 * hue was olive); a picture tinted in the agent's hue keeps home's palette (`HOME_PALETTE`) everywhere.
 */
const SESSION_PALETTE: Record<ProviderId, DitherPalette> = { claude: 'ember', codex: 'iris', opencode: 'mint', demo: 'mint' };

/** The amount at which a surface looks as it did before the config existed. */
const REFERENCE_AMOUNT = 60;
const SESSION_REFERENCE = 30;


/**
 * Strength → the field's gain (input light) and opacity (output). Low amounts both fade and thin
 * out, so a subtle setting stays a sparse dither over dark ground instead of a faint wash of colour.
 */
/**
 * The low end of the slider: at the default (8) the field lit few cells at a quarter of their colour, and
 * home's brightest cells were rgb(14,23,17): near black with moss in the corners. More cells reach up the
 * ramp now (gain) and they keep more of their colour (opacity); from the reference amount (60) up nothing
 * changes. Measured at the default: home's p99.5 rgb(27,62,48), the chat's side light rgb(25,62,48).
 */
const LOW_GAIN = 0.8;
const LOW_OPACITY = 0.3;

/** How much of the field takes the second hue of its palette's ramp (field.ts Look.hue2). */
export const FIELD_HUE2 = 0.8;

function strength(a: number) {
  const k = a / REFERENCE_AMOUNT;
  return { gain: a <= REFERENCE_AMOUNT ? LOW_GAIN + (1 - LOW_GAIN) * k : 1 + ((a - REFERENCE_AMOUNT) / 40) * 0.6, opacity: Math.min(1, LOW_OPACITY + (1 - LOW_OPACITY) * k) };
}

// ── images: fetched and decoded once per id, shared by every field ──

const IMAGE_MAX_SIDE = 1600;
const bitmaps = new Map<string, Promise<ImageBitmap>>();

function loadBitmap(id: string) {
  let p = bitmaps.get(id);
  if (!p) {
    p = backdropImageBlob(id).then(async (blob) => {
      const probe = await createImageBitmap(blob);
      // Read the size before closing: a closed bitmap reports 0 x 0, and a resize to 0 throws.
      const { width, height } = probe;
      const k = Math.min(1, IMAGE_MAX_SIDE / Math.max(width, height));
      if (k === 1) return probe;
      probe.close();
      return createImageBitmap(blob, { resizeWidth: Math.max(1, Math.round(width * k)), resizeHeight: Math.max(1, Math.round(height * k)), resizeQuality: 'high' });
    });
    p.catch(() => bitmaps.delete(id));
    bitmaps.set(id, p);
  }
  return p;
}

/** The decoded image for an id (null while loading, or without one). */
export function useBackdropBitmap(id: string | null) {
  const [state, setState] = useState<{ id: string; bitmap: ImageBitmap } | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    loadBitmap(id).then(
      (bitmap) => live && setState({ id, bitmap }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [id]);
  return id && state?.id === id ? state.bitmap : null;
}

/**
 * True while `on`, and for `ms` after it turns off: the band holds its working light while the
 * turn's end plays (the gather closes in on the composer), then exhales.
 */
function useLinger(on: boolean, ms: number) {
  const [held, setHeld] = useState(on);
  const was = useRef(on);
  useEffect(() => {
    if (on) {
      was.current = true;
      setHeld(true);
      return;
    }
    if (!was.current) return;
    was.current = false;
    const t = window.setTimeout(() => setHeld(false), ms);
    return () => window.clearTimeout(t);
  }, [on, ms]);
  return on || held;
}

/**
 * While a picture is the ground of the page (home, onboarding, a chat), the page says so
 * (`data-picture` on the root): the glass over it frosts without lifting its colour (art.css), so a
 * pane over a tinted photo is ink, not an olive cast. Counted, as two views may stand at once.
 */
let pictures = 0;
function usePictureMark(on: boolean) {
  useEffect(() => {
    if (!on || typeof document === 'undefined') return;
    if (pictures++ === 0) document.documentElement.setAttribute('data-picture', '');
    return () => {
      if (--pictures === 0) document.documentElement.removeAttribute('data-picture');
    };
  }, [on]);
}

// ── component ──

interface Props {
  surface: 'home' | 'session' | 'ground' | 'onboarding' | 'preview' | 'swatch';
  /** Preview: which surface the miniature shows. */
  view?: 'home' | 'session';
  /** Preview and swatch: draw this instead of the stored config. */
  config?: BackdropConfig;
  /** Session: whose light, and what the agent is doing. */
  provider?: ProviderId;
  status?: SessionStatus;
  /** Ground: the reading column to keep clear (width, feather, depth) instead of the app's own: the Settings miniature's. */
  column?: readonly [number, number, number, number?, number?];
  /** Ground: the stage has no room beside the column, so the column itself lets more through (art/ground.ts). */
  narrow?: boolean;
  /** Ground: a low light in the column's empty part (centre above the stage's lower edge, vertical radius, strength, shift right, horizontal radius, tilt; session/void.ts). */
  bloom?: readonly [number, number, number, number, number, number] | null;
  /** Ground: the reading column's width as the stage has it (the `--column` token; a tablet's is narrower). */
  reading?: number;
}

export function Backdrop({ surface, view = 'home', config, provider, status = 'idle', column, narrow = false, bloom = null, reading = READING_COLUMN }: Props) {
  const stored = useStore(selectBackdrop);
  const homeProvider = useStore((s) => s.ui.homeProvider);
  // Any turn running anywhere: the home field drifts a little quicker and does not rest meanwhile.
  const anyWorking = useStore((s) => {
    for (const id in s.sessions) {
      const st = s.sessions[id].status;
      if (st === 'running' || st === 'starting') return true;
    }
    return false;
  });
  const cfg = config ?? stored;
  const session = surface === 'session' || (surface === 'preview' && view === 'session');
  const lit = useLinger(status === 'running' || status === 'starting', 620);
  // A swatch is tiny: it shows its preset a little louder so a spot or a low amount still reads.
  const ground = surface === 'ground';
  const amount = ground ? groundAmount(cfg) : session ? cfg.sessionAmount : surface === 'swatch' ? Math.min(100, Math.max(cfg.amount * 1.5, cfg.amount + 12)) : cfg.amount;
  const wantsImage = cfg.source === 'image' && !session;
  const bitmap = useBackdropBitmap(wantsImage ? cfg.image : null);
  usePictureMark(!!bitmap && amount > 0 && (surface === 'home' || surface === 'onboarding' || surface === 'ground'));
  if (cfg.source === 'off' || amount <= 0) return null;
  // An image source draws nothing until its picture is decoded (a session's band stays a pattern).
  if (wantsImage && !bitmap) return null;

  const agent = provider ?? homeProvider;
  const custom = cfg.colour === 'custom';
  const swatch = surface === 'swatch';
  // The swatch is a miniature: cells shrink with it so it reads as the whole stage.
  const cell = swatch ? Math.max(2, Math.round(backdropCell(cfg.detail) * 0.5)) : backdropCell(cfg.detail);
  const still = swatch || cfg.speed === 0;
  const common = {
    texture: cfg.style,
    cell,
    still,
    react: cfg.react && !swatch,
    pointer: cfg.react && !swatch,
    hue: custom ? cfg.hue : undefined,
    sat: custom ? cfg.saturation / 100 : undefined,
  } as const;

  if (session) {
    // The preview shows a working session: idle, the band is nearly gone by design.
    if (surface === 'preview') status = 'running';
    const working = status === 'running' || status === 'starting';
    // Just finished: still lit while the end of the turn plays, then it settles to rest.
    const glowing = working || (lit && status !== 'awaiting');
    const awaiting = status === 'awaiting';
    // Over a picture the composer stands in the picture's own light (the ground's foot): no arc of the
    // agent's colour is drawn across it, at rest or while the chat works or waits. The band's square
    // cells over the picture's fine tone were two textures in the dock; the working mark, the last
    // line and the waiting card say what the band said. The field stays mounted, faded out and still
    // (taken out and made again, every send measured a new canvas inside the send's own frames).
    const hidden = surface === 'session' && cfg.source === 'image' && !!cfg.image;
    const palette: DitherPalette = awaiting ? 'amber' : cfg.colour === 'mono' ? 'mono' : custom ? 'custom' : SESSION_PALETTE[agent];
    const k = amount / SESSION_REFERENCE;
    // Working is a presence over the composer, not a mound: the band was about four times home's (audit of 24 Nov).
    const base = glowing ? 0.7 : awaiting ? 0.82 : 0.72;
    // The horizon is a thin arc, not a floor of light: it holds a quiet presence at any amount
    // above zero (a line that cannot be seen is no horizon), and the amount adds to it.
    const rest = Math.min(0.7, 0.38 + 0.2 * k);
    const lit2 = Math.min(0.85, 0.44 + 0.27 * k);
    // Working: the band drifts quicker. Waiting on you: it turns amber and stills (the field eases
    // its speed to nothing and stops drawing), so the stillness itself says "your turn".
    return (
      <DitherField
        {...common}
        variant="streak"
        palette={palette}
        focus={[0.5, 1.15]}
        gain={base * (k <= 1 ? 1 : 1 + ((amount - SESSION_REFERENCE) / 70) * 0.6)}
        still={common.still || hidden}
        speed={hidden ? 0 : (working ? 2.2 : awaiting ? 0 : glowing ? 1.1 : 0.35) * (cfg.speed / 30)}
        opacity={hidden ? 0 : glowing || awaiting ? lit2 : rest}
        reactGain={0.85}
        awake={working && surface === 'session'}
        // The stage's band: a canvas of a fixed size, the light eased to the dock and the stage.
        band={surface === 'session'}
      />
    );
  }

  const palette: DitherPalette =
    // A picture tinted in the agent's hue is the same picture in a chat as on home: home's palette (the session's is the band's, made to glow).
    cfg.colour === 'mono' ? 'mono' : custom ? 'custom' : surface === 'onboarding' && cfg.colour === 'agent' ? 'mono' : !wantsImage ? SESSION_PALETTE[agent] : HOME_PALETTE[agent];
  const { gain, opacity } = wantsImage ? imageStrength(amount) : strength(amount);
  const live = surface === 'home' || surface === 'onboarding';
  // An image is still unless an effect plays over it: drawn once, then the field rests until the
  // pointer or a beat moves it (beats and the pointer's light act on it like on a pattern).
  const effect = wantsImage && cfg.effect !== 'none' ? cfg.effect : null;
  const variant = wantsImage ? (effect ?? cfg.pattern) : cfg.pattern;
  const moving = !wantsImage || effect != null;
  if (ground) {
    // The person's backdrop as on home (its pattern or image, its focus and reach), at home's Amount
    // (`groundAmount`; the Sessions amount is the band's and only takes the ground down), slower, and with no light behind the reading column. It follows no pointer and never
    // holds the field awake: beside a turn that runs for an hour it rests like everything else.
    // While the chat waits on the person it steps back, stills and cools to the waiting tone with the band.
    const waiting = status === 'awaiting';
    // A picture in the Dither style is tone in fine cells with no seams, drawn once: the person's Detail
    // sets the cells (4 px at the default), and a still one may have many of them. With a moving effect
    // over it, it keeps the pattern's cap (a frame of fine cells costs four times as much). Every other
    // style is the person's choice and is drawn as it is for a pattern (Soft: the picture itself).
    const tonal = wantsImage && cfg.style === 'dither';
    const fine = tonal && !effect;
    // The Settings miniature gives its own column; a picture passes behind it as it does in a chat.
    const mini = column ? ([column[0], column[1], wantsImage ? GROUND_IMAGE_DEPTH : column[2], column[3], column[4]] as const) : null;
    return (
      <DitherField
        {...common}
        {...(tonal ? { grid: false } : null)}
        still={cfg.speed === 0 && !wantsImage}
        pointer={false}
        variant={variant}
        // Waiting, the whole field is the waiting tone: a pattern turns amber with the band (a picture keeps its colours).
        palette={waiting && !wantsImage ? 'amber' : palette}
        full
        cells={fine ? GROUND_IMAGE_CELLS : GROUND_CELLS}
        // A pattern is one grid with the band under it (the miniature's band has other measures).
        under={wantsImage || column ? undefined : GROUND_BAND}
        // Waiting, a pattern keeps its cells' full warmth and lights fewer of them (less light in, the same out):
        // dimmed as a whole the amber went khaki. A picture, which keeps its colours, steps back as a whole.
        gain={wantsImage ? gain * groundImageGain(cfg.colour === 'image') : waiting ? gain * GROUND_WAITING : gain}
        opacity={waiting && wantsImage ? opacity * GROUND_WAITING : opacity}
        reactGain={Math.min(2.4, Math.max(1, 0.62 / opacity))}
        speed={moving && !waiting ? (cfg.speed / 50) * (status === 'running' || status === 'starting' ? GROUND_PACE_WORKING : GROUND_PACE) : 0}
        // A picture's light gathers behind the column in a chat (its height stays the person's): at the
        // person's focus beside it, the picture's brightest part was one lit strip at the stage's edge.
        spot={[wantsImage ? 0.5 : cfg.focus.x, cfg.focus.y, groundReach(cfg.reach, wantsImage) / 100]}
        // Its two sides evened out and its colour a fifth quieter than on home (field.ts IMAGE_SIDES).
        imageSides={wantsImage ? GROUND_IMAGE_CALM : 0}
        angle={DIRECTIONAL.includes(variant) ? cfg.angle : undefined}
        image={wantsImage ? bitmap : null}
        imageColour={wantsImage && cfg.colour === 'image'}
        overlay={effect ? cfg.effectAmount / 100 : 0}
        column={mini ?? groundColumn(reading, wantsImage, narrow)}
        hue2={wantsImage || palette === 'mono' ? 0 : FIELD_HUE2}
        // A picture is let through as a pattern is: in the void it keeps its own drawing (field.ts `image`),
        // at about a quarter of its light; at half that, its trees and water were gone under the column.
        bloom={waiting || !bloom ? null : bloom}
      />
    );
  }
  // A picture on home is the picture a chat has behind it: in the Dither style, tone in fine cells with
  // no screen over it (a photo under the pattern's 8px cells and their hairlines was a screen door), the
  // person's Detail setting the cells; and stood on its top edge a little larger, so a horizon in its
  // lower middle lies under the card and is not cut by it. Settings' preview is drawn the same way.
  const stage = surface === 'home' || surface === 'onboarding' || surface === 'preview';
  const homePicture = wantsImage && !effect && stage;
  return (
    <DitherField
      {...common}
      {...(homePicture ? { imageTop: HOME_IMAGE_TOP } : null)}
      {...(homePicture && cfg.style === 'dither' ? { grid: false, cells: GROUND_IMAGE_CELLS } : null)}
      // A pattern on home reaches up the stage at a low strength (field.ts Look.rise): the upper stage
      // was flat black over the light low on it. A picture has its own light there.
      rise={stage && !wantsImage ? HOME_RISE : 0}
      hue2={wantsImage || palette === 'mono' ? 0 : FIELD_HUE2}
      // A still picture follows no pointer: every move drew its whole stage of fine cells again.
      pointer={common.pointer && moving}
      still={swatch || (cfg.speed === 0 && !wantsImage)}
      variant={variant}
      palette={palette}
      full
      gain={gain}
      opacity={opacity}
      // A dim stage lifts its beats, so a sent message still reads at a quiet strength.
      reactGain={Math.min(2.4, Math.max(1, 0.62 / opacity))}
      awake={live && anyWorking}
      speed={moving ? (cfg.speed / 50) * (live && anyWorking ? 1.45 : 1) : 0}
      spot={[cfg.focus.x, cfg.focus.y, cfg.reach / 100]}
      angle={DIRECTIONAL.includes(variant) ? cfg.angle : undefined}
      image={wantsImage ? bitmap : null}
      imageColour={wantsImage && cfg.colour === 'image'}
      overlay={effect ? cfg.effectAmount / 100 : 0}
    />
  );
}

/** The share of home's light that reaches higher up the stage (Look.rise). */
export const HOME_RISE = 0.85;

/** An image's strength: it shows from the first step (a picture at a few percent is just a stain), up to as it is at 100. */
function imageStrength(a: number) {
  const k = a / 100;
  return { gain: 0.72 + 0.5 * k, opacity: Math.min(1, 0.42 + 0.58 * k) };
}
