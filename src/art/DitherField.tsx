import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { bootLight, type BootLaunch } from '@/lib/boot';
import { useStore } from '@/state/store';
import { FIELD_EVENT, type FieldEventDetail } from './events';
import { FieldEngine, fieldLayout, QUALITY_CELL, RAMP, type DitherTexture, type FieldBeat, type Look, type Metrics } from './field';
import type { FieldMessage, FieldReply } from './field.worker';
import './art.css';

export type { DitherPalette, DitherTexture, DitherVariant } from './field';

/**
 * A field of light behind a surface (see `field.ts` for how it is drawn). It renders in a
 * shared Web Worker on an OffscreenCanvas, so the main thread only measures, forwards the
 * pointer and says when the field may run; where that is unavailable, the same engine runs
 * here. It stops while hidden, scrolled away, covered by a dialog or the window is not focused,
 * and is a single still frame with `still`.
 *
 * One canvas lives as long as the component: texture, cell size, image, motion and look all
 * reach the engine as messages (a canvas handed to a worker cannot be taken back anyway).
 *
 * Adaptive quality: each engine steps itself down when the machine is busy (see FieldEngine in
 * field.ts). The main thread's share of that judgement comes from here: one shared observer of
 * long animation frames (long tasks where unsupported), summed per second and sent to every
 * running field as "pressure"; its 1 s timer runs only while some field is animating and there
 * is load to report or someone is using the app. When a
 * field reports a new level, the stage is re-sized with coarser cells (QUALITY_CELL) and the
 * level is mirrored on <html data-quality> so CSS can shed costly effects too.
 */

// ── the shared worker ──

/** How long an unused worker lingers, so moving between screens does not restart it. */
const WORKER_LINGER = 10_000;

let worker: Worker | null = null;
let workerBroken = false;
let users = 0;
let lingerTimer = 0;
let nextId = 0;
const replies = new Map<number, (r: FieldReply) => void>();
const onBroken = new Set<() => void>();

/** `adopt`: the worker the boot script started for the launch light (src/boot.ts), when the launch takes it over. */
function acquireWorker(adopt?: Worker): Worker | null {
  if (workerBroken || typeof Worker !== 'function' || typeof OffscreenCanvas === 'undefined') return null;
  if (!worker) {
    // The boot script's light already runs in a field worker: that one becomes the shared worker,
    // and its replies wait for the launch layer until it takes the light over.
    const early = adopt ? undefined : bootLight();
    try {
      worker = adopt ?? early?.worker ?? new Worker(new URL('./field.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      workerBroken = true;
      return null;
    }
    if (early) replies.set(early.id, (r) => void early.replies.push(r));
    worker.onmessage = (e: MessageEvent<FieldReply>) => replies.get(e.data.id)?.(e.data);
    worker.onerror = () => {
      // Every field falls back to drawing on the main thread.
      workerBroken = true;
      worker?.terminate();
      worker = null;
      users = 0;
      replies.clear();
      for (const f of [...onBroken]) f();
    };
  }
  clearTimeout(lingerTimer);
  users++;
  return worker;
}

function releaseWorker() {
  if (--users > 0) return;
  users = 0;
  clearTimeout(lingerTimer);
  lingerTimer = window.setTimeout(() => {
    if (users > 0 || !worker) return;
    worker.terminate();
    worker = null;
  }, WORKER_LINGER);
}

/**
 * The shared worker for another drawer (the launch piece, LaunchLayer.tsx): its own id and its own
 * replies. Null when workers or OffscreenCanvas are missing; `onLost` runs if the worker dies.
 */
export function fieldWorkerPort(onReply: (data: unknown) => void, onLost: () => void, early?: Pick<BootLaunch, 'worker' | 'id'>) {
  // The boot light (src/boot.ts): its own worker and id, unless another worker is the shared one by now.
  if (early && worker && worker !== early.worker) return null;
  const w = acquireWorker(early?.worker);
  if (!w) return null;
  const id = early ? early.id : ++nextId;
  replies.set(id, onReply as (r: FieldReply) => void);
  onBroken.add(onLost);
  return {
    id,
    post: (m: object, transfer?: Transferable[]) => w.postMessage(m, transfer ?? []),
    release: () => {
      onBroken.delete(onLost);
      if (replies.delete(id)) releaseWorker();
    },
  };
}

/** A boot light the launch layer does not take over: it stops, and so does its worker unless it is the shared one. */
export function dropBootLight(early: BootLaunch) {
  try {
    early.worker.postMessage({ type: 'launch', id: early.id, op: 'dispose' });
  } catch {
    /* gone */
  }
  early.canvas.remove();
  if (early.worker === worker) replies.delete(early.id);
  else early.worker.terminate();
}

// ── main-thread load, shared by every animating field ──

const loadListeners = new Set<(ms: number) => void>();
let loadObserver: PerformanceObserver | null = null;
/** Slow input events: presentation back-pressure shows up here, not as long animation frames. */
let eventObserver: PerformanceObserver | null = null;
let loadTimer = 0;
let loadMs = 0;
let loadSent = 0;
/** When the user last pointed, typed or scrolled: the frame probe below runs only shortly after. */
let lastInput = 0;
const INPUTS = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;
const inUse = () => performance.now() - lastInput < 1500;
const markInput = () => {
  lastInput = performance.now();
  armLoad();
};

/**
 * The once-a-second judgement runs only while there is something to judge: load was reported, or
 * someone is using the app. A window left alone has no timer and requests no frames.
 */
function armLoad() {
  if (!loadTimer && loadListeners.size) loadTimer = window.setTimeout(judgeLoad, 1000);
}

function judgeLoad() {
  loadTimer = 0;
  const ms = Math.round(loadMs);
  loadMs = 0;
  const using = inUse();
  if (using) probeFrames();
  // A quiet second is sent once, then nothing until there is load again.
  if (ms !== 0 || loadSent !== 0) {
    loadSent = ms;
    for (const l of loadListeners) l(ms);
  }
  if (ms !== 0 || loadSent !== 0 || using) armLoad();
}

function addLoad(ms: number) {
  loadMs += ms;
  armLoad();
}

function watchLoad(fn: (ms: number) => void) {
  loadListeners.add(fn);
  if (loadListeners.size === 1) {
    const types = typeof PerformanceObserver === 'function' ? (PerformanceObserver.supportedEntryTypes ?? []) : [];
    const type = types.includes('long-animation-frame') ? 'long-animation-frame' : types.includes('longtask') ? 'longtask' : '';
    if (type) {
      loadObserver = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) addLoad(e.duration);
      });
      try {
        loadObserver.observe({ type, buffered: false });
      } catch {
        loadObserver = null;
      }
    }
    if (types.includes('event')) {
      eventObserver = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) addLoad(e.duration);
      });
      try {
        eventObserver.observe({ type: 'event', durationThreshold: 104, buffered: false } as PerformanceObserverInit);
      } catch {
        eventObserver = null;
      }
    }
    for (const t of INPUTS) window.addEventListener(t, markInput, { passive: true, capture: true });
    armLoad();
  }
  return () => {
    loadListeners.delete(fn);
    if (loadListeners.size) return;
    loadObserver?.disconnect();
    loadObserver = null;
    eventObserver?.disconnect();
    eventObserver = null;
    for (const t of INPUTS) window.removeEventListener(t, markInput, { capture: true });
    clearTimeout(loadTimer);
    loadTimer = 0;
    loadMs = loadSent = 0;
  };
}

/**
 * A late compositor (a busy GPU, or a page that takes long to draw) does not show up as long
 * animation frames, so once a second a few frames are timed with rAF: every gap well past a
 * frame counts as load. Eight frames a second, nothing in between, and only while the app is in
 * use (input within the last 1.5 s), so a window nobody touches asks for no frames at all.
 */
let probing = false;
function probeFrames() {
  if (probing || document.hidden) return;
  probing = true;
  let last = 0;
  let n = 0;
  const step = (t: number) => {
    if (last && t - last > 50) addLoad(t - last - 16.7);
    last = t;
    if (++n < 8 && loadListeners.size) requestAnimationFrame(step);
    else probing = false;
  };
  requestAnimationFrame(step);
}

/** The lowest quality any field is at, on <html data-quality> (absent at full quality). */
const levels = new Map<number, number>();
function publishQuality(id: number, level: number | null) {
  if (level == null || level === 0) levels.delete(id);
  else levels.set(id, level);
  const worst = Math.max(0, ...levels.values());
  if (worst) document.documentElement.dataset.quality = String(worst);
  else delete document.documentElement.dataset.quality;
}

// ── rest: no input and no running turn for a while, and every field eases to a still frame ──

/** How long the app must be left alone before the fields rest. */
const REST_AFTER = 20_000;
interface Rester {
  /** True while a turn runs: the fields stay awake. */
  awake(): boolean;
  set(rest: boolean): void;
}
const resters = new Set<Rester>();
const REST_INPUTS = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;
let lastPoke = 0;
let restTimer = 0;
let resting = false;

/**
 * Input or an event: wake whatever rests and restart the countdown. Cheap enough for every
 * pointer move: one clock read, and a timer only when none is pending.
 */
function poke() {
  lastPoke = performance.now();
  if (resting) {
    resting = false;
    for (const r of resters) r.set(false);
  }
  armRest();
}

function armRest() {
  if (restTimer || !resters.size || resting) return;
  restTimer = window.setTimeout(checkRest, Math.max(250, lastPoke + REST_AFTER - performance.now()));
}

function checkRest() {
  restTimer = 0;
  if (!resters.size) return;
  if (performance.now() - lastPoke < REST_AFTER - 50) return armRest();
  // A turn is running: no timer; the field whose turn ends restarts the countdown (its `awake` effect).
  for (const r of resters) if (r.awake()) return;
  resting = true;
  for (const r of resters) r.set(true);
}

function joinRest(r: Rester) {
  if (!resters.size) {
    for (const t of REST_INPUTS) window.addEventListener(t, poke, { passive: true, capture: true });
    lastPoke = performance.now();
  }
  resters.add(r);
  if (resting) r.set(true);
  armRest();
  return () => {
    resters.delete(r);
    if (resters.size) return;
    for (const t of REST_INPUTS) window.removeEventListener(t, poke, { capture: true });
    clearTimeout(restTimer);
    restTimer = 0;
    resting = false;
  };
}

/** Development: whether the fields rest right now. */
if (import.meta.env.DEV) (window as unknown as { __sableResting?: () => boolean }).__sableResting = () => resting;

// ── glyph atlas (needs the page's fonts, so it is drawn here and handed to the engine) ──

const atlases = new Map<string, Promise<HTMLCanvasElement>>();

/** White glyphs on transparent, one device-pixel cell each, side by side. */
function glyphAtlas(gw: number, gh: number, dpr: number, font: number) {
  const key = `${gw}x${gh}@${dpr}/${font}`;
  let p = atlases.get(key);
  if (!p) {
    const family = getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace';
    p = (document.fonts?.load(`${font}px ${family}`) ?? Promise.resolve())
      .catch(() => {})
      .then(() => {
        const c = document.createElement('canvas');
        c.width = gw * RAMP.length;
        c.height = gh;
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#fff';
          ctx.font = `${font * dpr}px ${family}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          for (let i = 1; i < RAMP.length; i++) ctx.fillText(RAMP[i], i * gw + gw / 2, gh / 2 + dpr * 0.5);
        }
        return c;
      });
    atlases.set(key, p);
  }
  return p;
}

// ── component ──

interface Port {
  resize(m: Metrics, atlas?: ImageBitmap | HTMLCanvasElement): void;
  look(look: Look): void;
  pointer(p: [number, number] | null): void;
  beat(kind: FieldBeat, x: number, y: number, strength: number): void;
  rest(rest: boolean): void;
  clock(advance: number | null): void;
  state(animate: boolean, running: boolean): void;
  pressure(ms: number): void;
  texture(t: DitherTexture): void;
  image(b: ImageBitmap | null): void;
  dispose(): void;
}

interface Props extends Partial<Omit<Look, 'pointer' | 'react' | 'band' | 'column' | 'bloom' | 'imageHorizon'>> {
  /**
   * Where a picture's horizon should lie (`Look.imageHorizon`): a share of the host's height from its top and CSS
   * pixels down from there (a chat: `[1, -110]`, the dock's top; home: under the composer's row).
   */
  imageHorizon?: readonly [number, number] | null;
  /**
   * A low light in the column's empty part, in CSS pixels: its centre above the host's lower edge, its
   * vertical radius, its strength, its centre right of the host's middle, its horizontal radius and its
   * tilt in degrees (`Look.bloom`).
   */
  bloom?: readonly [number, number, number, number, number, number] | null;
  /**
   * A reading column in the middle of a full field (the session's ground): its width and the feather
   * beyond it in CSS pixels, and how much of the light it takes (0..1). Sent as `Look.column`.
   */
  column?: readonly [number, number, number, number?, number?] | null;
  /** Dither texture: how many cells the canvas may have before they grow coarser (absent: the field's own cap). */
  cells?: number;
  /** Cell size in CSS pixels (dither texture); large stages may use coarser cells. */
  cell?: number;
  /** Draw hairline gaps between cells (dither texture). */
  grid?: boolean;
  /** How the field is drawn (default dither). */
  texture?: DitherTexture;
  /** Let the vanishing point lean a few percent toward the pointer (animated fields only). */
  pointer?: boolean;
  /** One frame, then nothing until the size or look changes. */
  still?: boolean;
  /** Play beats (`sable:field`, `sable:pulse`; animated fields only; default on). */
  react?: boolean;
  /** How strongly beats show (1 full); a dim field may ask for more so its beats still read. */
  reactGain?: number;
  /** A turn is running: the field never rests meanwhile. */
  awake?: boolean;
  /** An image drawn in place of the pattern. */
  image?: ImageBitmap | null;
  opacity?: number;
  className?: string;
  /**
   * The session's horizon: the canvas keeps a fixed size (its CSS, session.css) and the band it
   * draws is measured from the host's parent (the band's height) and the stage (its width), sent
   * to the worker as `Look.band` and eased there. A stage or dock that changes size moves the light,
   * never the canvas.
   */
  band?: boolean;
  /**
   * Dither texture: this field lies over another one of the same width on the same lower edge, this
   * share of its own height tall (the chat's ground over the band, `overLayout` in field.ts). It takes
   * that field's cell and starts its rows on that field's lines; `cells` is not read then.
   */
  under?: number;
}

/** The band height at which the session's pattern has its scale (the dock at rest: (126 - 3) × 1.6). */
const BAND_REF_PX = 197;

/** A window that has lost focus for this long stops drawing until it is back (a short grace, so a
 * focus hop into the panel browser or a native dialog does not flicker the field). */
const PARK_AFTER_BLUR = 400;
let fieldIds = 0;
/** Pointer updates sent to the field at most this often (ms); the field eases toward them anyway. */
const POINTER_MS = 40;

export function DitherField({
  variant = 'bloom',
  palette = 'ember',
  cell = 6,
  focus = [0.74, 0.68],
  gain = 1,
  speed = 1,
  seed = 3.7,
  full = false,
  grid = true,
  texture = 'dither',
  pointer = false,
  still = false,
  react = true,
  reactGain = 1,
  awake = false,
  image = null,
  opacity = 1,
  className,
  spot,
  angle,
  hue,
  sat,
  imageColour,
  imageTop,
  imageSides,
  imageLift,
  imageTone,
  rise,
  hue2,
  clear,
  upper,
  overlay,
  band = false,
  column = null,
  bloom = null,
  imageHorizon = null,
  cells,
  under,
}: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  /** The band as last measured (Look.band), sent with every look. */
  const bandRef = useRef<[number, number, number] | null>(null);
  const bandOn = useRef(band);
  bandOn.current = band;
  // A dialog over the app hides (and blurs) the page's fields: they hold still underneath it.
  const covered = useStore((s) => !!(s.ui.settings || s.ui.paletteOpen || s.ui.historyOpen || s.ui.projectPicker));
  const coveredRef = useRef(covered);
  coveredRef.current = covered;
  const syncRef = useRef<() => void>(() => {});
  const port = useRef<Port | null>(null);
  const tex = texture;
  const [ready, setReady] = useState(false);
  // Bumped when the worker fails, so every field rebuilds on the main thread.
  const [gen, setGen] = useState(0);
  const look: Look = { variant, palette, focus, gain, speed, seed, full, spot, angle, hue, sat, imageColour, imageTop, imageSides, imageLift, imageTone, rise, hue2, clear, upper, overlay, react: react ? reactGain : 0 };
  const live = useRef(look);
  /** The host's height in layout pixels as last laid out (the column's unit). */
  const hostH = useRef(0);
  const columnRef = useRef(column);
  columnRef.current = column;
  const columnOf = (): Look['column'] => {
    const c = columnRef.current;
    return c && hostH.current ? [c[0] / 2 / hostH.current, c[1] / hostH.current, c[2], c[3] == null ? undefined : c[3] / hostH.current, c[4]] : null;
  };
  const bloomRef = useRef(bloom);
  bloomRef.current = bloom;
  const bloomOf = (): Look['bloom'] => {
    const b = bloomRef.current;
    const H = hostH.current;
    return b && H ? [b[0] / H, b[1] / H, b[2], b[3] / H, b[4] / H, b[5]] : null;
  };
  const horizonRef = useRef(imageHorizon);
  horizonRef.current = imageHorizon;
  const horizonOf = (): number | undefined => {
    const h = horizonRef.current;
    return h && hostH.current ? h[0] + h[1] / hostH.current : undefined;
  };
  live.current = { ...look, ...(band ? { band: bandRef.current } : null), column: columnOf(), bloom: bloomOf(), imageHorizon: horizonOf() };
  // What the running effect reads when it (re)lays out or decides whether to move.
  const capRef = useRef(cells);
  capRef.current = cells;
  const underRef = useRef(under);
  underRef.current = under;
  const cellRef = useRef(cell);
  cellRef.current = cell;
  const texRef = useRef(tex);
  texRef.current = tex;
  const imageRef = useRef(image);
  imageRef.current = image;
  const animate = !still;
  const animRef = useRef(animate);
  animRef.current = animate;
  const pointerRef = useRef(pointer);
  pointerRef.current = pointer;
  const reactRef = useRef(react);
  reactRef.current = react;
  const awakeRef = useRef(awake);
  awakeRef.current = awake;
  const relayout = useRef<() => void>(() => {});
  const restartRef = useRef<() => void>(() => {});
  /** What the engine was last given, so a message goes out only when it changes. */
  const sent = useRef<{ tex: DitherTexture; image: ImageBitmap | null }>({ tex, image });

  useEffect(() => {
    const bump = () => setGen((g) => g + 1);
    onBroken.add(bump);
    return () => {
      onBroken.delete(bump);
    };
  }, []);

  useEffect(() => {
    const host = wrap.current;
    if (!host) return;
    // The band (see `band`): the parent is its box, the stage its width. Measured before the
    // engine starts, so its first frame already draws it where it is.
    const bandBox = bandOn.current ? host.parentElement : null;
    const bandStage = bandBox ? ((bandBox.closest('.stage') as HTMLElement | null) ?? bandBox) : null;
    const measureBand = (): boolean => {
      if (!bandBox || !bandStage) return false;
      const h = host.getBoundingClientRect();
      if (!h.width || !h.height) return false;
      const z = (host as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom || 1;
      const b = bandBox.getBoundingClientRect();
      const s = bandStage.getBoundingClientRect();
      const next: [number, number, number] = [Math.min(1, s.width / h.width), Math.min(1, Math.max(0.05, b.height / h.height)), (BAND_REF_PX * z) / h.height];
      const was = bandRef.current;
      if (was && Math.abs(was[0] - next[0]) < 1e-4 && Math.abs(was[1] - next[1]) < 1e-4 && Math.abs(was[2] - next[2]) < 1e-4) return false;
      bandRef.current = next;
      live.current = { ...live.current, band: next };
      return true;
    };
    measureBand();
    // A canvas handed to a worker cannot be taken back, so each run (mount, or the worker failing) starts with a fresh one.
    const el = document.createElement('canvas');
    host.appendChild(el);
    let disposed = false;
    const fid = ++fieldIds;
    let quality = 0;
    const onQuality = (level: number) => {
      if (disposed || level === quality) return;
      quality = level;
      host.dataset.quality = String(level);
      publishQuality(fid, level);
      resize();
    };
    const onFrame = (first: boolean, ms: number | null) => {
      if (disposed) return;
      if (first) setReady(true);
      // Frame cost, for tuning: document.querySelector('.dither').dataset.ms
      if (import.meta.env.DEV && ms != null) host.dataset.ms = ms.toFixed(2);
    };

    const forceMain = import.meta.env.DEV && !!(window as unknown as { __sableFieldMainThread?: boolean }).__sableFieldMainThread;
    const w = !forceMain && 'transferControlToOffscreen' in el ? acquireWorker() : null;
    let p: Port;
    if (w) {
      const id = ++nextId;
      const post = (m: FieldMessage, transfer?: Transferable[]) => w.postMessage(m, transfer ?? []);
      const off = el.transferControlToOffscreen();
      replies.set(id, (r) => (r.quality != null ? onQuality(r.quality) : onFrame(r.first, r.ms)));
      post({ type: 'init', id, canvas: off, texture: texRef.current, look: live.current }, [off]);
      if (imageRef.current) post({ type: 'image', id, image: imageRef.current });
      host.dataset.thread = 'worker';
      p = {
        // The atlas is a fresh bitmap per field and is handed over, not copied: a copied bitmap is
        // read back from the GPU in the posting task (tens of milliseconds for the Settings swatches).
        resize: (metrics, atlas) => post({ type: 'resize', id, metrics, atlas: atlas as ImageBitmap | undefined }, atlas instanceof ImageBitmap ? [atlas] : undefined),
        look: (l) => post({ type: 'look', id, look: l }),
        pointer: (pt) => post({ type: 'pointer', id, pointer: pt }),
        beat: (kind, x, y, strength) => post({ type: 'beat', id, kind, x, y, strength }),
        rest: (r) => post({ type: 'rest', id, rest: r }),
        clock: (a) => post({ type: 'clock', id, advance: a }),
        state: (animate, running) => post({ type: 'state', id, animate, running }),
        pressure: (ms) => post({ type: 'pressure', id, ms }),
        texture: (t) => post({ type: 'texture', id, texture: t }),
        image: (b) => post({ type: 'image', id, image: b }),
        dispose: () => {
          post({ type: 'dispose', id });
          replies.delete(id);
          releaseWorker();
        },
      };
    } else {
      const engine = FieldEngine.create(el, texRef.current, live.current, { frame: onFrame, quality: onQuality });
      if (!engine) {
        el.remove();
        return;
      }
      if (imageRef.current) engine.setImage(imageRef.current);
      host.dataset.thread = 'main';
      p = {
        resize: (m, a) => engine.resize(m, a),
        look: (l) => engine.setLook(l),
        pointer: (pt) => engine.setPointer(pt),
        beat: (kind, x, y, strength) => engine.beat(kind, x, y, strength),
        rest: (r) => engine.setRest(r),
        clock: (a) => engine.clock(a),
        state: (a, r) => engine.setState(a, r),
        pressure: (ms) => engine.setPressure(ms),
        texture: (t) => engine.setTexture(t),
        image: (b) => engine.setImage(b),
        dispose: () => engine.dispose(),
      };
    }
    port.current = p;
    sent.current = { tex: texRef.current, image: imageRef.current };

    // ── size: the canvas element is sized to whole cells, so the grid overlay lines up ──
    let rect = host.getBoundingClientRect();
    let metrics: Metrics = { width: 0, height: 0, dpr: 1, cell };
    /** What the host measured at the last layout (the engine's metrics may be the laid-out grid). */
    let asked = { width: 0, height: 0, dpr: 1, cell };
    let atlasKey = '';
    let layoutKey = '';
    // A declaration, so the quality handler above can call it.
    function resize() {
      if (!host) return;
      rect = host.getBoundingClientRect();
      // Under an interface size other than 100 % (CSS zoom on the root) the rect is in zoomed pixels
      // while the canvas's own size is zoomed again: size it in layout pixels, draw at zoom × dpr.
      const z = (host as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom || 1;
      const width = rect.width / z;
      const height = rect.height / z;
      const dpr = (window.devicePixelRatio || 1) * z;
      // Lower quality levels draw coarser cells.
      const c = Math.round(cellRef.current * QUALITY_CELL[quality]);
      const t = texRef.current;
      const img = imageRef.current != null;
      const cap = capRef.current;
      const under = underRef.current;
      const key = `${t}/${img}/${cap}/${under}`;
      if (key === layoutKey && width === asked.width && height === asked.height && dpr === asked.dpr && c === asked.cell) return;
      layoutKey = key;
      asked = { width, height, dpr, cell: c };
      const L = fieldLayout(t, img, width, height, dpr, c, cap, under);
      // Laid over another field (`under`): the engine is given the grid as it is laid out here, so it
      // cannot come to another one.
      metrics = L.top == null ? { width, height, dpr, cell: c, cap } : { width: L.cssW, height: L.cssH, dpr, cell: L.cell, cap: 1e9 };
      // The column's unit is the canvas's height: the host's, or the whole cells laid over it.
      const unit = L.top == null ? height : L.cssH;
      if (unit !== hostH.current) {
        hostH.current = unit;
        if (columnRef.current || horizonRef.current) {
          live.current = { ...live.current, column: columnOf(), bloom: bloomOf(), imageHorizon: horizonOf() };
          p.look(live.current);
        }
      }
      el.style.width = `${L.cssW}px`;
      el.style.height = `${L.cssH}px`;
      el.style.marginTop = L.top ? `${L.top}px` : '';
      host.style.setProperty('--cell', `${L.cell}px`);
      host.style.setProperty('--cell-top', `${L.top ?? 0}px`);
      p.resize(metrics);
      const A = L.atlas;
      if (!A) return;
      const k = `${A.gw}x${A.gh}@${A.dpr}/${A.font}`;
      if (k === atlasKey) return;
      atlasKey = k;
      void glyphAtlas(A.gw, A.gh, A.dpr, A.font).then(async (canvas) => {
        if (disposed || atlasKey !== k) return;
        // A worker takes its own bitmap (a canvas element cannot cross); the main thread draws from the canvas.
        const atlas = w ? (typeof createImageBitmap === 'function' ? await createImageBitmap(canvas).catch(() => null) : null) : canvas;
        if (atlas && !disposed && atlasKey === k) p.resize(metrics, atlas);
      });
    }
    relayout.current = resize;
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    // The band follows its box and the stage frame by frame as a look (no canvas resize); the
    // worker eases to it.
    const bandRo = bandBox
      ? new ResizeObserver(() => {
          if (measureBand()) p.look(live.current);
        })
      : null;
    if (bandBox && bandStage) {
      bandRo?.observe(bandBox);
      if (bandStage !== bandBox) bandRo?.observe(bandStage);
      bandRo?.observe(host);
    }

    // ── when it may run ──
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    // Fields inside a dialog are what it shows; only the page's own fields hold still under one.
    const inDialog = !!host.closest('[role="dialog"]');
    let visible = true;
    let parked = false;
    let parkTimer = 0;
    let running: boolean | null = null;
    let moving: boolean | null = null;
    let unwatch: (() => void) | null = null;
    const sync = () => {
      const next = visible && !document.hidden && !parked && !(!inDialog && coveredRef.current);
      const animate = animRef.current && !reduced.matches;
      if (next === running && animate === moving) return;
      running = next;
      moving = animate;
      p.state(animate, next);
      // Main-thread load only matters (and is only watched) while the field is moving.
      if (next && animate && !unwatch) unwatch = watchLoad((ms) => p.pressure(ms));
      else if (!(next && animate) && unwatch) {
        unwatch();
        unwatch = null;
      }
    };
    syncRef.current = sync;
    sync();

    const io = new IntersectionObserver((entries) => {
      visible = entries[0]?.isIntersecting ?? true;
      sync();
    });
    io.observe(host);
    // Focus moving into the panel browser (a <webview>) blurs the page, but the app is still in use.
    const inApp = () => document.activeElement?.tagName === 'WEBVIEW';
    const onBlur = () => {
      clearTimeout(parkTimer);
      parkTimer = window.setTimeout(() => {
        if (inApp()) return;
        parked = true;
        sync();
      }, PARK_AFTER_BLUR);
    };
    const onFocus = () => {
      clearTimeout(parkTimer);
      parked = false;
      sync();
    };
    window.addEventListener('blur', onBlur);
    // Opened without focus (a background window): hold still until it is focused.
    if (!document.hasFocus()) onBlur();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', sync);

    // The vanishing point follows the pointer by a few percent (eased inside the field).
    let aim: [number, number] | null = null;
    let lastSent = 0;
    let pending = 0;
    const flush = () => {
      pending = 0;
      lastSent = performance.now();
      p.pointer(aim);
    };
    const onPointer = (e: PointerEvent) => {
      if (!pointerRef.current || !moving || !rect.width || !rect.height) return;
      const x = (e.clientX - rect.left) / rect.width - 0.5;
      const y = (e.clientY - rect.top) / rect.height - 0.5;
      aim = [x < -0.5 ? -0.5 : x > 0.5 ? 0.5 : x, y < -0.5 ? -0.5 : y > 0.5 ? 0.5 : y];
      if (pending) return;
      const wait = POINTER_MS - (performance.now() - lastSent);
      if (wait <= 0) flush();
      else pending = window.setTimeout(flush, wait);
    };
    // Listening costs nothing until the pointer moves; the handler checks whether the field follows.
    window.addEventListener('pointermove', onPointer, { passive: true });
    // The pointer left the window: its light fades out.
    const onOut = (e: PointerEvent) => {
      if (e.relatedTarget || !aim) return;
      aim = null;
      clearTimeout(pending);
      pending = 0;
      p.pointer(null);
    };
    window.addEventListener('pointerout', onOut, { passive: true });

    // Beats (sable:field, and sable:pulse from older senders; viewport coordinates). Only a moving
    // field that reacts answers, so still fields and reduced motion stay still.
    const onBeat = (e: Event) => {
      const d = (e as CustomEvent<Partial<FieldEventDetail>>).detail;
      if (!d || typeof d.x !== 'number' || typeof d.y !== 'number') return;
      poke();
      if (!running || !moving || !reactRef.current) return;
      rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      p.beat(e.type === FIELD_EVENT && d.kind ? d.kind : 'pulse', (d.x - rect.left) / rect.width, (d.y - rect.top) / rect.height, d.strength ?? 1);
    };
    window.addEventListener(FIELD_EVENT, onBeat);
    window.addEventListener('sable:pulse', onBeat);

    // Rest: left alone with no turn running, the field eases to a still frame and stops drawing.
    const leaveRest = joinRest({ awake: () => awakeRef.current, set: (r) => p.rest(r) });
    restartRef.current = poke;

    // Development: frame sheets drive the field's clock (scratch scripts call window.__sableFields).
    const dev = import.meta.env.DEV ? ((window as unknown as { __sableFields?: Set<Port> }).__sableFields ??= new Set()) : null;
    dev?.add(p);

    return () => {
      disposed = true;
      unwatch?.();
      publishQuality(fid, null);
      p.dispose();
      port.current = null;
      syncRef.current = () => {};
      clearTimeout(parkTimer);
      clearTimeout(pending);
      ro.disconnect();
      bandRo?.disconnect();
      io.disconnect();
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('pointermove', onPointer);
      window.removeEventListener('pointerout', onOut);
      window.removeEventListener(FIELD_EVENT, onBeat);
      window.removeEventListener('sable:pulse', onBeat);
      leaveRest();
      restartRef.current = () => {};
      dev?.delete(p);
      relayout.current = () => {};
      el.remove();
    };
  }, [gen]);

  // Texture and image first, then the layout for them (effects run in this order).
  useEffect(() => {
    if (!port.current || sent.current.tex === tex) return;
    sent.current.tex = tex;
    port.current.texture(tex);
  }, [tex]);

  useEffect(() => {
    if (!port.current || sent.current.image === image) return;
    sent.current.image = image;
    port.current.image(image);
  }, [image]);

  useEffect(() => {
    relayout.current();
  }, [tex, cell, image != null, cells, under]);

  useEffect(() => {
    syncRef.current();
  }, [animate]);

  useEffect(() => {
    if (!pointer) port.current?.pointer(null);
  }, [pointer]);

  useEffect(() => {
    port.current?.look(live.current);
  }, [variant, palette, focus[0], focus[1], gain, speed, seed, full, spot?.[0], spot?.[1], spot?.[2], angle, hue, sat, imageColour, imageTop, imageSides, imageLift, imageTone, rise, hue2, clear, upper, overlay, react, reactGain, column?.[0], column?.[1], column?.[2], column?.[3], column?.[4], bloom?.[0], bloom?.[1], bloom?.[2], bloom?.[3], bloom?.[4], bloom?.[5], imageHorizon?.[0], imageHorizon?.[1]]);

  useEffect(() => {
    syncRef.current();
  }, [covered]);

  // A turn starting wakes the field; one ending restarts the rest countdown from now.
  useEffect(() => {
    restartRef.current();
  }, [awake]);

  const style = { '--cell': `${cell}px`, '--dither-opacity': opacity } as CSSProperties;
  return <div ref={wrap} className={`dither ${grid && tex === 'dither' ? 'dither-grid' : ''} ${className ?? ''}`} data-texture={tex} data-ready={ready} style={style} aria-hidden />;
}
