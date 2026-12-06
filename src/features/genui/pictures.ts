import { widgetPicture } from '@/state/actions';

/**
 * Pictures a widget points at by path (the frame's `picture` message, public/widget-frame.html): the
 * window asks the bridge (`widget.picture`, which alone decides what may be read), and hands the
 * answer to the very frame that asked. A frame names paths only; it never gets anything but a picture
 * the bridge gave for its own chat, or nothing.
 *
 * - At most `PICTURES.perFrame` distinct pictures per frame, `PICTURES.atOnce` requests in flight for
 *   every frame together (a gallery of forty does not crowd the bridge), the rest waiting in order.
 * - Nothing is kept here but the requests in flight (two frames asking for one picture at once share
 *   the answer). The bridge keeps pictures by the file's identity, size and time (thumbs.ts), so a
 *   widget drawn again is answered at once, and a picture rendered again at the same path shows new:
 *   an answer kept in the window showed the old render in every later widget.
 */

export const PICTURES = {
  perFrame: 60,
  atOnce: 3,
  /** The longest path passed on. */
  srcMax: 1024,
};

/** Widths a picture is asked at (the bridge's own steps above 160, thumbs.ts `THUMB.sizes`). */
const WIDTHS = [160, 256, 320, 480, 640, 960, 1280, 1600];

/** The width a picture drawn `w` device pixels wide is asked at. */
export function pictureWidth(w: unknown): number {
  const n = typeof w === 'number' && Number.isFinite(w) ? w : 480;
  return WIDTHS.find((s) => s >= n) ?? WIDTHS[WIDTHS.length - 1];
}

/** A frame's picture request, as the frame says it, read as untrusted: an id, a path, a width. Null when it is not one. */
export function readPictureAsk(m: { id?: unknown; src?: unknown; w?: unknown }): { id: number; src: string; size: number } | null {
  const id = m.id;
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || id > 1e6) return null;
  if (typeof m.src !== 'string' || !m.src.trim() || m.src.length > PICTURES.srcMax) return null;
  return { id, src: m.src, size: pictureWidth(m.w) };
}

/** Only a picture: what the bridge gave must be a data URL of a common picture type. */
export const isPictureData = (d: unknown): d is string => typeof d === 'string' && /^data:image\/(png|jpeg|gif|webp);base64,/.test(d);

const flying = new Map<string, Promise<string | null>>();
let running = 0;
const waiting: (() => void)[] = [];

function pump() {
  while (running < PICTURES.atOnce && waiting.length) {
    running++;
    waiting.shift()!();
  }
}

/** The picture at `src` for a widget of chat `sessionId`, `size` wide, as the bridge has it now: a data URL, or null. */
export function pictureFor(sessionId: string, src: string, size: number): Promise<string | null> {
  const key = `${sessionId}\n${size}\n${src}`;
  const known = flying.get(key);
  if (known) return known;
  const p = new Promise<string | null>((resolve) => {
    waiting.push(() => {
      widgetPicture(sessionId, src, size)
        .then((d) => resolve(isPictureData(d) ? d : null), () => resolve(null))
        .finally(() => {
          if (flying.get(key) === p) flying.delete(key);
          running--;
          pump();
        });
    });
  });
  flying.set(key, p);
  pump();
  return p;
}

/** One frame's budget: how many distinct pictures it asked for. */
export class FramePictures {
  private asked = new Set<string>();
  constructor(private readonly max = PICTURES.perFrame) {}
  /** Whether this frame may ask for `src` (one it asked before always may). */
  allow(src: string): boolean {
    if (this.asked.has(src)) return true;
    if (this.asked.size >= this.max) return false;
    this.asked.add(src);
    return true;
  }
}
