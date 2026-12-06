import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync, statSync, type Stats } from 'node:fs';
import { mkdtemp, open as openFile, rm, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { App } from '../app';
import type { SessionSnapshot } from '../../shared/protocol';
import { within } from '../core/handed';
import { chatFileStat } from './files';
import { grantFor } from './phone-guard';

/**
 * Small pictures of the files an agent hands over (`file.thumb`, and `phone.thumb` through it): the
 * file cards' sheets on the desktop, the file rows on the phone.
 *
 * - Only a file a finished share step lists, by the step and its place in the list; nothing else on
 *   the computer can be read this way. Two rules (`pictureOf`):
 *   - the desktop's card (`file.thumb`, `currentFile`): the file as it is now at the place the step
 *     lists, in the chat's folder, or outside it only at the very place the person allowed for that
 *     share; never through a link from the folder that leads out;
 *   - the phone's row (`phone.thumb`, `thumbFile`): exactly a phone download link's rule
 *     (phone-guard.ts `grantFor`): the very file the step handed over, unchanged, else no picture;
 *     and made only of bytes that are the SHA-256 the share recorded (what is read, and what is
 *     copied for a renderer, is hashed and compared), kept by that digest. A share without one
 *     (too big, changed while it was read, from before Sable kept one) has no picture on the phone.
 * - Where it comes from, cheapest for the bridge first:
 *   1. a small picture of a common type (PNG, JPEG, GIF, WebP, by its bytes) is given as it is
 *      (`THUMB.inline`: the window decodes it, off the bridge);
 *   2. a PDF's first page by Windows' own PDF renderer (Windows.Data.Pdf, in a short-lived
 *      PowerShell: its own process);
 *   3. the desktop shell's host (`ThumbHost`, electron/thumbs.ts: Windows' own thumbnail of a
 *      picture, a video, a document, anything Explorer shows one for). Electron makes it on the main
 *      process, where the bridge runs, and holds it meanwhile (about 70 to 150 ms a file, 300 to 400
 *      for the first one; it is given a private copy, so Windows' own cache of thumbnails does not
 *      help, and the picture is kept here instead): one at a time, with a breather between
 *      (`THUMB.hostGap`), so a share of many files never adds up to one long hold;
 *      A widget's picture (widget-pictures.ts, `thumb` with `offThread`) never goes that way first:
 *      measured in the packaged app (cook/stills/genui2/measure-before.json), the shell's
 *      thumbnail of a 1080p to 4K PNG held the main process 90 to 630 ms a picture at every width,
 *      twelve in a row (a file card's share is a few files; a gallery is a dozen). Such a picture is scaled in a process of its own (`windowsScaledPicture`:
 *      GDI+ in a short-lived PowerShell, as the PDF page is), at most `THUMB.copies` at once; the
 *      shell is asked only for what that cannot read (WebP, HEIC, AVIF);
 *   4. a bigger picture file of a common type, up to `THUMB.fileMax`, as it is (a dev or standalone
 *      bridge has no shell). Otherwise none (`null`).
 * - Made of the very file that was checked: each time it is opened the handle must be that file (its
 *   volume and exact id, size and time); a picture is read from the handle (never more than its
 *   size), and a renderer that takes a path (the PDF renderer, the shell) gets a private copy made
 *   from the handle (`THUMB.copyMax`), so what replaces the file at its path meanwhile is never drawn.
 *   Copies are made only within their room (`THUMB.copies` at once, `THUMB.copyBytes` together),
 *   taken before the file is opened and given back once the copy is removed, on every path.
 * - Kept by the checked file (path, volume and id, size, time) and width (`THUMB.entries`,
 *   `THUMB.bytes`): another file at the same path with the same size and time is pictured anew. One
 *   picture per file is made at a time; one PDF is drawn at a time and the shell makes one at a time,
 *   each in its own lane, so a small picture never waits behind a PDF or a video.
 */

export type ThumbKind = 'image' | 'pdf' | 'video' | 'doc';

/** A picture made of a file: PNG or JPEG bytes. */
export interface ThumbImage {
  mime: 'image/png' | 'image/jpeg';
  data: Buffer;
}

/** The desktop shell's thumbnails (electron/thumbs.ts). */
export interface ThumbHost {
  /** A picture of the file at most `px` wide, or null when Windows has none for it. */
  thumbnail(file: string, px: number): Promise<ThumbImage | null>;
}

export const THUMB = {
  /** Widths a picture is made at: the width asked for rounds up to one of these. */
  sizes: [96, 160, 256, 320, 480] as const,
  /** And for a widget's pictures (widget-pictures.ts), drawn as wide as the column. */
  wide: [640, 960, 1280, 1600] as const,
  /** A picture file this small is given as it is, before the shell is asked: for a sheet (`large`, 256 px and up) or a row (`small`). */
  inline: { small: 256 * 1024, large: 1536 * 1024 },
  /** The biggest picture file given as it is when nothing else made one. */
  fileMax: 3 * 1024 * 1024,
  /** Time between two of the shell's pictures (each holds the main process). */
  hostGap: 120,
  /** Pictures kept, and their bytes together (as data URLs). */
  entries: 200,
  bytes: 32 * 1024 * 1024,
  /** A PDF's page has this long to be drawn. */
  pdfMs: 15_000,
  /** A page is drawn at most this many times as tall as it is wide (only its top shows), within `pixels`, and its PNG within `png` bytes. */
  pageTall: 2,
  /** A picture scaled in a process of its own (`windowsScaledPicture`) is at most this many times as tall as the width asked for. */
  scaleTall: 4,
  pixels: 2_000_000,
  png: 4 * 1024 * 1024,
  /** The biggest file copied for a renderer that takes a path (a PDF's page, the shell's thumbnail); a bigger one gets none. */
  copyMax: 256 * 1024 * 1024,
  /**
   * Private copies that may exist at once, and their bytes together: a copy takes its room before its
   * file is opened and keeps it until it is removed (after its renderer), first come first served.
   */
  copies: 2,
  copyBytes: 512 * 1024 * 1024,
  /**
   * The most pixels a picture file may declare (its header's width times height): one that declares
   * more is given to nobody, neither as it is (the window or the phone would decode it whole: a 1 MB
   * PNG can declare tens of thousands of pixels a side) nor to the shell. Read from the first bytes,
   * before anything is read whole.
   */
  maxPixels: 40_000_000,
};

const KINDS: [RegExp, ThumbKind][] = [
  [/\.(png|jpe?g|jfif|gif|webp|bmp|tiff?|heic|heif|avif|ico)$/i, 'image'],
  [/\.pdf$/i, 'pdf'],
  [/\.(mp4|m4v|mov|webm|mkv|avi|wmv|mpe?g|3gp)$/i, 'video'],
  [/\.(docx|pptx|xlsx|psd)$/i, 'doc'],
];

/** The kind of picture a file may have, by its name; null for anything else (no picture is tried). */
export function thumbKind(name: string): ThumbKind | null {
  for (const [re, kind] of KINDS) if (re.test(name)) return kind;
  return null;
}

/** The width a picture is made at for a width asked for (`wide`: up to a widget's widest, `THUMB.wide`). */
export function thumbSize(px?: unknown, wide = false): number {
  const n = typeof px === 'number' && Number.isFinite(px) ? px : 320;
  const steps: readonly number[] = wide ? [...THUMB.sizes, ...THUMB.wide] : THUMB.sizes;
  return steps.find((s) => s >= n) ?? steps[steps.length - 1];
}

/** A shared file as a thumbnail may read it: the file that was checked. */
export interface ThumbFile {
  path: string;
  size: number;
  mtimeMs: number;
  /** The volume it is on and its exact id (decimal): the picture is made of that very file (absent: not checked). */
  dev?: number;
  fileId?: string;
  /** The phone's rule: the SHA-256 the share recorded of its bytes. A picture is made only of bytes that are it, and kept by it. */
  sha256?: string;
  /** The phone's rule: why the share has no digest (absent, with no `sha256`: it may still be being read). */
  unhashed?: 'big' | 'changed' | 'unreadable';
}

/**
 * The phone's rule: file `index` of share step `itemId` exactly as a phone's download link has it
 * (phone-guard.ts `grantFor`, one place for those rules): the very file the step handed over,
 * unchanged, with the digest the share recorded of its bytes. Throws a plain sentence otherwise.
 */
export function thumbFile(snap: Pick<SessionSnapshot, 'session' | 'items'>, itemId: string, index: number): ThumbFile {
  const grant = grantFor(snap, itemId, index, '');
  return { path: grant.path, size: grant.size, mtimeMs: grant.mtimeMs, dev: grant.dev, fileId: grant.fileId, ...(grant.sha256 ? { sha256: grant.sha256 } : {}), ...(grant.unhashed ? { unhashed: grant.unhashed } : {}) };
}

/** The bytes are the ones the share recorded (always, when there is no record to hold them to: the desktop's rule). */
const recorded = (file: ThumbFile, data: Buffer) => !file.sha256 || createHash('sha256').update(data).digest('hex') === file.sha256;

const samePath = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * The desktop's rule: file `index` of share step `itemId` as it is now at the place the step lists
 * (rewritten since, the card shows it as it is): only a share that went through, only a file it
 * lists, a regular file, in the chat's folder (links followed), or outside it only at the very place
 * the person allowed for that share (`handed[index].granted`); a link from the folder that leads out
 * is refused. Throws a plain sentence otherwise (the same sentences as `grantFor`).
 */
export function currentFile(snap: Pick<SessionSnapshot, 'session' | 'items'>, itemId: string, index: number): ThumbFile {
  const item = snap.items.find((i) => i.id === itemId);
  const share = item?.type === 'tool' && item.kind === 'share' ? item : undefined;
  if (!share || !Number.isInteger(index) || index < 0) throw new Error('That file is not in this chat.');
  if (share.status !== 'done') throw new Error('That file was not shared.');
  const file = share.detail.files?.[index];
  if (!file || typeof file.path !== 'string' || !file.path) throw new Error('That file is not in this chat.');
  const cwd = snap.session.cwd;
  const listed = path.resolve(cwd, file.path);
  let real: string;
  let st: Stats;
  let exact: bigint;
  try {
    real = realpathSync(listed);
    st = statSync(real);
    exact = statSync(real, { bigint: true }).ino;
  } catch {
    throw new Error('That file is no longer on the computer.');
  }
  if (!st.isFile()) throw new Error('That file is no longer on the computer.');
  let root: string | undefined;
  try {
    root = realpathSync(cwd);
  } catch {
    /* the chat's folder is gone: nothing counts as inside it */
  }
  if (!root || !within(root, real)) {
    const handed = Array.isArray(share.handed) ? share.handed[index] : undefined;
    if (!handed?.granted || !samePath(real, handed.path)) throw new Error(within(path.resolve(cwd), listed) ? 'That file is a link to another place.' : "That file is outside the chat's folder.");
  }
  return { path: real, size: st.size, mtimeMs: st.mtimeMs, dev: st.dev, fileId: exact.toString() };
}

// ── the checked file, read from its handle ──

/** The checked file opened: the handle must be that very file (volume and exact id when known, size, time), else null. */
async function openChecked(file: ThumbFile): Promise<FileHandle | null> {
  let fh: FileHandle | undefined;
  try {
    fh = await openFile(file.path, 'r');
    const st = await fh.stat();
    const exact = file.fileId !== undefined ? (await fh.stat({ bigint: true })).ino.toString() : undefined;
    if (st.isFile() && st.size === file.size && st.mtimeMs === file.mtimeMs && exact === file.fileId && (file.dev === undefined || st.dev === file.dev)) return fh;
  } catch {
    /* gone or locked: no picture this time */
  }
  await fh?.close().catch(() => {});
  return null;
}

/** The handle's file, `size` bytes and never more (one byte over is read to see it grew): null when it is not that size now. */
async function readCapped(fh: FileHandle, size: number): Promise<Buffer | null> {
  const buf = Buffer.alloc(size + 1);
  let got = 0;
  while (got < buf.length) {
    const { bytesRead } = await fh.read(buf, got, buf.length - got, got);
    if (!bytesRead) break;
    got += bytesRead;
  }
  return got === size ? buf.subarray(0, size) : null;
}

/**
 * A private copy of the checked file for a renderer that takes a path, made from its handle; null
 * over `max`. Throws when the file changed while it was copied, or (the phone's rule) when what was
 * copied is not the bytes the share recorded: the renderer is never given other bytes.
 */
async function copyOut(fh: FileHandle, file: ThumbFile, max: number): Promise<{ dir: string; file: string } | null> {
  if (!(file.size > 0 && file.size <= max)) return null;
  const dir = await mkdtemp(path.join(tmpdir(), 'sable-thumb-'));
  // Its own name (a renderer may go by the extension), in a folder of its own.
  const to = path.join(dir, path.basename(file.path) || 'file');
  try {
    const out = await openFile(to, 'wx');
    try {
      const hash = file.sha256 ? createHash('sha256') : null;
      const buf = Buffer.allocUnsafe(Math.min(1024 * 1024, file.size + 1));
      let off = 0;
      for (;;) {
        const want = Math.min(buf.length, file.size + 1 - off);
        if (want <= 0) break;
        const { bytesRead } = await fh.read(buf, 0, want, off);
        if (!bytesRead) break;
        hash?.update(buf.subarray(0, bytesRead));
        for (let w = 0; w < bytesRead; ) w += (await out.write(buf, w, bytesRead - w)).bytesWritten;
        off += bytesRead;
      }
      // All of it and no more, and written to by nobody meanwhile (a write moves its time).
      const st = await fh.stat();
      if (off !== file.size || st.size !== file.size || st.mtimeMs !== file.mtimeMs) throw new Error('The file changed while it was read.');
      if (hash && hash.digest('hex') !== file.sha256) throw new Error('The file is not what was shared.');
    } finally {
      await out.close();
    }
    return { dir, file: to };
  } catch (err) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

/** A PNG's width and height from its header, or null when it has none. */
export function pngSize(b: Buffer): { w: number; h: number } | null {
  return pictureType(b) === 'image/png' && b.length >= 24 && b.toString('latin1', 12, 16) === 'IHDR' ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20) } : null;
}

/** Reads `len` bytes at `off` (fewer at the file's end). */
type ReadAt = (off: number, len: number) => Promise<Buffer>;

/**
 * The width and height a picture file declares in its header (PNG, GIF, WebP, JPEG), read from its
 * first bytes and, for a JPEG, its segment headers: never the whole file. Null for another kind of
 * file; `'unknown'` for one of these whose header does not say (cut short, no frame header before its
 * data: nothing a decoder could draw either); `'unread'` for a JPEG whose frame header was not reached
 * within the segments looked at.
 */
export async function pictureSize(read: ReadAt): Promise<{ w: number; h: number } | 'unknown' | 'unread' | null> {
  const b = await read(0, 32);
  const type = pictureType(b);
  if (!type) return null;
  if (type === 'image/png') return pngSize(b) ?? 'unknown';
  if (type === 'image/gif') return b.length >= 10 ? { w: b.readUInt16LE(6), h: b.readUInt16LE(8) } : 'unknown';
  if (type === 'image/webp') {
    if (b.length < 30) return 'unknown';
    const kind = b.toString('latin1', 12, 16);
    if (kind === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (kind === 'VP8L' && b[20] === 0x2f) {
      const v = b.readUInt32LE(21);
      return { w: 1 + (v & 0x3fff), h: 1 + ((v >>> 14) & 0x3fff) };
    }
    if (kind === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    return 'unknown';
  }
  // JPEG: from segment to segment up to the frame header (SOF0 to SOF15, but not DHT, JPG or DAC).
  let off = 2;
  for (let i = 0; i < 400; i++) {
    const s = await read(off, 9);
    if (s.length < 4 || s[0] !== 0xff) return 'unknown';
    const marker = s[1];
    // Fill bytes before a marker, and markers that stand alone.
    if (marker === 0xff) {
      off += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      off += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return 'unknown';
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return s.length >= 9 ? { w: s.readUInt16BE(7), h: s.readUInt16BE(5) } : 'unknown';
    const len = s.readUInt16BE(2);
    if (len < 2) return 'unknown';
    off += 2 + len;
  }
  return 'unread';
}

/** A picture whose header declares more than `max` pixels, or a JPEG whose size could not be reached. */
async function tooManyPixels(fh: FileHandle, max: number): Promise<boolean> {
  const at = await pictureSize(async (off, len) => {
    const buf = Buffer.alloc(len);
    const { bytesRead } = await fh.read(buf, 0, len, off);
    return buf.subarray(0, bytesRead);
  });
  if (at === null || at === 'unknown') return false;
  return at === 'unread' || at.w * at.h > max;
}

/** The type of picture these bytes are (by their first bytes, never by the name), or null. */
export function pictureType(b: Buffer): 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | null {
  if (b.length >= 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'image/gif';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// ── a PDF's first page, by Windows' own renderer ──

/**
 * Draws page 1 of the PDF in `SABLE_THUMB_SRC` at `SABLE_THUMB_PX` wide (in the process's own scale)
 * and writes it to stdout as base64 PNG. The path comes in the environment, never in the script.
 * A page taller than `SABLE_THUMB_TALL` times its width is drawn only down to there (its top, at the
 * same scale: only the top shows), so the bitmap stays within a bounded height; a PNG over
 * `SABLE_THUMB_BYTES` is refused before it is copied out.
 */
const PDF_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$ext = [System.WindowsRuntimeSystemExtensions].GetMethods()
$asOp = $ext | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation${'`'}1' } | Select-Object -First 1
$asAct = $ext | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1
function Wait-Op($op, [Type]$t) { $task = $asOp.MakeGenericMethod($t).Invoke($null, @($op)); if (-not $task.Wait(10000)) { throw 'timeout' }; $task.Result }
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:SABLE_THUMB_SRC)) ([Windows.Storage.StorageFile])
$doc = Wait-Op ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
$page = $doc.GetPage(0)
$w = [double]$page.Size.Width
$h = [double]$page.Size.Height
if (-not ($w -gt 0 -and $h -gt 0)) { throw 'no page' }
$px = [double]$env:SABLE_THUMB_PX
$maxH = $px * [double]$env:SABLE_THUMB_TALL
$scale = $px / $w
$outH = $h * $scale
$opts = New-Object Windows.Data.Pdf.PdfPageRenderOptions
if ($outH -gt $maxH) {
  $opts.SourceRect = New-Object Windows.Foundation.Rect(0, 0, $w, ($maxH / $scale))
  $outH = $maxH
}
$opts.DestinationWidth = [uint32]$px
$opts.DestinationHeight = [uint32][Math]::Max(1, [Math]::Round($outH))
$stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
$task = $asAct.Invoke($null, @($page.RenderToStreamAsync($stream, $opts)))
if (-not $task.Wait(10000)) { throw 'timeout' }
if ($stream.Size -gt [uint64]$env:SABLE_THUMB_BYTES) { throw 'too big' }
$read = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream.GetInputStreamAt(0))
$ms = New-Object System.IO.MemoryStream
$read.CopyTo($ms)
[Console]::Out.Write([Convert]::ToBase64String($ms.ToArray()))
`;

/** Page 1 of a PDF as a PNG, drawn by Windows (Windows.Data.Pdf); null where that is not there or fails. */
export function windowsPdfPage(file: string, px: number): Promise<ThumbImage | null> {
  if (process.platform !== 'win32') return Promise.resolve(null);
  // The script goes in on stdin behind a short constant command line, as `windowsScaledPicture`'s:
  // as `-EncodedCommand` the first start held the main thread for seconds inside `spawn`.
  return new Promise((resolve) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '& ([scriptblock]::Create([Console]::In.ReadToEnd()))'],
      {
        env: { ...process.env, SABLE_THUMB_SRC: file, SABLE_THUMB_PX: String(px), SABLE_THUMB_TALL: String(THUMB.pageTall), SABLE_THUMB_BYTES: String(THUMB.png) },
        timeout: THUMB.pdfMs,
        maxBuffer: Math.ceil((THUMB.png * 4) / 3) + 1024,
        windowsHide: true,
      },
      (err, stdout) => {
        if (err) return resolve(null);
        const data = Buffer.from(String(stdout).trim(), 'base64');
        // Within its bounds, also as Windows scaled it (the process's own scale).
        const at = pngSize(data);
        resolve(at && at.w * at.h <= THUMB.pixels && data.length <= THUMB.png ? { mime: 'image/png', data } : null);
      },
    );
    child.stdin?.on('error', () => {});
    child.stdin?.end(PDF_SCRIPT);
  });
}

// ── a picture scaled in a process of its own ──

/**
 * Scales the picture in `SABLE_THUMB_SRC` to at most `SABLE_THUMB_PX` wide (never up, and at most
 * `SABLE_THUMB_TALL` times that tall) with GDI+ and writes `jpeg:` or `png:` and its base64 to stdout:
 * a JPEG, or a PNG when the picture has see-through parts (its format has alpha and a 64 px copy of
 * it shows some). A photo is turned as its EXIF orientation says. A picture of more than
 * `SABLE_THUMB_PIXELS`, or a result over `SABLE_THUMB_BYTES`, is refused.
 */
const SCALE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$img = [System.Drawing.Image]::FromFile($env:SABLE_THUMB_SRC)
try {
  if ($img.PropertyIdList -contains 0x0112) {
    $flip = switch ([int]$img.GetPropertyItem(0x0112).Value[0]) { 2 { 'RotateNoneFlipX' } 3 { 'Rotate180FlipNone' } 4 { 'Rotate180FlipX' } 5 { 'Rotate90FlipX' } 6 { 'Rotate90FlipNone' } 7 { 'Rotate270FlipX' } 8 { 'Rotate270FlipNone' } default { $null } }
    if ($flip) { $img.RotateFlip([System.Drawing.RotateFlipType]$flip) }
  }
  $w = $img.Width
  $h = $img.Height
  if ($w -lt 1 -or $h -lt 1 -or ([int64]$w * $h) -gt [int64]$env:SABLE_THUMB_PIXELS) { throw 'size' }
  $px = [double]$env:SABLE_THUMB_PX
  $s = [Math]::Min(1.0, [Math]::Min($px / $w, ($px * [double]$env:SABLE_THUMB_TALL) / $h))
  $nw = [Math]::Max(1, [int][Math]::Round($w * $s))
  $nh = [Math]::Max(1, [int][Math]::Round($h * $s))
  $at = New-Object System.Drawing.Imaging.ImageAttributes
  $at.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
  function Draw([int]$dw, [int]$dh, $format) {
    $b = New-Object System.Drawing.Bitmap($dw, $dh, $format)
    $g = [System.Drawing.Graphics]::FromImage($b)
    $g.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.DrawImage($img, (New-Object System.Drawing.Rectangle(0, 0, $dw, $dh)), 0, 0, $w, $h, [System.Drawing.GraphicsUnit]::Pixel, $at)
    $g.Dispose()
    , $b
  }
  $argb = [System.Drawing.Imaging.PixelFormat]::Format32bppArgb
  $clear = $false
  if ([System.Drawing.Image]::IsAlphaPixelFormat($img.PixelFormat)) {
    $small = Draw 64 64 $argb
    $bits = $small.LockBits((New-Object System.Drawing.Rectangle(0, 0, 64, 64)), [System.Drawing.Imaging.ImageLockMode]::ReadOnly, $argb)
    $bytes = New-Object byte[] (64 * 64 * 4)
    [System.Runtime.InteropServices.Marshal]::Copy($bits.Scan0, $bytes, 0, $bytes.Length)
    $small.UnlockBits($bits)
    $small.Dispose()
    for ($i = 3; $i -lt $bytes.Length; $i += 4) { if ($bytes[$i] -lt 250) { $clear = $true; break } }
  }
  $ms = New-Object System.IO.MemoryStream
  if ($clear) {
    $bmp = Draw $nw $nh $argb
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $kind = 'png'
  } else {
    $bmp = Draw $nw $nh ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
    $ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [int64]86)
    $bmp.Save($ms, $enc, $ep)
    $kind = 'jpeg'
  }
  $bmp.Dispose()
  if ($ms.Length -gt [int64]$env:SABLE_THUMB_BYTES) { throw 'too big' }
  [Console]::Out.Write($kind + ':' + [Convert]::ToBase64String($ms.ToArray()))
} finally {
  $img.Dispose()
}
`;

/**
 * A picture file scaled to at most `px` wide, in a process of its own (GDI+ in PowerShell: PNG, JPEG,
 * GIF, BMP, TIFF): a JPEG, or a PNG when it has see-through parts. Null where that is not there, the
 * file is none of those, or it fails. Nothing of it runs on the bridge's thread but starting the
 * process and reading its answer. The script goes in on stdin behind a short, constant command line:
 * as `-EncodedCommand` the first start of the process held the main thread for 0.9 to 3.6 s (profiled
 * in the packaged app: all of it inside `spawn`, where the command line is inspected before the
 * process exists), with stdin a start costs what any process does.
 */
export function windowsScaledPicture(file: string, px: number): Promise<ThumbImage | null> {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '& ([scriptblock]::Create([Console]::In.ReadToEnd()))'],
      {
        env: { ...process.env, SABLE_THUMB_SRC: file, SABLE_THUMB_PX: String(px), SABLE_THUMB_TALL: String(THUMB.scaleTall), SABLE_THUMB_PIXELS: String(THUMB.maxPixels), SABLE_THUMB_BYTES: String(THUMB.png) },
        timeout: THUMB.pdfMs,
        maxBuffer: Math.ceil((THUMB.png * 4) / 3) + 1024,
        windowsHide: true,
      },
      (err, stdout) => {
        if (err) return resolve(null);
        const m = /^(jpeg|png):([A-Za-z0-9+/=]+)$/.exec(String(stdout).trim());
        if (!m) return resolve(null);
        const data = Buffer.from(m[2], 'base64');
        const mime: ThumbImage['mime'] = m[1] === 'png' ? 'image/png' : 'image/jpeg';
        // What it says it is, by its bytes, and within its bounds.
        resolve(data.length && data.length <= THUMB.png && pictureType(data) === mime ? { mime, data } : null);
      },
    );
    child.stdin?.on('error', () => {});
    child.stdin?.end(SCALE_SCRIPT);
  });
}

// ── the pictures ──

export interface ThumbOptions {
  host?: ThumbHost;
  /** A PDF's first page (tests replace it; `null`: none). */
  pdf?: ((file: string, px: number) => Promise<ThumbImage | null>) | null;
  /** A widget's picture scaled off the bridge's thread (tests replace it; `null`: none). */
  scale?: ((file: string, px: number) => Promise<ThumbImage | null>) | null;
  fileMax?: number;
  /** Pictures given as they are before the shell is asked (`THUMB.inline`). */
  inline?: { small: number; large: number };
  /** The biggest file copied for the PDF renderer or the shell (`THUMB.copyMax`). */
  copyMax?: number;
  /** Private copies at once, and their bytes together (`THUMB.copies`, `THUMB.copyBytes`). */
  copies?: number;
  copyBytes?: number;
  /** The most pixels a picture may declare (`THUMB.maxPixels`). */
  maxPixels?: number;
}

/** Room for private copies: at most `slots` at once and `bytes` together, given in the order asked. */
class CopyRoom {
  private held = 0;
  private used = 0;
  private waiting: { bytes: number; go: (release: () => void) => void }[] = [];

  constructor(
    private readonly slots: number,
    private readonly bytes: number,
  ) {}

  /** Waits for room for a copy of `bytes`; the release it gives back is safe to call more than once. */
  take(bytes: number): Promise<() => void> {
    return new Promise((go) => {
      this.waiting.push({ bytes, go });
      this.pump();
    });
  }

  private pump() {
    while (this.waiting.length) {
      const next = this.waiting[0];
      // With nothing held the next always goes (a copy is never bigger than the room).
      if (this.held > 0 && (this.held >= this.slots || this.used + next.bytes > this.bytes)) return;
      this.waiting.shift();
      this.held++;
      this.used += next.bytes;
      let given = false;
      next.go(() => {
        if (given) return;
        given = true;
        this.held--;
        this.used -= next.bytes;
        this.pump();
      });
    }
  }
}

const dataUrl = (mime: string, data: Buffer) => `data:${mime};base64,${data.toString('base64')}`;

export class Thumbs {
  host?: ThumbHost;
  /** Pictures made, newest last: key -> data URL, or null when the file has none. */
  private kept = new Map<string, string | null>();
  private keptBytes = 0;
  /** The picture being made of each file now (by its path). */
  private making = new Map<string, Promise<unknown>>();
  /** How many pictures were made (not taken from what is kept). */
  made = 0;
  private readonly pdf: ((file: string, px: number) => Promise<ThumbImage | null>) | null;
  private readonly scale: ((file: string, px: number) => Promise<ThumbImage | null>) | null;
  private readonly fileMax: number;
  private readonly inline: { small: number; large: number };
  private readonly copyMax: number;
  private readonly maxPixels: number;
  private readonly room: CopyRoom;

  constructor(opts: ThumbOptions = {}) {
    this.host = opts.host;
    this.pdf = opts.pdf === undefined ? windowsPdfPage : opts.pdf;
    this.scale = opts.scale === undefined ? (process.platform === 'win32' ? windowsScaledPicture : null) : opts.scale;
    this.fileMax = opts.fileMax ?? THUMB.fileMax;
    this.inline = opts.inline ?? THUMB.inline;
    this.maxPixels = opts.maxPixels ?? THUMB.maxPixels;
    const bytes = Math.max(1, opts.copyBytes ?? THUMB.copyBytes);
    // A copy always fits the room.
    this.copyMax = Math.min(opts.copyMax ?? THUMB.copyMax, bytes);
    this.room = new CopyRoom(Math.max(1, Math.floor(opts.copies ?? THUMB.copies)), bytes);
  }

  /**
   * A picture of the file that was checked at `px` wide (a data URL), or null when there is none.
   * `offThread`: a picture too big to give as it is is scaled in a process of its own before the shell
   * is asked (a widget's pictures: many at once, at any width).
   */
  async thumb(file: ThumbFile, px: number, offThread = false): Promise<string | null> {
    const kind = thumbKind(file.path);
    if (!kind) return null;
    // By the very file: another one at the same path with the same size and time is another picture;
    // and by the bytes a share recorded (the phone's rule), so a picture made for other bytes is never given.
    const stamp = `${file.path}\n${file.dev ?? ''}:${file.fileId ?? ''}\n${file.size}\n${file.mtimeMs}\n${file.sha256 ?? ''}\n`;
    const key = stamp + px;
    const hit = this.take(key);
    if (hit !== undefined) return hit;
    // One picture of a file at a time: a second ask waits for the first and usually finds it kept.
    const before = this.making.get(file.path) ?? Promise.resolve();
    const run = before.then(async () => {
      const again = this.take(key);
      if (again !== undefined) return again;
      const data = await this.make(file, kind, px, offThread);
      // Not read as it was checked (gone, locked, changed): none this time, and nothing is kept.
      if (data === undefined) return null;
      this.keep(key, stamp, file.path, data);
      return data;
    });
    const settled = run.catch(() => {});
    this.making.set(file.path, settled);
    void settled.then(() => {
      if (this.making.get(file.path) === settled) this.making.delete(file.path);
    });
    return run;
  }

  /**
   * The picture, made of the checked file only: opened once per step and that very file, read from
   * its handle; a renderer that takes a path gets a private copy made from the handle, within the
   * copies' room (`THUMB.copies`, `THUMB.copyBytes`), taken before the file is opened and given back
   * once the copy is removed, so a chat of many videos never copies them all ahead of the renderer.
   * The handle is closed before anything waits for a renderer (an open file cannot be replaced on
   * Windows: a build moving a new one over it would fail) and is never held while waiting for room.
   * Undefined when the file could not be read as it was checked.
   */
  private async make(file: ThumbFile, kind: ThumbKind, px: number, offThread: boolean): Promise<string | null | undefined> {
    this.made++;
    const size = file.size;
    // A widget's picture: scaled in a process of its own before the shell is asked.
    const scaled = kind === 'image' && offThread && !!this.scale;
    const viaPath = (kind === 'pdf' && !!this.pdf) || !!this.host || scaled;
    const small = kind === 'image' && size <= (px >= 256 ? this.inline.large : this.inline.small);
    const copies = viaPath && size > 0 && size <= this.copyMax;
    if (small || !copies) {
      // 1. A small picture as it is (nothing is decoded here); with no copy to come, the picture file itself (step 4).
      let own: string | null = null;
      const fh = await openChecked(file);
      if (!fh) return undefined;
      try {
        // A picture that declares too many pixels is nobody's to decode: none (and that is kept).
        if (kind === 'image' && (await tooManyPixels(fh, this.maxPixels))) return null;
        if (kind === 'image' && (small || !viaPath)) own = await this.itself(fh, file);
      } catch {
        return undefined;
      } finally {
        await fh.close().catch(() => {});
      }
      if (own || !copies) return kind === 'image' ? own : null;
    }
    const release = await this.room.take(size);
    try {
      let copy: { dir: string; file: string } | null = null;
      const fh = await openChecked(file);
      if (!fh) return undefined;
      try {
        if (kind === 'image' && (await tooManyPixels(fh, this.maxPixels))) return null;
        copy = await copyOut(fh, file, this.copyMax);
      } catch {
        return undefined;
      } finally {
        await fh.close().catch(() => {});
      }
      if (!copy) return null;
      try {
        // 2. A PDF's page, drawn in a process of its own.
        if (kind === 'pdf' && this.pdf) {
          const t = await this.viaPdf(this.pdf, copy.file, px);
          if (t?.data.length) return dataUrl(t.mime, t.data);
        }
        // 3. A widget's picture, scaled in a process of its own (never on the bridge's thread).
        if (scaled && this.scale) {
          const t = await this.scale(copy.file, px).catch(() => null);
          if (t?.data.length && (t.mime === 'image/png' || t.mime === 'image/jpeg')) return dataUrl(t.mime, t.data);
        }
        // The shell's own thumbnail (it holds the main process: one at a time, with a breather).
        if (this.host) {
          const t = await this.viaHost(this.host, copy.file, px);
          if (t?.data.length && (t.mime === 'image/png' || t.mime === 'image/jpeg')) return dataUrl(t.mime, t.data);
        }
        // 4. A bigger picture as it is, when nothing made a smaller one (a small one was read already).
        if (kind !== 'image' || small) return null;
        const ch = await openFile(copy.file, 'r');
        try {
          return await this.itself(ch, file);
        } finally {
          await ch.close().catch(() => {});
        }
      } catch {
        return undefined;
      } finally {
        await rm(copy.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
      }
    } finally {
      release();
    }
  }

  /**
   * The picture file itself (from its handle, its size and no more), when it is one of the common
   * types (by its bytes) and within `fileMax`. Throws when they are not the bytes the share recorded
   * (the phone's rule): no picture this time, and nothing kept.
   */
  private async itself(fh: FileHandle, file: ThumbFile): Promise<string | null> {
    const size = file.size;
    if (!(size > 0 && size <= this.fileMax)) return null;
    const data = await readCapped(fh, size);
    if (data && !recorded(file, data)) throw new Error('The file is not what was shared.');
    const type = data ? pictureType(data) : null;
    return data && type ? dataUrl(type, data) : null;
  }

  private hostTurn: Promise<unknown> = Promise.resolve();
  private pdfTurn: Promise<unknown> = Promise.resolve();

  /** One of the shell's pictures at a time, `THUMB.hostGap` apart. */
  private viaHost(host: ThumbHost, file: string, px: number): Promise<ThumbImage | null> {
    const run = this.hostTurn.then(() => host.thumbnail(file, px).catch(() => null));
    this.hostTurn = run.then(() => new Promise((r) => setTimeout(r, THUMB.hostGap)));
    return run;
  }

  /** One PDF drawn at a time (each is a process). */
  private viaPdf(draw: (file: string, px: number) => Promise<ThumbImage | null>, file: string, px: number): Promise<ThumbImage | null> {
    const run = this.pdfTurn.then(() => draw(file, px).catch(() => null));
    this.pdfTurn = run;
    return run;
  }

  private take(key: string): string | null | undefined {
    if (!this.kept.has(key)) return undefined;
    const v = this.kept.get(key)!;
    // Newest last: what is used stays.
    this.kept.delete(key);
    this.kept.set(key, v);
    return v;
  }

  private keep(key: string, stamp: string, file: string, data: string | null) {
    // Pictures of the file as it was before (another size or time) go; its other widths stay.
    for (const k of [...this.kept.keys()]) if (k.startsWith(`${file}\n`) && !k.startsWith(stamp)) this.drop(k);
    this.drop(key);
    this.kept.set(key, data);
    this.keptBytes += data?.length ?? 0;
    for (const k of [...this.kept.keys()]) {
      if (this.kept.size <= THUMB.entries && this.keptBytes <= THUMB.bytes) break;
      this.drop(k);
    }
  }

  private drop(key: string) {
    if (!this.kept.has(key)) return;
    this.keptBytes -= this.kept.get(key)?.length ?? 0;
    this.kept.delete(key);
  }

  /** How many pictures are kept, and their bytes. */
  get size() {
    return { entries: this.kept.size, bytes: this.keptBytes };
  }
}

const services = new WeakMap<App, Thumbs>();

/**
 * `file.thumb`: a picture of a file a chat's finished share step lists, for the desktop's card; with
 * `path`, of a file an answer of the chat links to (`linkedPicture`).
 */
export function registerThumbs(app: App, opts: ThumbOptions = {}): Thumbs {
  const thumbs = new Thumbs(opts);
  services.set(app, thumbs);
  // A step names its file: a path passed along with it is never read. Only a call with no step is a linked file's.
  app.register('file.thumb', (p) => (p && typeof p === 'object' && p.itemId == null && typeof p.path === 'string' ? linkedPicture(app, p) : pictureOf(app, p, 'desktop')));
  return thumbs;
}

/**
 * The card of a file an answer links to (a link alone on its line, the window's `LinkedFiles`): only
 * a plain file of the chat's folder as it is named there, looked at again now (files.ts
 * `chatFileStat`: the chat's pinned folder, nothing followed on the way), never what the window
 * resolved before. Its size on disk, and a picture of it `size` wide where it has one, made of that
 * very file by the desktop's rule.
 */
export async function linkedPicture(app: App, p: { sessionId?: unknown; path?: unknown; size?: unknown }): Promise<{ data: string | null; bytes: number }> {
  const thumbs = services.get(app);
  if (!thumbs) throw new Error('Pictures of files are not available here.');
  const cwd = app.sessions.get(String(p.sessionId ?? ''))?.meta.cwd;
  if (!cwd || typeof p.path !== 'string' || !p.path || p.path.length > 1024) throw new Error('That file is not in this chat.');
  const file = await chatFileStat(cwd, p.path);
  const data = file.size > 0 && thumbKind(file.path) ? await thumbs.thumb(file, thumbSize(p.size)) : null;
  return { data, bytes: file.size };
}

/**
 * A picture of file `index` of share step `itemId` at `size` wide: by the desktop's rule
 * (`currentFile`) or the phone's (`thumbFile`, `phone.thumb` in phone.ts).
 */
export async function pictureOf(app: App, p: { sessionId?: unknown; itemId?: unknown; index?: unknown; size?: unknown }, rule: 'desktop' | 'phone'): Promise<{ data: string | null }> {
  const thumbs = services.get(app);
  if (!thumbs) throw new Error('Pictures of files are not available here.');
  const sessionId = String(p.sessionId ?? '');
  const itemId = String(p.itemId ?? '');
  let item;
  try {
    ({ item } = await app.call('session.item', { sessionId, itemId }));
  } catch {
    throw new Error('That file is not in this chat.');
  }
  const snap = { session: app.runtime(sessionId).meta, items: [item] };
  const index = Number(p.index);
  if (rule === 'desktop') return { data: await thumbs.thumb(currentFile(snap, itemId, index), thumbSize(p.size)) };
  let file = thumbFile(snap, itemId, index);
  // The share's digest still being read (a bigger file, after the share completed): waited for, as a download waits.
  const pending = !file.sha256 && !file.unhashed ? app.sessions.get(sessionId)?.handing(itemId) : undefined;
  if (pending) {
    await Promise.race([pending, new Promise((r) => setTimeout(r, PHONE_DIGEST_WAIT_MS).unref?.())]);
    try {
      ({ item } = await app.call('session.item', { sessionId, itemId }));
    } catch {
      throw new Error('That file is not in this chat.');
    }
    file = thumbFile({ session: snap.session, items: [item] }, itemId, index);
  }
  // No record of its bytes (too big, changed while it was read, from before Sable kept one): no picture of them.
  if (!file.sha256) return { data: null };
  return { data: await thumbs.thumb(file, thumbSize(p.size)) };
}

/** How long a phone's picture waits for a share's digest still being read (the phone asks with 30 s to answer). */
const PHONE_DIGEST_WAIT_MS = 20_000;

/** The desktop shell's thumbnails for the app's pictures (`serve.ts`); none in a dev or standalone bridge. */
export function setThumbHost(app: App, host?: ThumbHost) {
  const thumbs = services.get(app);
  if (thumbs) thumbs.host = host;
}
