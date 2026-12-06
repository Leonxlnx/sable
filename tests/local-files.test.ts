/**
 * Local files reached from a chat (the owner's report of 6 Dec: a Codex answer linked a ZIP in the
 * chat's folder that could not be clicked, its Preview chip pointed at the ZIP on a localhost server,
 * and the Browser tab refused the download): links to files, which addresses are pages, programs
 * that are never run, and where a download is saved.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { freeName, isPageUrl, opensWithSystem, runsAsProgram, safeFileName } from '@shared/local-files';
import { linkTargets, localTarget } from '@/lib/file-words';
import { previewTargets } from '@/lib/links';
import { DOWNLOAD_CAP, DownloadGate, handleDownload, type DownloadItemLike } from '../electron/downloads';
import { downloadNote, downloadToast } from '@/features/rail/download-words';

const spawned = vi.hoisted(() => [] as { cmd: string; args: string[] }[]);
vi.mock('node:child_process', async (orig) => ({
  ...(await orig<typeof import('node:child_process')>()),
  spawn: (cmd: string, args: string[]) => {
    spawned.push({ cmd, args });
    return { unref: () => {} };
  },
}));
const { FileShare, openFile, realInside, resolveFiles } = await import('../server/services/files');

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  spawned.length = 0;
});
function folder() {
  const root = mkdtempSync(path.join(tmpdir(), 'sable-local-files-'));
  dirs.push(root);
  mkdirSync(path.join(root, 'out'));
  writeFileSync(path.join(root, 'vier-bilder.zip'), 'PK');
  writeFileSync(path.join(root, 'out', 'four pictures.zip'), 'PK');
  writeFileSync(path.join(root, 'setup.exe'), 'MZ');
  return root;
}

describe('a link in an answer to a file', () => {
  it('reads every form of a local address, and leaves web addresses alone', () => {
    expect(localTarget('vier-bilder.zip')).toBe('vier-bilder.zip');
    expect(localTarget('./out/four%20pictures.zip')).toBe('./out/four pictures.zip');
    expect(localTarget('file:///D:/work/vier-bilder.zip')).toBe('D:/work/vier-bilder.zip');
    expect(localTarget('file:///home/me/a.zip')).toBe('/home/me/a.zip');
    expect(localTarget('D:\\work\\vier-bilder.zip')).toBe('D:\\work\\vier-bilder.zip');
    expect(localTarget('out/a.zip#part')).toBe('out/a.zip');
    for (const web of ['https://example.com/a.zip', 'http://localhost:8000/a.zip', 'mailto:x@example.com', '#top', 'javascript:alert(1)', 'file://server/share/a.zip', '//cdn.example.com/a.js', './', '/', '..'])
      expect(localTarget(web)).toBeNull();
    // A folder is a target too: the bridge says whether it is one of the chat's.
    expect(localTarget('out/')).toBe('out/');
    expect(linkTargets('Here: [vier-bilder.zip](vier-bilder.zip) and [all](<file:///D:/w/out/four%20pictures.zip>) and [site](https://x.dev)')).toEqual(['vier-bilder.zip', 'D:/w/out/four pictures.zip']);
  });

  it('resolves only to a file in the chat\'s folder', async () => {
    const root = folder();
    const outside = folder();
    const found = await resolveFiles(root, ['vier-bilder.zip', `${root}/out/four pictures.zip`, path.join(outside, 'vier-bilder.zip'), '../' + path.basename(outside) + '/vier-bilder.zip', 'missing.zip']);
    expect(found).toEqual({ 'vier-bilder.zip': path.join(root, 'vier-bilder.zip'), [`${root}/out/four pictures.zip`]: path.join(root, 'out', 'four pictures.zip') });
  });

  it('resolves a folder of the chat, named with its closing separator, and shows it where it is', async () => {
    const root = folder();
    const outside = folder();
    const found = await resolveFiles(root, ['out/', 'out', '.', './', root, outside + '/', '../' + path.basename(outside) + '/out/', 'missing/']);
    expect(found).toEqual({ 'out/': path.join(root, 'out') + path.sep, out: path.join(root, 'out') + path.sep });
    // Never opened as a file would be, whoever asks: its place in the file manager.
    spawned.length = 0;
    await openFile(found['out/'], false);
    expect(spawned).toHaveLength(1);
    expect(spawned[0].args.join(' ')).not.toBe(path.join(root, 'out'));
    if (process.platform === 'win32') expect(spawned[0].args.join(' ')).toBe(`/select,"${path.join(root, 'out')}"`);
  });

  it('never runs a program: opening one shows its folder with it selected', async () => {
    const root = folder();
    await openFile(path.join(root, 'setup.exe'), false);
    expect(spawned).toHaveLength(1);
    expect(spawned[0].args.join(' ')).toMatch(process.platform === 'win32' ? /^\/select,/ : process.platform === 'darwin' ? /^-R / : new RegExp(root.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') + '$'));
    // An archive opens as the system opens it.
    await openFile(path.join(root, 'vier-bilder.zip'), false);
    expect(spawned[1].args).toEqual([path.join(root, 'vier-bilder.zip')]);
  });

  it('opens with the system only the types it allows; anything else shows its folder (review S2)', async () => {
    const root = folder();
    for (const name of ['run.pyz', 'sandbox.wsb', 'office.rdp', 'dark.theme', 'Shell.terminal', 'noext', 'tool.ahk', 'notes.txt']) writeFileSync(path.join(root, name), 'x');
    for (const name of ['run.pyz', 'sandbox.wsb', 'office.rdp', 'dark.theme', 'Shell.terminal', 'noext', 'tool.ahk']) {
      spawned.length = 0;
      await openFile(path.join(root, name), false);
      expect(spawned[0].args.join(' '), name).not.toBe(path.join(root, name));
    }
    spawned.length = 0;
    await openFile(path.join(root, 'notes.txt'), false);
    expect(spawned[0].args).toEqual([path.join(root, 'notes.txt')]);
    for (const name of ['a.pdf', 'a.png', 'a.mp4', 'a.zip', 'a.docx', 'a.json', 'a.ts']) expect(opensWithSystem(name), name).toBe(true);
    for (const name of ['a.js', 'a.py', 'a.pyz', 'a.exe', 'a.lnk', 'a.iso', 'a.wsb', 'a.rdp', 'a.theme', 'a.terminal', 'a.webloc', 'README', 'a.unknown']) expect(opensWithSystem(name), name).toBe(false);
  });

  it.skipIf(process.platform !== 'win32')('never reaches out of the folder through a junction (review S3)', async () => {
    const root = folder();
    const home = folder();
    writeFileSync(path.join(home, 'id_rsa'), 'secret');
    symlinkSync(home, path.join(root, 'notes'), 'junction');
    const found = await resolveFiles(root, ['notes/id_rsa', 'vier-bilder.zip', 'notes/', 'notes/out/']);
    expect(found).toEqual({ 'vier-bilder.zip': path.join(root, 'vier-bilder.zip') });
    expect(realInside(root, path.join(root, 'notes', 'id_rsa'))).toBe(false);
    // A shared page of the folder cannot fetch through it either.
    const share = new FileShare();
    try {
      const url = await share.share(path.join(root, 'vier-bilder.zip'), root);
      const base = url.slice(0, url.lastIndexOf('/'));
      expect((await fetch(`${base}/vier-bilder.zip`)).status).toBe(200);
      expect((await fetch(`${base}/notes/id_rsa`)).status).toBe(404);
    } finally {
      share.close();
    }
  });

  it('knows a program by the name the system reads', () => {
    for (const name of ['setup.exe', 'RUN.BAT', 'x.cmd', 'a.ps1', 'link.lnk', 'evil.exe.', 'evil.exe  ', 'a.vbs', 'a.js', 'a.msi', 'a.scr', 'a.hta', 'C:\\x\\a.com', 'a.txt:b.exe', 'install.sh', 'Tool.app', 'x.url'])
      expect(runsAsProgram(name), name).toBe(true);
    for (const name of ['vier-bilder.zip', 'a.png', 'report.pdf', 'notes.txt', 'index.html', 'exe', 'a.exe.zip', 'C:\\x\\a.tar.gz'])
      expect(runsAsProgram(name), name).toBe(false);
  });
});

describe('Preview under an answer', () => {
  it('is offered for pages only, never for a zip, a program or a picture', () => {
    expect(isPageUrl('http://localhost:8000/')).toBe(true);
    expect(isPageUrl('http://localhost:8000/docs')).toBe(true);
    expect(isPageUrl('http://localhost:8000/index.html')).toBe(true);
    expect(isPageUrl('http://localhost:3000/app/')).toBe(true);
    for (const file of ['vier-bilder.zip', 'vier-bilder-4k.zip', 'setup.exe', 'a.png', 'clip.mp4', 'report.pdf', 'data.json', 'archive.tar.gz'])
      expect(isPageUrl(`http://localhost:8000/${file}`), file).toBe(false);
    expect(previewTargets(['Served at http://localhost:8000/vier-bilder.zip'])).toEqual([]);
    expect(previewTargets(['Download http://localhost:8000/vier-bilder.zip or open http://localhost:8000/'])).toEqual([{ url: 'http://localhost:8000/', label: 'localhost:8000' }]);
  });
});

describe('a download from the Browser tab (electron/downloads.ts, the will-download wiring)', () => {
  const dir = path.join('C:', 'Users', 'someone', 'Downloads');
  const PAGE = 7;

  /** A DownloadItem as Electron hands it over: what the handler asks of it and does to it. */
  function fakeItem(name: string, o: { gesture?: boolean; total?: number; url?: string; chain?: string[] } = {}) {
    const on: Record<string, (...a: unknown[]) => void> = {};
    const item = {
      saved: undefined as string | undefined,
      paused: false,
      cancelled: false,
      resumed: false,
      received: 0,
      getFilename: () => name,
      getURL: () => o.url ?? `http://localhost:8000/${name}`,
      getURLChain: () => o.chain ?? [o.url ?? `http://localhost:8000/${name}`],
      getTotalBytes: () => o.total ?? 1000,
      getReceivedBytes: () => item.received,
      hasUserGesture: () => o.gesture ?? true,
      setSavePath: (f: string) => void (item.saved = f),
      pause: () => void (item.paused = true),
      resume: () => void (item.resumed = true),
      cancel: () => void (item.cancelled = true),
      on: (ev: string, cb: (...a: unknown[]) => void) => void (on[ev] = cb),
      once: (ev: string, cb: (...a: unknown[]) => void) => void (on[ev] = cb),
      fire: (ev: string, ...a: unknown[]) => on[ev]?.(...a),
    };
    return item;
  }

  function shell(o: { have?: string[]; confirm?: boolean } = {}) {
    let now = 1_000_000;
    const said: Record<string, unknown>[] = [];
    const gate = new DownloadGate();
    const deps = {
      gate,
      dir,
      exists: (file: string) => (o.have ?? []).includes(path.basename(file)),
      now: () => now,
      say: (m: Record<string, unknown>) => void said.push(m),
      confirmProgram: vi.fn(async () => o.confirm ?? false),
      live: new Map(),
      saved: new Map<string, string>(),
      token: (() => {
        let n = 0;
        return () => String(++n);
      })(),
    };
    const download = (item: ReturnType<typeof fakeItem>, id: number | undefined = PAGE) => {
      const event = { prevented: false, preventDefault() { this.prevented = true; } };
      handleDownload(event, item as unknown as DownloadItemLike, id, deps);
      return event.prevented;
    };
    return { said, gate, deps, download, at: (t: number) => void (now = t), now: () => now, click: () => gate.personInput(PAGE, now) };
  }

  it('saves the person\'s click to Downloads under its own name, numbered when taken, and says it from start to end', () => {
    const sh = shell({ have: ['vier-bilder-4k.zip'] });
    sh.click();
    const item = fakeItem('vier-bilder-4k.zip');
    expect(sh.download(item)).toBe(false);
    expect(item.saved).toBe(path.join(dir, 'vier-bilder-4k (1).zip'));
    expect(sh.said[0]).toMatchObject({ kind: 'started', name: 'vier-bilder-4k (1).zip', text: '1' });
    // Cancel from its toast reaches the item by its token.
    expect(sh.deps.live.get('1')?.item).toBe(item);
    item.fire('done', {}, 'completed');
    expect(sh.said.at(-1)).toMatchObject({ kind: 'done', text: '1' });
    expect(sh.deps.saved.get('1')).toBe(path.join(dir, 'vier-bilder-4k (1).zip'));
    expect(sh.deps.live.size).toBe(0);
  });

  it('refuses a download with no click of the person: a timer, a meta refresh, a script', () => {
    const sh = shell();
    // No user activation at all.
    expect(sh.download(fakeItem('setup.exe', { gesture: false }))).toBe(true);
    // An activation Chromium gave, but no input of the person's on this page (a script the agent ran).
    expect(sh.download(fakeItem('a.zip'))).toBe(true);
    // The person's click, but long ago (a timer set by the page fires later).
    sh.click();
    sh.at(sh.now() + 6_000);
    expect(sh.download(fakeItem('a.zip'))).toBe(true);
    // Another page's click does not count.
    sh.gate.personInput(99, sh.now());
    expect(sh.download(fakeItem('a.zip'))).toBe(true);
    expect(sh.said.map((m) => m.kind)).toEqual(['refused', 'refused', 'refused', 'refused']);
    expect(sh.said.map((m) => m.error)).toEqual(['no-click', 'no-click', 'no-click', 'no-click']);
  });

  it('saves the address the person asked the tab for when it is itself a file: once, soon, that address only', () => {
    const sh = shell();
    // A zip's link clicked in an answer, or its address typed into the tab: a navigation, with no activation and no input on the page.
    sh.gate.personAsked('http://LOCALHOST:8000/a.zip', sh.now());
    expect(sh.download(fakeItem('b.zip', { gesture: false }))).toBe(true);
    expect(sh.download(fakeItem('a.zip', { gesture: false }))).toBe(false);
    // Once: the page cannot have it again by itself.
    expect(sh.download(fakeItem('a.zip', { gesture: false }))).toBe(true);
    // The address asked for may redirect to the file: the request began at it.
    sh.gate.personAsked('http://localhost:8000/latest', sh.now());
    expect(sh.download(fakeItem('a.zip', { gesture: false, chain: ['http://localhost:8000/latest', 'http://localhost:8000/a.zip'] }))).toBe(false);
    // A redirect that only ends at an asked address is not the person's.
    sh.gate.personAsked('http://localhost:8000/a.zip', sh.now());
    expect(sh.download(fakeItem('a.zip', { gesture: false, chain: ['http://localhost:8000/other', 'http://localhost:8000/a.zip'] }))).toBe(true);
    // Too late: a page's timer long after the ask.
    sh.at(sh.now() + 31_000);
    expect(sh.download(fakeItem('a.zip', { gesture: false }))).toBe(true);
    // The person's ask is theirs also right after an agent's tool worked the page (an agent's open is never an ask).
    sh.gate.agentTouch(PAGE, false, sh.now());
    sh.gate.personAsked('http://localhost:8000/a.zip', sh.now());
    expect(sh.download(fakeItem('a.zip', { gesture: false }))).toBe(false);
    // What is no web address is never an ask.
    sh.gate.personAsked('file:///D:/a.zip', sh.now());
    expect(sh.download(fakeItem('a.zip', { gesture: false, url: 'file:///D:/a.zip' }))).toBe(true);
    // A program asked for by its address still asks before it is kept.
    sh.gate.personAsked('http://localhost:8000/setup.exe', sh.now());
    const exe = fakeItem('setup.exe', { gesture: false });
    expect(sh.download(exe)).toBe(false);
    expect(exe.paused).toBe(true);
    expect(sh.deps.confirmProgram).toHaveBeenCalledWith('setup.exe');
  });

  it('allows one download per click: a page cannot turn one click into many files', () => {
    const sh = shell();
    sh.click();
    expect(sh.download(fakeItem('one.zip'))).toBe(false);
    expect(sh.download(fakeItem('two.zip'))).toBe(true);
    expect(sh.said.at(-1)).toMatchObject({ kind: 'refused', error: 'once' });
    sh.at(sh.now() + 100);
    sh.click();
    expect(sh.download(fakeItem('two.zip'))).toBe(false);
  });

  it("is refused while an agent's tool works the page and for 10 s after it let go, even right after the person's click", () => {
    const sh = shell();
    sh.gate.agentTouch(PAGE, true, sh.now());
    sh.click();
    expect(sh.download(fakeItem('a.zip'))).toBe(true);
    sh.gate.agentTouch(PAGE, false, sh.now());
    // The agent's script set a timer for 2.5 s (Chromium's activation lasts about 5).
    sh.at(sh.now() + 2_500);
    sh.click();
    expect(sh.download(fakeItem('a.zip'))).toBe(true);
    expect(sh.said.map((m) => m.error)).toEqual(['agent', 'agent']);
    sh.at(sh.now() + 10_000);
    sh.click();
    expect(sh.download(fakeItem('a.zip'))).toBe(false);
  });

  it('asks before it keeps a program, and drops it on no', async () => {
    const no = shell({ confirm: false });
    no.click();
    const dll = fakeItem('dbghelp.dll');
    expect(no.download(dll)).toBe(false);
    expect(dll.paused).toBe(true);
    expect(no.deps.confirmProgram).toHaveBeenCalledWith('dbghelp.dll');
    await vi.waitFor(() => expect(dll.cancelled).toBe(true));
    expect(dll.resumed).toBe(false);
    const yes = shell({ confirm: true });
    yes.click();
    const exe = fakeItem('setup.exe');
    yes.download(exe);
    await vi.waitFor(() => expect(exe.resumed).toBe(true));
    // A zip is not asked about.
    const plain = shell();
    plain.click();
    const zip = fakeItem('a.zip');
    plain.download(zip);
    expect(zip.paused).toBe(false);
    expect(plain.deps.confirmProgram).not.toHaveBeenCalled();
  });

  it('stops a download that grows past the cap, also one of unknown size', () => {
    const sh = shell();
    sh.click();
    const endless = fakeItem('stream.bin.zip', { total: 0 });
    sh.download(endless);
    endless.received = DOWNLOAD_CAP + 1;
    endless.fire('updated');
    expect(endless.cancelled).toBe(true);
    endless.fire('done', {}, 'cancelled');
    expect(sh.said.at(-1)).toMatchObject({ kind: 'failed', error: 'too-big' });
    const sh2 = shell();
    sh2.click();
    const huge = fakeItem('huge.zip', { total: DOWNLOAD_CAP + 1 });
    sh2.download(huge);
    expect(huge.cancelled).toBe(true);
  });

  it('never leaves Downloads, whatever the page calls the file', () => {
    expect(safeFileName('../../Windows/evil.zip')).toBe('evil.zip');
    expect(safeFileName('..\\..\\x.zip')).toBe('x.zip');
    expect(safeFileName('a<b>:c?.zip')).toBe('a_b__c_.zip');
    expect(safeFileName('CON')).toBe('_CON');
    expect(safeFileName('nul.txt')).toBe('_nul.txt');
    expect(safeFileName('...')).toBe('download');
    expect(safeFileName('invoice\u202Egpj.exe')).toBe('invoicegpj.exe');
    expect(freeName('backup.tar.gz', (n) => n === 'backup.tar.gz')).toBe('backup (1).tar.gz');
    // A bounded number of looks at the disk, then the time.
    let looks = 0;
    expect(freeName('a.zip', () => (looks++, true), 50)).toMatch(/^a \(\d{6,}\)\.zip$/);
    expect(looks).toBe(51);
    const sh = shell();
    sh.click();
    const item = fakeItem('../../x.zip');
    sh.download(item);
    expect(path.dirname(item.saved!)).toBe(dir);
  });

  it('says what happened in toasts and to the agent', () => {
    expect(downloadToast({ kind: 'started', name: 'a.zip', status: 0 })).toEqual({ text: 'Downloading a.zip', level: 'info', stay: true, act: 'cancel' });
    expect(downloadToast({ kind: 'progress', name: 'a.zip', count: 25, status: 100 })).toMatchObject({ text: 'Downloading a.zip · 25%', quiet: true, act: 'cancel' });
    expect(downloadToast({ kind: 'progress', name: 'a.zip', count: 12 * 1024 ** 2, status: 0 })).toMatchObject({ text: 'Downloading a.zip · 12 MB' });
    expect(downloadToast({ kind: 'done', name: 'a.zip' })).toEqual({ text: 'Saved a.zip', level: 'success', act: 'reveal' });
    expect(downloadToast({ kind: 'cancelled', name: 'a.zip' })).toBeNull();
    expect(downloadToast({ kind: 'refused', error: 'agent' })?.text).toMatch(/agent is using this page/);
    expect(downloadToast({ kind: 'refused', error: 'no-click', name: 'x1.exe' })).toEqual(downloadToast({ kind: 'refused', error: 'once', name: 'x2.exe' }));
    expect(downloadNote({ kind: 'refused', error: 'agent', name: 'a.zip' })).toMatch(/only on the person's own click/);
    expect(downloadNote({ kind: 'refused', error: 'no-click' })).toMatch(/without the person's click/);
  });
});
