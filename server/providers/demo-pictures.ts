import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';

/**
 * Pictures the Demo "renders" into a chat's folder, so a widget can show real picture files by their
 * path (the `pictures` and `oversize` scenarios). Drawn in code: a sky, a sun, layered ridges and a
 * still water line, in a palette per picture; written as plain PNG (zlib only, no dependency).
 */

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** RGB pixels (w * h * 3) as a PNG file. */
export function encodePng(w: number, h: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

type RGB = [number, number, number];

interface Scene {
  sky: [number, RGB][];
  sun: { x: number; y: number; r: number; tone: RGB };
  ridges: RGB[];
  water?: RGB;
  lights?: RGB;
}

const SCENES: Record<string, Scene> = {
  glasswater: {
    sky: [[0, [20, 28, 64]], [0.45, [74, 70, 130]], [0.7, [214, 128, 120]], [1, [244, 190, 140]]],
    sun: { x: 0.68, y: 0.6, r: 0.34, tone: [255, 226, 180] },
    ridges: [[84, 64, 112], [52, 40, 84], [30, 24, 56]],
    water: [36, 40, 78],
  },
  'sun-warden': {
    sky: [[0, [30, 46, 70]], [0.5, [120, 150, 160]], [0.78, [236, 196, 132]], [1, [250, 222, 160]]],
    sun: { x: 0.3, y: 0.66, r: 0.4, tone: [255, 240, 200] },
    ridges: [[96, 110, 112], [58, 70, 76], [26, 34, 40]],
  },
  'lantern-market': {
    sky: [[0, [8, 10, 24]], [0.55, [26, 22, 52]], [0.85, [70, 36, 60]], [1, [120, 54, 52]]],
    sun: { x: 0.52, y: 0.9, r: 0.5, tone: [255, 150, 90] },
    ridges: [[40, 26, 50], [24, 16, 34], [12, 8, 20]],
    lights: [255, 190, 110],
  },
  'tide-glass': {
    sky: [[0, [12, 36, 52]], [0.5, [40, 110, 120]], [0.8, [150, 200, 190]], [1, [210, 230, 210]]],
    sun: { x: 0.78, y: 0.42, r: 0.22, tone: [240, 255, 240] },
    ridges: [[44, 92, 100], [24, 58, 70], [10, 30, 40]],
    water: [20, 60, 76],
  },
  'ember-pass': {
    sky: [[0, [36, 12, 18]], [0.5, [110, 36, 34]], [0.8, [220, 110, 60]], [1, [250, 180, 90]]],
    sun: { x: 0.5, y: 0.72, r: 0.3, tone: [255, 220, 150] },
    ridges: [[90, 34, 36], [56, 20, 26], [28, 10, 16]],
  },
};

/** The pictures the Demo's scenarios name, by file name (without the folder). */
export const RENDERS = Object.keys(SCENES).map((k) => `${k}.png`);

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function skyAt(stops: [number, RGB][], t: number): RGB {
  for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) return mix(stops[i - 1][1], stops[i][1], (t - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]));
  return stops[stops.length - 1][1];
}

/** One scene drawn at `w` by `h`. */
export function drawScene(name: string, w = 960, h = 600): Buffer {
  const sc = SCENES[name];
  const px = new Uint8Array(w * h * 3);
  let seed = name.length * 7919;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const phase = [rnd() * 6, rnd() * 6, rnd() * 6];
  const ridge = (k: number, x: number) => {
    const base = 0.5 + k * 0.1;
    const amp = 0.08 + k * 0.03;
    return base - amp * (0.55 * Math.sin(x * (5 + k) + phase[k]) + 0.3 * Math.sin(x * (13 + 3 * k) + phase[k] * 2) + 0.15 * Math.sin(x * 37 + k));
  };
  const waterTop = sc.water ? 0.8 : 2;
  const lights: [number, number][] = [];
  if (sc.lights) for (let i = 0; i < 90; i++) lights.push([rnd(), 0.74 + rnd() * 0.22]);
  for (let y = 0; y < h; y++) {
    const ty = y / h;
    for (let x = 0; x < w; x++) {
      const tx = x / w;
      // Water mirrors the sky above its line, a little darker.
      const my = ty > waterTop ? waterTop - (ty - waterTop) * 1.6 : ty;
      let c = skyAt(sc.sky, Math.max(0, my));
      const dx = (tx - sc.sun.x) * (w / h);
      const dy = my - sc.sun.y;
      const d = Math.sqrt(dx * dx + dy * dy) / sc.sun.r;
      if (d < 1) c = mix(c, sc.sun.tone, (1 - d) * (1 - d) * 0.85);
      for (let k = 0; k < sc.ridges.length; k++) if (my > ridge(k, tx)) c = mix(sc.ridges[k], c, 0.12 * (1 - k / sc.ridges.length));
      if (ty > waterTop) {
        c = mix(c, sc.water!, 0.45);
        // A few still lines on the water.
        if (Math.abs(Math.sin(ty * 220 + Math.sin(tx * 9) * 2)) > 0.985) c = mix(c, [255, 255, 255], 0.08);
      }
      const n = (rnd() - 0.5) * 3;
      const o = (y * w + x) * 3;
      px[o] = Math.max(0, Math.min(255, c[0] + n));
      px[o + 1] = Math.max(0, Math.min(255, c[1] + n));
      px[o + 2] = Math.max(0, Math.min(255, c[2] + n));
    }
  }
  for (const [lx, ly] of lights) {
    const cx = Math.round(lx * w);
    const cy = Math.round(ly * h);
    for (let y = cy - 3; y <= cy + 3; y++)
      for (let x = cx - 3; x <= cx + 3; x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const f = Math.max(0, 1 - Math.hypot(x - cx, y - cy) / 3.4);
        const o = (y * w + x) * 3;
        const l = sc.lights!;
        px[o] = px[o] + (l[0] - px[o]) * f;
        px[o + 1] = px[o + 1] + (l[1] - px[o + 1]) * f;
        px[o + 2] = px[o + 2] + (l[2] - px[o + 2]) * f;
      }
  }
  return encodePng(w, h, px);
}

/**
 * Writes the Demo's renders into `<cwd>/renders/` (only those not there yet); the folder's name relative
 * to the chat. Never into the home folder itself or a drive's root (a Demo chat started with no folder of
 * its own there): its widget then shows the frame's placeholders.
 */
export function writeRenders(cwd: string): string {
  const at = path.resolve(cwd);
  const same = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (!cwd || same(at, path.resolve(homedir())) || same(at, path.parse(at).root)) return 'renders';
  const dir = path.join(cwd, 'renders');
  mkdirSync(dir, { recursive: true });
  for (const name of Object.keys(SCENES)) {
    const file = path.join(dir, `${name}.png`);
    if (!existsSync(file)) writeFileSync(file, drawScene(name));
  }
  return 'renders';
}
