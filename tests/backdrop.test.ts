import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { BACKDROP_PRESETS, DEFAULT_BACKDROP, backdropCell, migrateBackdrop, migrateQuietDefault, normalizeBackdrop, sameBackdrop } from '@shared/backdrop';
import { DEFAULT_SETTINGS } from '@shared/protocol';
import { App } from '../server/app';
import { Store } from '../server/core/store';
import { registerServices } from '../server/services';
import { BackdropImages, imageSize, sniffImage } from '../server/services/backdrop';

const base = mkdtempSync(path.join(tmpdir(), 'sable-backdrop-'));
afterAll(() => rmSync(base, { recursive: true, force: true }));

// A 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

describe('module order', () => {
  // protocol.ts imports nothing at run time, so either module can load first (bundled CJS included).
  it('loads protocol first', async () => {
    vi.resetModules();
    const p = await import('../shared/protocol');
    const b = await import('../shared/backdrop');
    expect(p.DEFAULT_SETTINGS.backdropConfig).toEqual(b.DEFAULT_BACKDROP);
  });
  it('loads backdrop first', async () => {
    vi.resetModules();
    const b = await import('../shared/backdrop');
    const p = await import('../shared/protocol');
    expect(b.normalizeBackdrop(p.DEFAULT_SETTINGS.backdropConfig)).toEqual(b.DEFAULT_BACKDROP);
  });
});

describe('normalizeBackdrop', () => {
  it('fills every field from the default for empty or junk input', () => {
    expect(normalizeBackdrop(undefined)).toEqual(DEFAULT_BACKDROP);
    expect(normalizeBackdrop(null)).toEqual(DEFAULT_BACKDROP);
    expect(normalizeBackdrop('loud')).toEqual(DEFAULT_BACKDROP);
    expect(normalizeBackdrop({})).toEqual(DEFAULT_BACKDROP);
  });

  it('clamps and rounds numbers', () => {
    const c = normalizeBackdrop({ amount: 140, sessionAmount: -3, reach: 33.6, detail: '50', speed: NaN, angle: 400, hue: -1, saturation: 101, focus: { x: 1.4, y: -0.2 } });
    expect(c.amount).toBe(100);
    expect(c.sessionAmount).toBe(0);
    expect(c.reach).toBe(34);
    expect(c.detail).toBe(50);
    expect(c.speed).toBe(DEFAULT_BACKDROP.speed);
    expect(c.angle).toBe(180);
    expect(c.hue).toBe(0);
    expect(c.saturation).toBe(100);
    expect(c.focus).toEqual({ x: 1, y: 0 });
  });

  it('drops unknown values and keys', () => {
    const c = normalizeBackdrop({ source: 'video', pattern: 'bloom', style: 'blur', colour: 'red', react: 'yes', extra: 1 }) as unknown as Record<string, unknown>;
    expect(c.source).toBe(DEFAULT_BACKDROP.source);
    expect(c.pattern).toBe(DEFAULT_BACKDROP.pattern);
    expect(c.style).toBe(DEFAULT_BACKDROP.style);
    expect(c.colour).toBe(DEFAULT_BACKDROP.colour);
    expect(c.react).toBe(DEFAULT_BACKDROP.react);
    expect('extra' in c).toBe(false);
  });

  it('keeps image ids that are hex and still exist, and nothing that could name a path', () => {
    expect(normalizeBackdrop({ image: 'abc123def456' }).image).toBe('abc123def456');
    expect(normalizeBackdrop({ image: '../state.json' }).image).toBeNull();
    expect(normalizeBackdrop({ image: 'abc123def456' }, ['ffffffffffff']).image).toBeNull();
    expect(normalizeBackdrop({ image: 'abc123def456' }, ['abc123def456']).image).toBe('abc123def456');
  });

  it("allows the image's own colours only for an image source", () => {
    expect(normalizeBackdrop({ source: 'pattern', colour: 'image' }).colour).toBe('agent');
    expect(normalizeBackdrop({ source: 'image', colour: 'image' }).colour).toBe('image');
  });

  it('leaves valid configs and every preset as they are', () => {
    for (const p of BACKDROP_PRESETS) expect(sameBackdrop(normalizeBackdrop(p.config), p.config)).toBe(true);
    const names = BACKDROP_PRESETS.map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('defaults calmer than the old full look, which stays reachable as a preset', () => {
    const vivid = BACKDROP_PRESETS.find((p) => p.id === 'vivid')!.config;
    expect(DEFAULT_BACKDROP.amount).toBeLessThan(vivid.amount);
    expect(backdropCell(DEFAULT_BACKDROP.detail)).toBeLessThan(5);
    expect(backdropCell(vivid.detail)).toBe(5);
    expect(backdropCell(100)).toBe(3);
    expect(backdropCell(0)).toBe(14);
  });
});

describe('migrateBackdrop', () => {
  it('maps the old switches once', () => {
    expect(migrateBackdrop({ ambience: 'off', backdrop: 'tiles', texture: 'ascii' })).toMatchObject({ source: 'off', pattern: 'tiles', style: 'ascii' });
    const calm = migrateBackdrop({ ambience: 'calm', backdrop: 'tubes', texture: 'dither' });
    expect(calm).toMatchObject({ source: 'pattern', pattern: 'tubes', speed: 0 });
    expect(calm.amount).toBeLessThan(DEFAULT_BACKDROP.amount);
    expect(migrateBackdrop({ ambience: 'full', backdrop: 'bloom' })).toEqual(DEFAULT_BACKDROP);
  });

  it('runs in the store for profiles before rev 3 only', () => {
    const dir = path.join(base, 'old');
    const settings = { ...DEFAULT_SETTINGS, ambience: 'calm', backdrop: 'aurora', rev: 2 } as Record<string, unknown>;
    delete settings.backdropConfig;
    delete settings.backdropImages;
    new Store(dir); // creates the folder
    writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ projects: [], sessions: [], accounts: [], settings }));
    const s = new Store(dir).state.settings as typeof DEFAULT_SETTINGS & { rev: number };
    expect(s.rev).toBe(5);
    expect(s.backdropConfig).toMatchObject({ pattern: 'aurora', speed: 0 });
    expect(s.backdropImages).toEqual([]);

    // A rev 3 profile keeps its config (normalized).
    writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ projects: [], sessions: [], accounts: [], settings: { ...s, ambience: 'off', backdropConfig: { ...s.backdropConfig, amount: 300 } } }));
    const again = new Store(dir).state.settings;
    expect(again.backdropConfig.source).toBe('pattern');
    expect(again.backdropConfig.amount).toBe(100);
  });
});

describe('migrateQuietDefault (rev 4)', () => {
  const OLD = { ...DEFAULT_BACKDROP, amount: 14, sessionAmount: 30, focus: { x: 0.72, y: 0.78 }, reach: 100, detail: 90 };
  const load = (name: string, config: unknown, rev = 3) => {
    const dir = path.join(base, name);
    new Store(dir);
    writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ projects: [], sessions: [], accounts: [], settings: { ...DEFAULT_SETTINGS, rev, backdropConfig: config } }));
    return new Store(dir).state.settings as typeof DEFAULT_SETTINGS & { rev: number };
  };

  it('moves an untouched old default to the new default', () => {
    const s = load('untouched', OLD);
    expect(s.rev).toBe(5);
    expect(s.backdropConfig).toEqual(DEFAULT_BACKDROP);
  });

  it('keeps tubes and takes the new amount (the owner profile)', () => {
    const s = load('tubes', { ...OLD, pattern: 'tubes' });
    expect(s.backdropConfig.pattern).toBe('tubes');
    expect(s.backdropConfig.amount).toBe(DEFAULT_BACKDROP.amount);
    expect(s.backdropConfig.sessionAmount).toBe(DEFAULT_BACKDROP.sessionAmount);
  });

  it('leaves every field the user changed alone', () => {
    const custom = { ...OLD, source: 'image', image: 'abcdef123456', pattern: 'aurora', style: 'ascii', amount: 40, sessionAmount: 22, focus: { x: 0.1, y: 0.2 }, reach: 50, detail: 60, speed: 70, angle: 90, colour: 'custom', hue: 200, saturation: 30, react: false };
    const s = load('custom', custom);
    // The picture's id stays although no list names it: the backdrop service's look at the folder decides.
    expect(s.backdropConfig).toEqual({ ...custom, effect: 'none', effectAmount: DEFAULT_BACKDROP.effectAmount });
    // Only the fields at the old value move; the rest of a partly changed config stays.
    expect(migrateQuietDefault({ ...OLD, amount: 30 })).toMatchObject({ amount: 30, sessionAmount: DEFAULT_BACKDROP.sessionAmount, reach: DEFAULT_BACKDROP.reach });
  });

  it('runs once: a rev 4 profile keeps the old values if it holds them', () => {
    expect(load('rev4', OLD, 4).backdropConfig.amount).toBe(14);
  });

  it('keeps the presets apart and Vivid as the old full look', () => {
    const amounts = BACKDROP_PRESETS.map((p) => p.config.amount);
    expect(Math.min(...amounts)).toBeLessThan(DEFAULT_BACKDROP.amount);
    const vivid = BACKDROP_PRESETS.find((p) => p.id === 'vivid')!.config;
    expect(vivid).toMatchObject({ reach: 100, amount: 60 });
    expect(DEFAULT_BACKDROP.sessionAmount).toBeLessThan(30);
  });
});

describe('backdrop images', () => {
  it('recognises images by their bytes', () => {
    expect(sniffImage(PNG)).toBe('image/png');
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('image/jpeg');
    expect(sniffImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffImage(Buffer.from('GIF89a\0\0\0\0\0\0'))).toBe('image/gif');
    expect(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffImage(Buffer.from('short'))).toBeNull();
  });

  it('adds, reads and removes through the bridge, with ids it makes itself', async () => {
    const home = path.join(base, 'app');
    const app = new App({ home, providers: [], quiet: true });
    registerServices(app, { userHome: base });
    const events: string[] = [];
    app.subscribe((e) => events.push(e.type));

    await expect(app.call('backdrop.add', { data: Buffer.from('not an image at all').toString('base64'), width: 1, height: 1 })).rejects.toThrow(/PNG/);
    await expect(app.call('backdrop.add', { data: 'A'.repeat(12 * 1024 * 1024), width: 1, height: 1 })).rejects.toThrow(/8 MB/);

    const img = await app.call('backdrop.add', { data: PNG.toString('base64'), width: 1, height: 1 });
    expect(img.id).toMatch(/^[a-f0-9]{24}$/);
    expect(img.type).toBe('image/png');
    expect(app.store.state.settings.backdropImages.map((i) => i.id)).toEqual([img.id]);
    expect(readdirSync(path.join(home, 'backdrops'))).toEqual([`${img.id}.png`]);
    expect(events).toContain('settings.updated');

    const got = await app.call('backdrop.get', { id: img.id });
    expect(Buffer.from(got.data, 'base64').equals(PNG)).toBe(true);
    await expect(app.call('backdrop.get', { id: '../state' })).rejects.toThrow(/Unknown/);
    await expect(app.call('backdrop.get', { id: 'ffffffffffffffffffffffff' })).rejects.toThrow(/Unknown/);

    // The list is not writable through setSettings, and a config naming an unknown image is cleared.
    await app.call('app.setSettings', { patch: { backdropImages: [], backdropConfig: { ...DEFAULT_BACKDROP, source: 'image', image: 'abcdefabcdef' } } });
    expect(app.store.state.settings.backdropImages).toHaveLength(1);
    expect(app.store.state.settings.backdropConfig.image).toBeNull();

    await app.call('app.setSettings', { patch: { backdropConfig: { ...DEFAULT_BACKDROP, source: 'image', image: img.id, colour: 'image' } } });
    expect(app.store.state.settings.backdropConfig.image).toBe(img.id);

    await app.call('backdrop.remove', { id: img.id });
    expect(existsSync(path.join(home, 'backdrops', `${img.id}.png`))).toBe(false);
    expect(app.store.state.settings.backdropImages).toEqual([]);
    // The last image gone: back to the pattern, with colours that exist for it.
    expect(app.store.state.settings.backdropConfig).toMatchObject({ source: 'pattern', image: null, colour: 'agent' });
    await app.dispose?.();
  });

  it('lists again the pictures on disk that the list lost, once each, and never deletes one', async () => {
    const home = path.join(base, 'restore');
    const dir = path.join(home, 'backdrops');
    mkdirSync(dir, { recursive: true });
    // A 2x3 PNG (only the header is read for its size) and a GIF.
    const png = Buffer.from(PNG);
    png.writeUInt32BE(2, 16);
    png.writeUInt32BE(3, 20);
    const gif = Buffer.from('GIF89a\x05\x00\x07\x00\x00\x00\x00\x00', 'latin1');
    const listed = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const lost = 'bbbbbbbbbbbbbbbbbbbbbbbb';
    const lostGif = 'cccccccccccccccccccccccc';
    const copy = 'dddddddddddddddddddddddd';
    const gone = 'eeeeeeeeeeeeeeeeeeeeeeee';
    const moved = 'ffffffffffffffffffffffff';
    writeFileSync(path.join(dir, `${listed}.png`), PNG);
    writeFileSync(path.join(dir, `${lost}.png`), png);
    writeFileSync(path.join(dir, `${lostGif}.gif`), gif);
    // The same bytes as the listed picture: a picture added again after it went missing.
    writeFileSync(path.join(dir, `${copy}.png`), PNG);
    // Listed as a PNG, on disk as a WebP.
    writeFileSync(path.join(dir, `${moved}.webp`), Buffer.from('RIFF\0\0\0\0WEBPVP8X\0\0\0\0\0\0\0\0\x01\0\0\x02\0\0', 'latin1'));
    // Not ours: wrong name, not an image, a folder.
    writeFileSync(path.join(dir, 'notes.txt'), 'hello');
    writeFileSync(path.join(dir, `${'9'.repeat(24)}.png`), 'not a png at all');
    mkdirSync(path.join(dir, `${'8'.repeat(24)}.png`));
    const old = (Date.now() - 86_400_000) / 1000;
    utimesSync(path.join(dir, `${lost}.png`), old, old);
    utimesSync(path.join(dir, `${lostGif}.gif`), old + 60, old + 60);
    const img = (id: string, type = 'image/png') => ({ id, type, width: 1, height: 1, bytes: 10, addedAt: 1 });
    writeFileSync(
      path.join(home, 'state.json'),
      JSON.stringify({
        projects: [],
        sessions: [],
        accounts: [],
        settings: { onboarded: true, rev: 5, backdropImages: [img(listed), img(gone), img(moved)], backdropConfig: { ...DEFAULT_BACKDROP, source: 'image', image: gone } },
      }),
    );
    const before = readdirSync(dir).sort();
    const app = new App({ home, providers: [], quiet: true });
    registerServices(app, { userHome: base });
    const events: string[] = [];
    app.subscribe((e) => events.push(e.type));
    // A read waits for the look, so a thumbnail never asks before the list is whole.
    const got = await app.call('backdrop.get', { id: lost });
    expect(Buffer.from(got.data, 'base64').equals(png)).toBe(true);
    const s = app.store.state.settings;
    // Oldest found first, then the listed ones whose file exists (with the type the file has).
    expect(s.backdropImages.map((i) => i.id)).toEqual([lost, lostGif, listed, moved]);
    expect(s.backdropImages[0]).toMatchObject({ type: 'image/png', width: 2, height: 3, bytes: png.length });
    expect(s.backdropImages[1]).toMatchObject({ type: 'image/gif', width: 5, height: 7 });
    expect(s.backdropImages[3]).toMatchObject({ type: 'image/webp' });
    // The image backdrop whose picture was lost shows the newest picture there is.
    expect(s.backdropConfig).toMatchObject({ source: 'image', image: moved });
    expect(events).toContain('settings.updated');
    // Every file is still there.
    expect(readdirSync(dir).sort()).toEqual(before);
    await app.dispose?.();

    // The next start finds nothing to do and writes nothing.
    const again = new App({ home, providers: [], quiet: true });
    registerServices(again, { userHome: base });
    const later: string[] = [];
    again.subscribe((e) => later.push(e.type));
    await again.call('backdrop.get', { id: listed });
    expect(again.store.state.settings.backdropImages.map((i) => i.id)).toEqual([lost, lostGif, listed, moved]);
    expect(later).not.toContain('settings.updated');
    await again.dispose?.();
  });

  it('keeps the chosen picture when state.json lost its entry but the file is there, and clears a choice whose file is gone', async () => {
    const home = path.join(base, 'chosen');
    const dir = path.join(home, 'backdrops');
    mkdirSync(dir, { recursive: true });
    const listed = '343434343434343434343434';
    const chosen = '565656565656565656565656';
    const newer = '787878787878787878787878';
    writeFileSync(path.join(dir, `${listed}.png`), PNG);
    writeFileSync(path.join(dir, `${chosen}.png`), Buffer.concat([PNG, Buffer.from([1])]));
    writeFileSync(path.join(dir, `${newer}.png`), Buffer.concat([PNG, Buffer.from([2])]));
    const old = (Date.now() - 86_400_000) / 1000;
    utimesSync(path.join(dir, `${chosen}.png`), old, old);
    utimesSync(path.join(dir, `${newer}.png`), old + 60, old + 60);
    const img = (i: string) => ({ id: i, type: 'image/png', width: 1, height: 1, bytes: PNG.length, addedAt: 1 });
    const state = (image: string) =>
      writeFileSync(path.join(home, 'state.json'), JSON.stringify({ projects: [], sessions: [], accounts: [], settings: { onboarded: true, rev: 5, backdropImages: [img(listed)], backdropConfig: { ...DEFAULT_BACKDROP, source: 'image', image } } }));
    state(chosen);
    // The store alone keeps the id: only the folder's listing may decide.
    expect(new Store(home).state.settings.backdropConfig.image).toBe(chosen);
    const app = new App({ home, providers: [], quiet: true });
    registerServices(app, { userHome: base });
    await app.call('backdrop.get', { id: chosen });
    expect(app.store.state.settings.backdropImages.map((i) => i.id)).toContain(chosen);
    expect(app.store.state.settings.backdropConfig).toMatchObject({ source: 'image', image: chosen });
    await app.dispose?.();

    // A choice whose file is gone is settled by the look even when the list needs nothing else.
    rmSync(path.join(dir, `${chosen}.png`));
    rmSync(path.join(dir, `${newer}.png`));
    state('9a9a9a9a9a9a9a9a9a9a9a9a');
    const again = new App({ home, providers: [], quiet: true });
    registerServices(again, { userHome: base });
    await again.call('backdrop.get', { id: listed });
    expect(again.store.state.settings.backdropImages.map((i) => i.id)).toEqual([listed]);
    expect(again.store.state.settings.backdropConfig).toMatchObject({ source: 'image', image: listed });
    await again.dispose?.();
  });

  it('drops a listed picture only when the folder was read and holds no file of it, and lists it again when it is back', async () => {
    const home = path.join(base, 'transient');
    const dir = path.join(home, 'backdrops');
    mkdirSync(dir, { recursive: true });
    const id = 'abababababababababababab';
    const upload = 'cdcdcdcdcdcdcdcdcdcdcdcd';
    writeFileSync(path.join(dir, `${id}.png`), PNG);
    const old = (Date.now() - 86_400_000) / 1000;
    utimesSync(path.join(dir, `${id}.png`), old, old);
    const img = (i: string) => ({ id: i, type: 'image/png', width: 1, height: 1, bytes: PNG.length, addedAt: 1 });
    const images = new BackdropImages(home);
    const listed = [img(id), img(upload)];
    // The folder could not be read (a lock, a share not ready): nothing is known missing.
    expect(images.present(listed, null).map((i) => i.id)).toEqual([id, upload]);
    // Read, and without the file: it leaves; an entry listed after the folder was read stays.
    expect(images.present(listed, new Set(), new Set([id])).map((i) => i.id)).toEqual([upload]);
    // Read, with the file: it stays.
    expect(images.present(listed, await images.names(), new Set([id, upload])).map((i) => i.id)).toEqual([id]);
    // Missing from one listing but on disk again: found under its own id, so an image backdrop keeps it.
    const found = await images.unlisted(images.present([img(id)], new Set()), Date.now());
    expect(found.map((i) => i.id)).toEqual([id]);
    expect(readdirSync(dir)).toEqual([`${id}.png`]);
  });

  it('an image backdrop keeps its picture when the folder cannot be read at start', async () => {
    const home = path.join(base, 'unreadable');
    mkdirSync(home, { recursive: true });
    const id = 'efefefefefefefefefefefef';
    const other = '121212121212121212121212';
    const img = (i: string) => ({ id: i, type: 'image/png', width: 1, height: 1, bytes: 10, addedAt: 1 });
    // A file where the folder should be: readdir fails, as for a share that is not ready.
    writeFileSync(path.join(home, 'backdrops'), 'not a folder');
    writeFileSync(
      path.join(home, 'state.json'),
      JSON.stringify({ projects: [], sessions: [], accounts: [], settings: { onboarded: true, rev: 5, backdropImages: [img(other), img(id)], backdropConfig: { ...DEFAULT_BACKDROP, source: 'image', image: other } } }),
    );
    const app = new App({ home, providers: [], quiet: true });
    registerServices(app, { userHome: base });
    await expect(app.call('backdrop.get', { id })).rejects.toThrow();
    const s = app.store.state.settings;
    expect(s.backdropImages.map((i) => i.id)).toEqual([other, id]);
    expect(s.backdropConfig.image).toBe(other);
    await app.dispose?.();
  });

  it('reads the size from the header of each kind', () => {
    const png = Buffer.from(PNG);
    expect(imageSize(png, 'image/png')).toEqual({ width: 1, height: 1 });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x2c, 0x00, 0xc8, 0x03, 0, 0, 0, 0]);
    expect(imageSize(jpeg, 'image/jpeg')).toEqual({ width: 200, height: 300 });
    expect(imageSize(Buffer.from('short'), 'image/webp')).toEqual({ width: 0, height: 0 });
  });
});
