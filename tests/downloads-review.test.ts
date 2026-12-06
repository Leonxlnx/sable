/**
 * The Browser tab's downloads after the security review of 6 Dec (findings 4, 5, 8, 9, 10, 11):
 * the person's ask belongs to one page and one navigation, one physical gesture is one download,
 * names are safe after the cut too, a transfer cannot stay open for ever or be said saved when it
 * is not whole, and a tab changes only for its own pending navigation.
 */
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { freeName, isSource, opensWithSystem, runsAsProgram, safeFileName } from '@shared/local-files';
import { DOWNLOAD_CAP, DownloadGate, IDLE_MS, handleDownload, type DownloadItemLike } from '../electron/downloads';
import { downloadNav } from '@/features/rail/download-nav';
import { downloadToast } from '@/features/rail/download-words';

const PAGE = 7;
const OTHER = 8;
const ZIP = 'http://localhost:8000/a.zip';

function fakeItem(name: string, o: { gesture?: boolean; total?: number; url?: string; chain?: string[]; cancelEnds?: boolean } = {}) {
  const on: Record<string, (...a: unknown[]) => void> = {};
  const item = {
    saved: undefined as string | undefined,
    paused: false,
    cancelled: false,
    resumed: false,
    received: 0,
    total: o.total ?? 1000,
    getFilename: () => name,
    getURL: () => o.url ?? `http://localhost:8000/${name}`,
    getURLChain: () => o.chain ?? [o.url ?? `http://localhost:8000/${name}`],
    getTotalBytes: () => item.total,
    getReceivedBytes: () => item.received,
    hasUserGesture: () => o.gesture ?? true,
    setSavePath: (f: string) => void (item.saved = f),
    pause: () => void (item.paused = true),
    resume: () => void (item.resumed = true),
    cancel: () => {
      item.cancelled = true;
      // An item that says its end at once, inside the call.
      if (o.cancelEnds) on.done?.({}, 'cancelled');
    },
    on: (ev: string, cb: (...a: unknown[]) => void) => void (on[ev] = cb),
    once: (ev: string, cb: (...a: unknown[]) => void) => void (on[ev] = cb),
    fire: (ev: string, ...a: unknown[]) => on[ev]?.(...a),
  };
  return item;
}

function shell(o: { confirm?: boolean } = {}) {
  let now = 1_000_000;
  const said: Record<string, unknown>[] = [];
  const removed: string[] = [];
  const timers: { at: number; fn: () => void; live: boolean }[] = [];
  const gate = new DownloadGate();
  const deps = {
    gate,
    dir: path.join(path.sep, 'home', 'me', 'Downloads'),
    exists: () => false,
    now: () => now,
    say: (m: Record<string, unknown>) => void said.push(m),
    confirmProgram: vi.fn(async () => o.confirm ?? false),
    live: new Map(),
    saved: new Map<string, string>(),
    token: (() => {
      let n = 0;
      return () => String(++n);
    })(),
    after: (ms: number, fn: () => void) => {
      const t = { at: now + ms, fn, live: true };
      timers.push(t);
      return () => void (t.live = false);
    },
    remove: (file: string) => void removed.push(file),
  };
  const download = (item: ReturnType<typeof fakeItem>, id: number = PAGE) => {
    const event = { prevented: false, preventDefault() { this.prevented = true; } };
    handleDownload(event, item as unknown as DownloadItemLike, id, deps);
    return event.prevented;
  };
  /** Moves the clock and runs what came due. */
  const at = (t: number) => {
    now = t;
    for (const x of timers) if (x.live && x.at <= now) (x.live = false), x.fn();
  };
  return { said, removed, gate, deps, download, at, now: () => now, pass: (ms: number) => at(now + ms) };
}

const zip = (o: Parameters<typeof fakeItem>[1] = {}) => fakeItem('a.zip', { gesture: false, ...o });

describe("the person's ask for an address (finding 4)", () => {
  it('is spent only by the page it was made for', () => {
    const sh = shell();
    sh.gate.personAsked(PAGE, ZIP, sh.now());
    expect(sh.download(zip(), OTHER)).toBe(true);
    expect(sh.download(zip())).toBe(false);
    // Once.
    expect(sh.download(zip())).toBe(true);
  });

  it('follows a redirect from the asked address to the file, and nothing that only ends there', () => {
    const sh = shell();
    sh.gate.personAsked(PAGE, 'http://LOCALHOST:8000/latest', sh.now());
    expect(sh.download(zip({ chain: ['http://localhost:8000/latest', ZIP] }))).toBe(false);
    sh.gate.personAsked(PAGE, ZIP, sh.now());
    expect(sh.download(zip({ chain: ['http://localhost:8000/other', ZIP] }))).toBe(true);
  });

  it("comes after the agent's veto, also for the very address asked", () => {
    const sh = shell();
    sh.gate.personAsked(PAGE, ZIP, sh.now());
    sh.gate.agentTouch(PAGE, true, sh.now());
    expect(sh.download(zip())).toBe(true);
    expect(sh.said.at(-1)).toMatchObject({ kind: 'refused', error: 'agent' });
    sh.gate.agentTouch(PAGE, false, sh.now());
    sh.pass(5_000);
    expect(sh.download(zip())).toBe(true);
    expect(sh.said.at(-1)).toMatchObject({ error: 'agent' });
  });

  it('ends when a document loads: the address was a page, and asking it again later downloads nothing', () => {
    const sh = shell();
    sh.gate.personAsked(PAGE, ZIP, sh.now());
    // The person's own navigation begins, then commits a page.
    sh.gate.navigationStarted(PAGE, ZIP);
    sh.gate.committed(PAGE);
    // A script, or an agent's open, asks the same address again, which now answers with a file.
    expect(sh.download(zip())).toBe(true);
    expect(sh.said.at(-1)).toMatchObject({ kind: 'refused', error: 'no-click' });
  });

  it('ends when the page navigates somewhere else, and when it is too old', () => {
    const sh = shell();
    sh.gate.personAsked(PAGE, ZIP, sh.now());
    sh.gate.navigationStarted(PAGE, 'http://localhost:8000/elsewhere');
    expect(sh.download(zip())).toBe(true);
    sh.gate.personAsked(PAGE, ZIP, sh.now());
    sh.pass(31_000);
    expect(sh.download(zip())).toBe(true);
    // What is no web address is never an ask.
    sh.gate.personAsked(PAGE, 'file:///D:/a.zip', sh.now());
    expect(sh.download(zip({ url: 'file:///D:/a.zip' }))).toBe(true);
  });

  it('for a tab with no page yet waits for the page that starts on that address, and for no other', () => {
    const sh = shell();
    sh.gate.personAsked(undefined, ZIP, sh.now());
    // Not spendable by any page as it is.
    expect(sh.download(zip(), OTHER)).toBe(true);
    // A page attaches on another address: not its ask.
    sh.gate.attached(OTHER, 'http://localhost:8000/', sh.now());
    expect(sh.download(zip(), OTHER)).toBe(true);
    sh.gate.attached(PAGE, ZIP, sh.now());
    expect(sh.download(zip())).toBe(false);
    // A page that attaches long after the ask does not get it.
    sh.gate.personAsked(undefined, ZIP, sh.now());
    sh.pass(11_000);
    sh.gate.attached(PAGE, ZIP, sh.now());
    expect(sh.download(zip())).toBe(true);
  });

  it('still asks before a program is kept', () => {
    const sh = shell();
    sh.gate.personAsked(PAGE, 'http://localhost:8000/setup.exe', sh.now());
    const exe = fakeItem('setup.exe', { gesture: false });
    expect(sh.download(exe)).toBe(false);
    expect(exe.paused).toBe(true);
    expect(sh.deps.confirmProgram).toHaveBeenCalledWith('setup.exe');
  });
});

describe('one physical gesture is one download (finding 5)', () => {
  const ev = (sh: ReturnType<typeof shell>, type: string, repeat = false) => sh.gate.personEvent(PAGE, { type, repeat }, sh.now());
  const two = (sh: ReturnType<typeof shell>) => [sh.download(fakeItem('one.zip')), sh.download(fakeItem('two.zip'))];

  it('a press and its release, with the page downloading at both', () => {
    const sh = shell();
    ev(sh, 'mouseDown');
    expect(sh.download(fakeItem('one.zip'))).toBe(false);
    sh.pass(80);
    ev(sh, 'mouseUp');
    expect(sh.download(fakeItem('two.zip'))).toBe(true);
    expect(sh.said.at(-1)).toMatchObject({ error: 'once' });
    // A second button going down while the first is held is the same press.
    ev(sh, 'mouseDown');
    sh.pass(10);
    ev(sh, 'mouseDown');
    expect(two(sh)).toEqual([false, true]);
    // The next press is a new gesture.
    ev(sh, 'mouseUp');
    sh.pass(200);
    ev(sh, 'mouseDown');
    expect(sh.download(fakeItem('two.zip'))).toBe(false);
  });

  it('a touch and its tap, and a second finger', () => {
    const sh = shell();
    ev(sh, 'touchStart');
    expect(sh.download(fakeItem('one.zip'))).toBe(false);
    sh.pass(30);
    ev(sh, 'touchStart');
    sh.pass(60);
    ev(sh, 'touchEnd');
    ev(sh, 'gestureTap');
    expect(sh.download(fakeItem('two.zip'))).toBe(true);
    // A tap with no touch heard before it is a gesture of its own.
    sh.pass(3_000);
    ev(sh, 'gestureTap');
    expect(two(sh)).toEqual([false, true]);
  });

  it("a held key's repeats, and the key's own second event", () => {
    const sh = shell();
    ev(sh, 'rawKeyDown');
    sh.pass(5);
    ev(sh, 'keyDown');
    expect(sh.download(fakeItem('one.zip'))).toBe(false);
    for (let i = 0; i < 5; i++) {
      sh.pass(40);
      ev(sh, 'rawKeyDown', true);
      ev(sh, 'keyDown', true);
      expect(sh.download(fakeItem('two.zip')), `repeat ${i}`).toBe(true);
    }
    sh.pass(300);
    ev(sh, 'rawKeyDown');
    expect(sh.download(fakeItem('two.zip'))).toBe(false);
  });

  it('a press whose release was never heard does not hold the page for ever', () => {
    const sh = shell();
    ev(sh, 'mouseDown');
    sh.pass(11_000);
    ev(sh, 'mouseDown');
    expect(sh.download(fakeItem('one.zip'))).toBe(false);
  });

  it('ends with the document: a new one starts with no gesture', () => {
    const sh = shell();
    ev(sh, 'mouseDown');
    sh.gate.committed(PAGE);
    expect(sh.download(fakeItem('one.zip'))).toBe(true);
    expect(sh.said.at(-1)).toMatchObject({ error: 'no-click' });
  });
});

describe('names (findings 8 and 9)', () => {
  it('a name that is only an ending is that kind of file', () => {
    for (const name of ['.exe', '.cmd', '.BAT', '.ps1', '.lnk', '.sh', 'C:\\x\\.scr']) expect(runsAsProgram(name), name).toBe(true);
    for (const name of ['.gitignore', '.bashrc', '.env', 'exe', '.zip']) expect(runsAsProgram(name), name).toBe(false);
  });

  it('scripts and source never go to the system', () => {
    for (const name of ['a.ts', 'a.mts', 'a.cts', 'a.tsx', 'a.jsx', 'a.js', 'a.mjs', 'a.cjs', 'a.ps1', 'a.bat', 'a.cmd', 'a.vbs', 'a.py', 'a.sh', '.ts', 'A.TSX']) {
      expect(opensWithSystem(name), name).toBe(false);
      expect(isSource(name) || runsAsProgram(name), name).toBe(true);
    }
    for (const name of ['a.pdf', 'a.png', 'a.zip', 'a.json', 'a.md', 'a.css']) expect(opensWithSystem(name), name).toBe(true);
  });

  it('a name is whole after the cut and after its number: no closing dot or space, no device', () => {
    const cutOnDot = `${'a'.repeat(179)}.${'b'.repeat(40)}`;
    const cutOnSpace = `${'a'.repeat(179)} ${'b'.repeat(40)}`;
    const beforeEnding = `${'a'.repeat(175)}. ${'b'.repeat(30)}.zip`;
    for (const name of [cutOnDot, cutOnSpace, beforeEnding, 'con .txt', 'NUL', 'aux.tar.gz', 'a.exe. .', '...']) {
      const safe = safeFileName(name);
      expect(safe, name).not.toMatch(/[. ]$/);
      expect(safe.length, name).toBeLessThanOrEqual(180);
      expect(safe, name).not.toMatch(/^(con|prn|aux|nul|com\d|lpt\d) *(\..*)?$/i);
      const numbered = freeName(name, (n) => n === safe);
      expect(numbered, name).not.toMatch(/[. ]$/);
      expect(numbered, name).not.toBe(safe);
    }
    expect(safeFileName(beforeEnding)).toMatch(/a\.zip$/);
    expect(safeFileName(cutOnDot)).toBe('a'.repeat(179));
  });
});

describe('a transfer (finding 10)', () => {
  it('that brings nothing for a minute is ended, calmly, and its name is free again', () => {
    const sh = shell();
    sh.gate.personInput(PAGE, sh.now());
    const item = fakeItem('big.zip', { total: 0, cancelEnds: true });
    sh.download(item);
    // Bytes keep it alive.
    for (let i = 1; i <= 3; i++) {
      sh.pass(IDLE_MS - 1_000);
      item.received = i * 100;
      item.fire('updated');
    }
    expect(item.cancelled).toBe(false);
    // An update with no new byte does not.
    sh.pass(IDLE_MS - 1_000);
    item.fire('updated');
    sh.pass(2_000);
    expect(item.cancelled).toBe(true);
    expect(sh.said.at(-1)).toMatchObject({ kind: 'failed', error: 'stalled', name: 'big.zip' });
    expect(sh.deps.live.size).toBe(0);
    expect(downloadToast({ kind: 'failed', error: 'stalled', name: 'big.zip' })).toEqual({ text: 'Stopped big.zip: nothing arrived for a minute', level: 'info' });
  });

  it("does not count the person's time with the program question as a stall", async () => {
    const sh = shell({ confirm: true });
    sh.gate.personInput(PAGE, sh.now());
    const exe = fakeItem('setup.exe');
    sh.download(exe);
    sh.pass(IDLE_MS * 3);
    expect(exe.cancelled).toBe(false);
    await vi.waitFor(() => expect(exe.resumed).toBe(true));
    sh.pass(IDLE_MS + 1);
    expect(exe.cancelled).toBe(true);
  });

  it('that ends inside its own cancel still says its end (handlers stand first)', () => {
    const sh = shell();
    sh.gate.personInput(PAGE, sh.now());
    const huge = fakeItem('huge.zip', { total: DOWNLOAD_CAP + 1, cancelEnds: true });
    sh.download(huge);
    expect(sh.said.map((m) => m.kind)).toEqual(['started', 'failed']);
    expect(sh.said.at(-1)).toMatchObject({ error: 'too-big' });
    expect(sh.deps.live.size).toBe(0);
  });

  it('is said saved only when it is whole and within the cap', () => {
    const sh = shell();
    sh.gate.personInput(PAGE, sh.now());
    // Completed with no last update: the size is read at the end.
    const grown = fakeItem('grown.zip', { total: 0 });
    sh.download(grown);
    grown.received = DOWNLOAD_CAP + 5;
    grown.fire('done', {}, 'completed');
    expect(sh.said.at(-1)).toMatchObject({ kind: 'failed', error: 'too-big' });
    expect(sh.removed).toEqual([grown.saved]);
    expect(sh.deps.saved.size).toBe(0);
    sh.gate.personInput(PAGE, sh.now());
    const short = fakeItem('short.zip', { total: 1000 });
    sh.download(short);
    short.received = 400;
    short.fire('done', {}, 'completed');
    expect(sh.said.at(-1)).toMatchObject({ kind: 'failed', error: 'short' });
    expect(sh.removed).toHaveLength(2);
    sh.gate.personInput(PAGE, sh.now());
    const whole = fakeItem('whole.zip', { total: 1000 });
    sh.download(whole);
    whole.received = 1000;
    whole.fire('done', {}, 'completed');
    expect(sh.said.at(-1)).toMatchObject({ kind: 'done', name: 'whole.zip' });
    expect(sh.removed).toHaveLength(2);
    // The idle watch is gone with the item.
    sh.pass(IDLE_MS * 2);
    expect(whole.cancelled).toBe(false);
  });
});

describe('a tab and a download event (finding 11)', () => {
  const page = 'http://localhost:8000/';
  it('closes or restores only for its own pending navigation', () => {
    // The address asked for was a file and the tab shows nothing: it goes.
    expect(downloadNav({ kind: 'started', url: ZIP, from: ZIP }, { pending: ZIP, shown: '', canGoBack: false, named: ZIP })).toBe('close');
    expect(downloadNav({ kind: 'refused', url: ZIP, from: 'http://localhost:8000/latest' }, { pending: 'http://localhost:8000/latest', shown: 'about:blank', canGoBack: false, named: ZIP })).toBe('close');
    // It shows a page: its bar names that page again.
    expect(downloadNav({ kind: 'started', url: ZIP, from: ZIP }, { pending: ZIP, shown: page, canGoBack: false, named: ZIP })).toBe('restore');
    // A loaded page with no way back that downloads from its own address stays (it used to close).
    expect(downloadNav({ kind: 'started', url: page, from: page }, { pending: undefined, shown: page, canGoBack: false, named: page })).toBeNull();
    // A link clicked in a loaded page, while nothing is pending or something else is.
    expect(downloadNav({ kind: 'started', url: ZIP, from: ZIP }, { pending: undefined, shown: page, canGoBack: false, named: page })).toBeNull();
    expect(downloadNav({ kind: 'refused', url: ZIP, from: ZIP }, { pending: 'http://localhost:8000/other', shown: '', canGoBack: false, named: 'http://localhost:8000/other' })).toBeNull();
    // Progress and the end change nothing.
    expect(downloadNav({ kind: 'done', url: ZIP, from: ZIP }, { pending: ZIP, shown: '', canGoBack: false, named: ZIP })).toBeNull();
  });
});
