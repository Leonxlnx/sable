import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isBackdropImageId, normalizeBackdrop } from '../../shared/backdrop';
import type { BackdropImage } from '../../shared/protocol';
import type { App } from '../app';

/** Largest image the bridge stores (the UI scales to 2048 px and re-encodes, so real uploads are far smaller). */
export const MAX_BACKDROP_BYTES = 8 * 1024 * 1024;

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

/** The image type from its first bytes, or null when it is not an image this accepts. */
export function sniffImage(b: Uint8Array): string | null {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'image/gif';
  return null;
}

/**
 * Backdrop images under `<store dir>/backdrops/<id>.<ext>`. Ids are random hex made here, and a
 * file name is only ever built from a checked id and a fixed extension: nothing a caller sends
 * reaches the file system as a path.
 */
export class BackdropImages {
  readonly dir: string;

  constructor(storeDir: string) {
    this.dir = path.join(storeDir, 'backdrops');
  }

  private file(img: Pick<BackdropImage, 'id' | 'type'>) {
    if (!isBackdropImageId(img.id) || !EXT[img.type]) throw new Error('Unknown image');
    return path.join(this.dir, `${img.id}.${EXT[img.type]}`);
  }

  async add(base64: string, width: number, height: number): Promise<BackdropImage> {
    if (typeof base64 !== 'string' || !base64) throw new Error('No image data');
    // Base64 is 4/3 of the bytes: refuse oversized input before decoding it.
    if (base64.length > Math.ceil((MAX_BACKDROP_BYTES * 4) / 3) + 4) throw new Error('Image is larger than 8 MB');
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length > MAX_BACKDROP_BYTES) throw new Error('Image is larger than 8 MB');
    const type = sniffImage(bytes);
    if (!type) throw new Error('Not a PNG, JPEG, WebP or GIF image');
    const dim = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(16384, Math.round(n)) : 0);
    const img: BackdropImage = { id: randomBytes(12).toString('hex'), type, width: dim(width), height: dim(height), bytes: bytes.length, addedAt: Date.now() };
    await mkdir(this.dir, { recursive: true });
    await writeFile(this.file(img), bytes);
    return img;
  }

  async read(img: BackdropImage): Promise<string> {
    return (await readFile(this.file(img))).toString('base64');
  }

  async remove(img: BackdropImage) {
    await rm(this.file(img), { force: true });
  }

  /**
   * The images in the folder that `listed` does not name, as entries to list again, oldest first.
   * The list lives in state.json and the pictures beside it: a state.json restored from an older
   * copy, or rebuilt after damage, lost the entries of pictures that are still on disk, and Settings
   * showed none of them. Only files named as this class names them (a checked id and a fixed
   * extension) whose bytes are that kind of image, no larger than an upload may be, older than
   * `before` (an upload under way is the upload's own), and not the same bytes as a listed picture
   * or one already taken (a picture added again after it went missing is listed once). Nothing is
   * written, moved or deleted.
   */
  async unlisted(listed: readonly BackdropImage[], before: number): Promise<BackdropImage[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch {
      return [];
    }
    const ext = new Map(Object.entries(EXT).map(([type, e]) => [e, type]));
    const known = new Set(listed.map((i) => i.id));
    const candidates = names.sort().flatMap((name) => {
      const m = /^([a-f0-9]{8,64})\.([a-z]+)$/.exec(name);
      const type = m && ext.get(m[2]!);
      return m && type && !known.has(m[1]!) && isBackdropImageId(m[1]) ? [{ name, id: m[1]!, type }] : [];
    });
    // The common case, every picture listed: nothing more is read.
    if (!candidates.length) return [];
    const seen = new Set<string>();
    const digest = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
    for (const img of listed) {
      try {
        seen.add(digest(await readFile(this.file(img))));
      } catch {
        /* a listed picture whose file is gone has nothing to compare */
      }
    }
    const found: BackdropImage[] = [];
    for (const { name, id, type } of candidates) {
      try {
        const file = path.join(this.dir, name);
        const info = await stat(file);
        if (!info.isFile() || info.size > MAX_BACKDROP_BYTES || info.mtimeMs >= before) continue;
        const bytes = await readFile(file);
        if (sniffImage(bytes) !== type) continue;
        const hash = digest(bytes);
        if (seen.has(hash)) continue;
        seen.add(hash);
        const { width, height } = imageSize(bytes, type);
        found.push({ id, type, width, height, bytes: bytes.length, addedAt: Math.round(info.mtimeMs) });
      } catch {
        /* unreadable now: left alone */
      }
    }
    return found.sort((a, b) => a.addedAt - b.addedAt);
  }

  /** The folder's entries, or null when it cannot be read now (never made, locked, a share not ready). */
  async names(): Promise<Set<string> | null> {
    try {
      return new Set(await readdir(this.dir));
    } catch {
      return null;
    }
  }

  /**
   * The listed pictures whose file is in the folder's listing `names` (under its id, any extension
   * this writes), with the type that file has. An entry leaves only when the folder was read and
   * holds no file of its id: a listing that failed (`null`) knows nothing missing, and an entry not
   * in `checked` (listed after the folder was read: an upload) stays. A single failed look at one
   * file (a lock, a share not ready) once dropped a picture and moved an image backdrop elsewhere.
   */
  present(listed: readonly BackdropImage[], names: ReadonlySet<string> | null, checked?: ReadonlySet<string>): BackdropImage[] {
    if (!names) return [...listed];
    const out: BackdropImage[] = [];
    for (const img of listed) {
      if (!isBackdropImageId(img.id)) continue;
      if (checked && !checked.has(img.id)) {
        out.push(img);
        continue;
      }
      if (EXT[img.type] && names.has(`${img.id}.${EXT[img.type]}`)) {
        out.push(img);
        continue;
      }
      const type = Object.keys(EXT).find((t) => names.has(`${img.id}.${EXT[t]}`));
      if (type) out.push({ ...img, type });
    }
    return out;
  }
}

/** Width and height from an image's header (PNG, GIF, WebP, JPEG); zeros when it does not say. */
export function imageSize(b: Uint8Array, type: string): { width: number; height: number } {
  const none = { width: 0, height: 0 };
  const u16 = (i: number) => (b[i]! << 8) | b[i + 1]!;
  const le16 = (i: number) => b[i]! | (b[i + 1]! << 8);
  const u32 = (i: number) => ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;
  try {
    if (type === 'image/png' && b.length >= 24) return { width: u32(16), height: u32(20) };
    if (type === 'image/gif' && b.length >= 10) return { width: le16(6), height: le16(8) };
    if (type === 'image/webp' && b.length >= 30) {
      const kind = String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!);
      if (kind === 'VP8X') return { width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)) };
      if (kind === 'VP8 ') return { width: le16(26) & 0x3fff, height: le16(28) & 0x3fff };
      if (kind === 'VP8L') {
        const bits = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
      return none;
    }
    if (type === 'image/jpeg') {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) return none;
        const marker = b[i + 1]!;
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: u16(i + 7), height: u16(i + 5) };
        i += 2 + u16(i + 2);
      }
    }
  } catch {
    /* a short or odd header */
  }
  return none;
}

export function registerBackdrop(app: App) {
  const images = new BackdropImages(app.store.dir);
  const settings = () => app.store.state.settings;
  const find = (id: unknown) => {
    const img = isBackdropImageId(id) ? settings().backdropImages.find((i) => i.id === id) : undefined;
    if (!img) throw new Error('Unknown image');
    return img;
  };
  const changed = () => {
    app.store.saveState();
    app.emit({ type: 'settings.updated', settings: settings() });
  };

  // Pictures on disk that the list lost come back once per start, off the start-up path.
  const startedAt = Date.now();
  const restore = async () => {
    // What the folder holds decides, from one listing each time: a listed picture whose file is not
    // in the first is looked for as unlisted, so one that is back is listed again under its own id
    // (and an image backdrop keeps it); the second, read last, decides what stays and what comes back.
    const first = await images.names();
    const found = await images.unlisted(images.present(settings().backdropImages, first), startedAt);
    const checked = new Set(settings().backdropImages.map((i) => i.id));
    const now = await images.names();
    const s = settings();
    const present = images.present(s.backdropImages, now, checked);
    const listedIds = new Set(present.map((i) => i.id));
    // Read again now: an upload or a removal may have happened while the folder was read.
    const back = now ? found.filter((i) => !listedIds.has(i.id) && now.has(`${i.id}.${EXT[i.type]}`)) : [];
    const same = present.length === s.backdropImages.length && present.every((img, i) => img === s.backdropImages[i]);
    // The store keeps a chosen id the list lacks until this look: settled here, unless the folder could not be read.
    const chosen = s.backdropConfig.image;
    if (!back.length && same && (!chosen || !now || present.some((i) => i.id === chosen))) return;
    s.backdropImages = [...back, ...present];
    // An image backdrop whose picture was lost with the list shows the newest picture found again.
    const cfg = s.backdropConfig;
    const ids = s.backdropImages.map((i) => i.id);
    const image = cfg.image && ids.includes(cfg.image) ? cfg.image : cfg.source === 'image' ? (ids[ids.length - 1] ?? null) : cfg.image;
    s.backdropConfig = normalizeBackdrop({ ...cfg, image }, ids);
    if (back.length) app.log(`backdrop: listed ${back.length} picture(s) again that were on disk but missing from the list`);
    changed();
  };
  const restoring = restore().catch((err) => app.log('backdrop: could not look for unlisted pictures:', (err as Error).message));

  app.register('backdrop.add', async ({ data, width, height }) => {
    const img = await images.add(data, width, height);
    const s = settings();
    s.backdropImages = [...s.backdropImages, img];
    changed();
    return img;
  });

  app.register('backdrop.get', async ({ id }) => {
    await restoring;
    const img = find(id);
    return { id: img.id, type: img.type, data: await images.read(img) };
  });

  app.register('backdrop.remove', async ({ id }) => {
    const img = find(id);
    await images.remove(img);
    const s = settings();
    s.backdropImages = s.backdropImages.filter((i) => i.id !== img.id);
    if (s.backdropConfig.image === img.id) {
      // Show the most recent image left, or none (the backdrop then draws nothing until one is chosen).
      const next = s.backdropImages[s.backdropImages.length - 1]?.id ?? null;
      s.backdropConfig = normalizeBackdrop({ ...s.backdropConfig, image: next, source: next || s.backdropConfig.source !== 'image' ? s.backdropConfig.source : 'pattern' });
    }
    changed();
    return { ok: true };
  });
}
