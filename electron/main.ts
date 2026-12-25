import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, Menu, nativeImage, powerMonitor, powerSaveBlocker, screen, session, shell, webContents, type MenuItemConstructorOptions, type Rectangle, type WebContents } from 'electron';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { writeDurableSync } from '../server/util/durable';
import nodeModule from 'node:module';
import path from 'node:path';
import { closeForQuit } from './quit';
import { startServer, type RunningServer } from '../server/serve';
import { cancelSignInRequest, installSignIn, signInHeld } from './sign-in';
import { RequestFlood, toSlow } from './guest-busy';
import { GuestLog, watchGuestRequests } from './guest-log';
import { bootMark } from '../server/util/boot';
import { fixPathFromLoginShell } from '../server/util/login-env';
import { useQuietConsoles } from '../server/util/quiet-consoles';
import { pageHeaders as csp } from './csp';
import { pickFolder, type ShowFolderDialog } from './folder';
import { preferredPort } from './port';
import { windowsThumbs } from './thumbs';
import { badgePixels, readAttention, TaskbarAttention, type AttentionWindow } from './attention';
import { DownloadGate, handleDownload, type DownloadItemLike } from './downloads';
import { isOwnAddress } from '../shared/own-address';

// Start-up marks (server/util/boot.ts): the process, the entry (main.cjs) and the bundle (its banner)
// starting to run, and here, once the bundle's modules have run.
const early = globalThis as { __sableT00?: number; __sableT0?: number };
bootMark('main:process', performance.timeOrigin);
if (typeof early.__sableT00 === 'number') bootMark('main:loader', early.__sableT00);
if (typeof early.__sableT0 === 'number') bootMark('main:eval', early.__sableT0);
bootMark('main:body');

/**
 * Sable desktop shell. Runs the production server (UI + bridge) in this process on a localhost
 * port and shows it in one hardened window. Bundled to dist-electron/app.cjs (loaded by main.cjs,
 * which turns on Node's compile cache first) by scripts/build-electron.mjs; started with `electron .` from the project root, or packaged by
 * electron-builder (`pnpm desktop:dist`, configured in package.json → build).
 *
 * Development flags (verification only):
 *   --screenshot=<file.png>  wait until the app has rendered, capture the window, quit. The window
 *                            is placed far off-screen and kept out of the taskbar, so it never shows
 *   --eval=<js>              run a snippet in the page before the capture
 *   --wait=<ms>              delay between render (and eval) and capture
 *
 * Environment (verification only):
 *   SABLE_USER_DATA=<dir>    the window's own profile and single-instance lock, so a second copy can
 *                            run beside an installed Sable without being sent to it
 *   SABLE_WINDOW_SHOT=1      with --screenshot, also grab the real window (native buttons included)
 *                            to <file>-window.png when the system allows it
 *   SABLE_DIALOG_STUB=<dir>  with --screenshot, the folder dialog answers <dir> without showing
 */

const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';

/** Preferred port: a stable origin keeps the page's local storage and zoom between runs (`SABLE_PORT` for a test app, port.ts). */
const PREFERRED_PORT = preferredPort(process.env.SABLE_PORT);
const BG = '#070708';
/** The panel browser's own persistent session: its cookies and storage never mix with the app's. */
const BROWSER_PARTITION = 'persist:sable-browser';

const flag = (name: string) => {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
};
const screenshotFile = flag('screenshot');
const evalSnippet = flag('eval');
const captureWait = Number(flag('wait') ?? (evalSnippet ? 3000 : 1200));
/**
 * SABLE_PERF=1 (verification only): a measuring run. The page gets its debug helpers
 * (window.sable, frame stats), the window opens without taking focus, and it keeps drawing
 * when covered, so frame timings are real even on a machine someone is using.
 */
const perfRun = process.env.SABLE_PERF === '1';
/** `--original`: nothing of the person's Customize Sable (their styles, their build) for this run. Shift held at start does the same. */
const original = process.argv.includes('--original');
/** How long after the window opens a held Shift still means "Sable's own look for this run". */
const SHIFT_WINDOW_MS = 4000;

// Everything Sable keeps lives under SABLE_HOME when it is set (verification runs use a temp folder).
app.setName('Sable');
// The user-data folder also keys the single-instance lock, so it is set before the lock is requested.
app.setPath(
  'userData',
  process.env.SABLE_USER_DATA
    ? path.resolve(process.env.SABLE_USER_DATA)
    : process.env.SABLE_HOME
      ? path.join(process.env.SABLE_HOME, 'desktop')
      : path.join(app.getPath('appData'), 'Sable'),
);
app.enableSandbox();
// The same id as electron-builder's appId, so the taskbar groups the window with the pinned
// shortcut and notifications carry the app's name and icon.
if (isWin) app.setAppUserModelId('io.github.leonxlnx.sable');
if (isMac) {
  // The standard About panel (Sable menu > About Sable): name, version and the copyright line.
  app.setAboutPanelOptions({ applicationName: 'Sable', applicationVersion: app.getVersion(), copyright: 'Copyright © 2026 Leonxlnx', website: 'https://github.com/Leonxlnx/sable' });
  // `electron .` shows Electron's own Dock icon; the packaged app carries Sable's (icon.icns).
  if (!app.isPackaged) {
    const icon = nativeImage.createFromPath(path.join(__dirname, 'icon-mac.png'));
    if (!icon.isEmpty()) app.dock?.setIcon(icon);
  }
}

// The Agent SDK starts the Claude Code binary that ships with the app (an extra resource when
// packaged, the staged copy in dist-resources/ when run from the project); see build-electron.mjs.
if (!process.env.SABLE_CLAUDE_BIN) {
  const exe = isWin ? 'claude.exe' : 'claude';
  const bin = app.isPackaged ? path.join(process.resourcesPath, 'claude', exe) : path.join(app.getAppPath(), 'dist-resources', 'claude', exe);
  if (existsSync(bin)) process.env.SABLE_CLAUDE_BIN = bin;
}
// What agents start in the background opens no console windows (Windows; server/util/quiet-consoles.ts).
useQuietConsoles(process.env.SABLE_HOME ?? path.join(app.getPath('home'), '.sable'));
if (screenshotFile || perfRun) {
  // Keep rendering when the window is covered or the display is off, so the capture is never blank.
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
}

let server: RunningServer | undefined;
let win: BrowserWindow | undefined;
let appOrigin = '';

/* ── window state ── */

interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function loadWindowState(): WindowState {
  const fallback: WindowState = { width: 1360, height: 860 };
  try {
    const s = JSON.parse(readFileSync(stateFile(), 'utf8')) as WindowState;
    if (!(s.width >= 900 && s.height >= 600)) return fallback;
    if (typeof s.x === 'number' && typeof s.y === 'number') {
      // Drop the position when it no longer lands on a connected display.
      const b: Rectangle = { x: s.x, y: s.y, width: s.width, height: s.height };
      const area = screen.getDisplayMatching(b).workArea;
      const visible = b.x < area.x + area.width - 80 && b.x + b.width > area.x + 80 && b.y >= area.y - 8 && b.y < area.y + area.height - 80;
      if (!visible) return { width: Math.min(s.width, area.width), height: Math.min(s.height, area.height), maximized: s.maximized };
    }
    return s;
  } catch {
    return fallback;
  }
}

/**
 * With a hidden title bar on Windows (at fractional scale factors) a new window comes out a few
 * pixels larger than requested, so a saved size would creep every run. Measured once per window
 * and subtracted when saving.
 */
let sizeDrift = { width: 0, height: 0 };

function measureDrift(w: BrowserWindow, requested: WindowState) {
  const b = w.getNormalBounds();
  sizeDrift = { width: b.width - requested.width, height: b.height - requested.height };
  if (Math.abs(sizeDrift.width) > 16 || Math.abs(sizeDrift.height) > 16) sizeDrift = { width: 0, height: 0 }; // clamped by a small display
}

function saveWindowState(w: BrowserWindow) {
  try {
    const normal = w.getNormalBounds();
    const state: WindowState = {
      x: normal.x,
      y: normal.y,
      width: normal.width - sizeDrift.width,
      height: normal.height - sizeDrift.height,
      maximized: w.isMaximized(),
    };
    mkdirSync(path.dirname(stateFile()), { recursive: true });
    writeDurableSync(stateFile(), JSON.stringify(state));
  } catch {
    /* not worth failing a close over */
  }
}

/* ── security ── */

function openOutside(target: string) {
  try {
    const u = new URL(target);
    if (u.protocol === 'http:' || u.protocol === 'https:') void shell.openExternal(u.href);
  } catch {
    /* not a URL: ignore */
  }
}

const isAppUrl = (target: string) => {
  try {
    return new URL(target).origin === appOrigin;
  } catch {
    return false;
  }
};

/**
 * What the panel browser may show: web pages, never the app itself (its port on any loopback spelling:
 * localhost, 127.x, [::1], 0.0.0.0, a trailing dot; `shared/own-address.ts`), files or internal pages.
 */
const isViewable = (target: string) => {
  if (target === 'about:blank') return true;
  try {
    const u = new URL(target);
    return (u.protocol === 'http:' || u.protocol === 'https:') && !isOwnAddress(u.href, appOrigin);
  } catch {
    return false;
  }
};

/** Calls from the app's own page in the main window; anything else (guests, other frames) is refused. */
const fromApp = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => isAppUrl(e.senderFrame?.url ?? '') && e.sender === win?.webContents;

/** What the page's own window controls show: maximised (restore icon), focused (full strength), full screen (hidden). */
const windowState = (w: BrowserWindow) => ({ maximized: w.isMaximized(), focused: w.isFocused(), fullScreen: w.isFullScreen() });

/** Window calls from the page: the native folder dialog and the window controls (Windows, Linux). */
function windowCalls() {
  const stub = screenshotFile ? process.env.SABLE_DIALOG_STUB : undefined;
  ipcMain.handle('sable:pick-folder', async (e, suggested: unknown) => {
    if (!fromApp(e) || !win) throw new Error('Not allowed');
    const owner = win;
    const show: ShowFolderDialog = stub
      ? async (opts) => {
          console.log(`[pick-folder] stubbed dialog, starting in ${opts.defaultPath ?? '(default)'}`);
          return { canceled: false, filePaths: [stub] };
        }
      : (opts) => dialog.showOpenDialog(owner, opts);
    return pickFolder(show, suggested);
  });

  // The page draws minimise, maximise / restore and close itself (macOS keeps its traffic lights).
  ipcMain.on('sable:window', (e, command: unknown) => {
    if (isMac || !fromApp(e) || !win) return;
    if (command === 'minimize') win.minimize();
    else if (command === 'toggle-maximize') {
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    } else if (command === 'close') win.close();
  });
  ipcMain.handle('sable:window-state', (e) => {
    if (!fromApp(e) || !win) throw new Error('Not allowed');
    return windowState(win);
  });
}

/*
 * "This chat needs you" on the taskbar (attention.ts): the page sends the number of chats waiting
 * and whether a chat just started waiting; a notification's click asks for the window. A
 * verification run (--screenshot) never flashes or raises its window: it records the calls instead
 * (`globalThis.__sableAttention.calls`, read through --inspect), and its window has no taskbar button.
 */
const attentionLog: { calls: { fn: string; at: number; [k: string]: unknown }[] } = { calls: [] };
const note = (fn: string, more: Record<string, unknown> = {}) => {
  attentionLog.calls.push({ fn, at: Date.now(), ...more });
  if (attentionLog.calls.length > 200) attentionLog.calls.shift();
};

/** The overlay at the size the taskbar shows it on the window's display (16 px at 100%). */
function badgeImage(count: number) {
  const scale = win ? screen.getDisplayMatching(win.getBounds()).scaleFactor : 1;
  const size = Math.max(16, Math.round(16 * scale));
  return nativeImage.createFromBitmap(badgePixels(count, size), { width: size, height: size });
}

const taskbar = new TaskbarAttention({ platform: process.platform, image: badgeImage, dock: isMac ? app.dock : undefined });

/** The window as the taskbar sees it; in a verification run every call is recorded and nothing flashes. */
function attentionWindow(w: BrowserWindow | undefined): AttentionWindow | undefined {
  if (!w || !screenshotFile) return w;
  return {
    setOverlayIcon: (image, description) => {
      const img = image as Electron.NativeImage | null;
      note('setOverlayIcon', { description, size: img ? img.getSize() : null, png: img ? img.toDataURL() : null });
      w.setOverlayIcon(img, description);
    },
    flashFrame: (flag) => note('flashFrame', { flag }),
    isFocused: () => w.isFocused(),
    isDestroyed: () => w.isDestroyed(),
  };
}

function attentionCalls() {
  if (screenshotFile) (globalThis as { __sableAttention?: unknown }).__sableAttention = attentionLog;
  ipcMain.on('sable:attention', (e, msg: unknown) => {
    const next = readAttention(msg);
    if (!next || !fromApp(e) || !win) return;
    taskbar.set(attentionWindow(win), next);
  });
  // A notification's click: the window comes forward (restored when minimised).
  ipcMain.on('sable:attention-focus', (e) => {
    if (!fromApp(e) || !win) return;
    if (screenshotFile) return note('focus');
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
}

/** Keeps the page's window controls in step with the window: restore icon while maximised, dimmed while unfocused. */
function reportWindowState(w: BrowserWindow) {
  // On a Mac the page only needs to know about full screen (the traffic lights go away).
  const push = () => {
    if (!w.isDestroyed()) w.webContents.send('sable:window-state', windowState(w));
  };
  for (const ev of ['maximize', 'unmaximize', 'restore', 'focus', 'blur', 'enter-full-screen', 'leave-full-screen'] as const) w.on(ev as 'focus', push);
}

/*
 * What a panel page tells the app goes out in small batches: a page that logs in a loop, fires
 * thousands of failing requests or hangs must never flood the app's window (or this process, which
 * also runs the bridge) with one message per line. At most EVENT_LINES console lines and
 * EVENT_NET failed requests per page per beat are passed on; the rest are counted.
 */
const EVENT_BEAT = 200;
const EVENT_LINES = 60;
const EVENT_NET = 30;

type BrowserEvent = { type: string; id?: number; [k: string]: unknown };
const outbox: BrowserEvent[] = [];
let outboxTimer: ReturnType<typeof setTimeout> | undefined;
/** Each entry carries its own document from the moment it is recorded (guest-log.ts), so a late one of an old document is dropped. */
const guestLog = new GuestLog({ lines: EVENT_LINES, net: EVENT_NET, requests: 4_000 });

function flushBrowserEvents() {
  outboxTimer = undefined;
  outbox.push(...guestLog.flush());
  const batch = outbox.splice(0);
  if (batch.length && win && !win.isDestroyed()) win.webContents.send('sable:browser-event', batch);
}

/** Queues one event for the app's window; sent with the next beat. */
function toApp(ev: BrowserEvent) {
  outbox.push(ev);
  outboxTimer ??= setTimeout(flushBrowserEvents, EVENT_BEAT);
}

function queueConsole(id: number, line: { level: string; text: string; source?: string }) {
  // A page held for a sign-in says nothing to the app (so nothing of it can reach the agent).
  if (signInHeld(id)) return;
  guestLog.console(id, line);
  outboxTimer ??= setTimeout(flushBrowserEvents, EVENT_BEAT);
}

/** A failed request, as the document it started on (`doc`). */
function queueNet(id: number, doc: number, ev: { url: string; method: string; status?: number; error?: string }) {
  if (signInHeld(id)) return;
  guestLog.net(id, doc, ev);
  outboxTimer ??= setTimeout(flushBrowserEvents, EVENT_BEAT);
}

/** The keys the Browser tab answers while focus is inside its page (keys typed there never reach the app). */
function guestKey(input: Electron.Input): string | undefined {
  if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return undefined;
  const k = input.key.toLowerCase();
  if (input.shift) return k === 't' ? 'shift+t' : undefined;
  return k === 'f' || k === 't' || k === 'w' || k === 'l' ? k : undefined;
}

/** Pages inside the panel browser (<webview> guests): web navigation only, popups stay in the view. */
function guardGuest(contents: WebContents) {
  const guard = (e: { url: string; preventDefault(): void }) => {
    if (isViewable(e.url)) return;
    e.preventDefault();
    // Said to the tab (only the kind of address, "mailto:", or that it was Sable itself): an agent whose click went nowhere hears why.
    if (ours()) toApp({ type: 'blocked', id: contents.id, ...(isOwnAddress(e.url, appOrigin) ? { kind: 'own' } : { url: (/^[a-z][a-z0-9+.-]*:/i.exec(e.url)?.[0] ?? '').slice(0, 30).toLowerCase() }) });
  };
  contents.on('will-navigate', guard);
  contents.on('will-redirect', guard);
  contents.on('will-attach-webview', (e) => e.preventDefault());
  // A new document commits: what the old one logged and has not gone out yet goes first, as the old
  // document's, then the new document (the window starts the new page's log at that moment, once).
  contents.on('did-navigate', () => {
    // On the same channel as the batches, after every batch of the old document, and at once: the
    // window must not read the old page's log under the new address while a beat waits.
    outbox.push(...guestLog.commit(contents.id));
    if (outboxTimer) clearTimeout(outboxTimer);
    flushBrowserEvents();
  });
  contents.on('did-finish-load', () => {
    const id = contents.id;
    const doc = guestLog.doc(id);
    // One trip through the loaded main frame lets its load handlers run before we take the
    // outstanding requests. A reply from a replaced document cannot certify its successor.
    void contents.mainFrame.executeJavaScript('void 0').then(() => {
      if (contents.isDestroyed()) return;
      guestLog.loadEnded(id, doc);
      outboxTimer ??= setTimeout(flushBrowserEvents, EVENT_BEAT);
    }, () => {});
  });
  const ours = () => {
    const host = contents.hostWebContents;
    return !!host && host === win?.webContents;
  };
  contents.on('before-input-event', (e, input) => {
    const key = guestKey(input);
    if (!key || !ours()) return;
    e.preventDefault();
    toApp({ type: 'key', id: contents.id, key });
    flushBrowserEvents();
  });
  // A page that stops answering (a busy loop) gets a calm state in its tab; it may come back by itself.
  const hang = (on: boolean) => () => {
    if (ours()) toApp({ type: 'hang', id: contents.id, on });
  };
  (contents as unknown as NodeJS.EventEmitter).on('unresponsive', hang(true));
  (contents as unknown as NodeJS.EventEmitter).on('responsive', hang(false));
  // A navigation that ends on the engine's own error page commits no document: what waited for one
  // (its own failed answer) is the current page's. -3 is a load another navigation replaced.
  contents.on('did-fail-load', (_e, code, _text, _url, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    guestLog.settle(contents.id);
    outboxTimer ??= setTimeout(flushBrowserEvents, EVENT_BEAT);
  });
  contents.once('destroyed', () => {
    guestLog.forget(contents.id);
    hidden.delete(contents.id);
    agentHands.delete(contents.id);
    lastNet.delete(contents.id);
    reqCount.forget(contents.id);
    for (const [r, f] of flying) if (f.wc === contents.id) flying.delete(r);
  });
  contents.setWindowOpenHandler(({ url }) => {
    const opens = isViewable(url) && url !== 'about:blank';
    if (opens) void contents.loadURL(url).catch(() => {});
    // The agent's tools say so: a new window never opens, its page loads in the same view.
    if (ours()) toApp({ type: 'popup', id: contents.id, url: opens ? url.slice(0, 300) : '' });
    return { action: 'deny' };
  });
  // A page may ask before it is left (beforeunload). The panel has no such question to show, and
  // unanswered it held the tab on that page for ever: a link, the address bar and the agent's
  // browser_open all did nothing. The page is left.
  contents.on('will-prevent-unload', (e) => {
    e.preventDefault();
    if (ours()) toApp({ type: 'dialog', id: contents.id, kind: 'leave', answer: 'accepted', text: '' });
  });
  guestDialogs(contents);
  // Again once the view is attached and before its first page runs: by then the engine's own listener is certainly there.
  contents.once('did-start-navigation', () => guestDialogs(contents));
}

/**
 * Guests an agent's tool is working right now, each until a time (browser-agent.ts says when a call
 * starts and ends; a little after its end still counts, for what the page does on a timer).
 */
const agentHands = new Map<number, number>();
/** Downloads (electron/downloads.ts): who may download on each page, those on their way and those saved this run, by token. */
const downloadGate = new DownloadGate();
const liveDownloads = new Map<string, { item: DownloadItemLike; file: string }>();
const savedDownloads = new Map<string, string>();
let downloadSeq = 0;
const agentAt = (id: number) => (agentHands.get(id) ?? 0) > Date.now();

/**
 * A page's alert, confirm or prompt stops its scripts until it is answered, and the answer is a system
 * dialog over the window. While an agent's tool works the page nobody may be there to answer it, and
 * the tool would wait out its time limit: such a dialog is accepted at once and the agent is told
 * what it said (`dialog` event). A dialog the person raises is theirs, as before.
 */
type DialogInfo = { dialogType?: string; messageText?: string; defaultPromptText?: string };
type DialogDone = (ok: boolean, text: string) => void;
type DialogListener = (info: DialogInfo, done: DialogDone) => void;
const dialogTakers = new WeakMap<WebContents, { own: DialogListener[]; mine: DialogListener }>();

/**
 * Puts Sable's answer before the engine's own for this guest's dialogs. Safe to call again: whatever
 * other listener is there by then (the engine adds its own when the contents are made, which may be
 * after this first ran) is moved behind ours, so the system dialog only ever shows when ours asks for it.
 */
function guestDialogs(contents: WebContents) {
  if (contents.isDestroyed()) return;
  const em = contents as unknown as NodeJS.EventEmitter;
  let t = dialogTakers.get(contents);
  if (!t) {
    const own: DialogListener[] = [];
    const mine: DialogListener = (info, done) => {
      const kind = info?.dialogType === 'confirm' ? 'confirm' : info?.dialogType === 'prompt' ? 'prompt' : 'alert';
      // A verification run (--screenshot) never shows a system dialog either.
      if (agentAt(contents.id) || screenshotFile) {
        done(true, kind === 'prompt' ? String(info?.defaultPromptText ?? '') : '');
        toApp({ type: 'dialog', id: contents.id, kind, answer: 'accepted', text: String(info?.messageText ?? '').slice(0, 500) });
        if (outboxTimer) clearTimeout(outboxTimer);
        flushBrowserEvents();
        return;
      }
      if (own.length) {
        for (const l of own) l.call(contents, info, done);
        return;
      }
      const owner = win && !win.isDestroyed() ? win : undefined;
      const options = { message: String(info?.messageText ?? ''), buttons: kind === 'alert' ? ['OK'] : ['OK', 'Cancel'], defaultId: 0, cancelId: kind === 'alert' ? 0 : 1 };
      void (owner ? dialog.showMessageBox(owner, options) : dialog.showMessageBox(options)).then(
        (r) => done(r.response === 0, ''),
        () => done(false, ''),
      );
    };
    t = { own, mine };
    dialogTakers.set(contents, t);
  }
  for (const l of em.listeners('-run-dialog') as DialogListener[]) if (l !== t.mine && !t.own.includes(l)) t.own.push(l);
  em.removeAllListeners('-run-dialog');
  em.on('-run-dialog', t.mine);
}

/**
 * Requests of panel pages that have not ended yet, for browser_wait: "the network is quiet" is not
 * known from the page's own timing entries, which list a request only once it ended. Sockets are left
 * out. A stream that stays open is no request to wait for: one whose answer began `BODY_MS` ago and
 * has not ended (server-sent events, as a dev server's reload channel is), and any request older than
 * `STREAM_MS` (long polling).
 */
const flying = new Map<number, { wc: number; url: string; at: number; answered?: number }>();
const lastNet = new Map<number, number>();
const STREAM_MS = 10_000;
const BODY_MS = 1_500;

function netBegan(d: { id: number; webContentsId?: number; url: string; resourceType?: string }) {
  if (typeof d.webContentsId !== 'number' || d.resourceType === 'webSocket') return;
  let url = d.url;
  try {
    const u = new URL(d.url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
    url = u.origin + u.pathname;
  } catch {
    return;
  }
  flying.delete(d.id);
  flying.set(d.id, { wc: d.webContentsId, url: url.slice(0, 300), at: Date.now() });
  while (flying.size > 4_000) flying.delete(flying.keys().next().value as number);
  lastNet.set(d.webContentsId, Date.now());
}

function netEnded(id: number, wc?: number) {
  if (flying.delete(id) && typeof wc === 'number') lastNet.set(wc, Date.now());
}

function pendingOf(wc: number): { count: number; quietMs: number; urls: string[] } {
  const now = Date.now();
  const urls: string[] = [];
  let count = 0;
  for (const f of flying.values()) {
    if (f.wc !== wc || now - f.at > STREAM_MS || (f.answered !== undefined && now - f.answered > BODY_MS)) continue;
    count++;
    if (urls.length < 5) urls.push(f.url);
  }
  return { count, quietMs: now - (lastNet.get(wc) ?? 0), urls };
}

/**
 * The <webview> element forwards every console line of its page to the app's window as a message of
 * its own; a page logging in a loop would bury the app in them. Once the guest is attached (its
 * forwarding is in place), that is replaced by the batched, capped feed.
 */
function batchConsole(guest: WebContents) {
  guest.removeAllListeners('console-message');
  const rate = { n: 0, since: Date.now(), strikes: 0 };
  guest.on('console-message', (d) => {
    // Every line reaches this process one by one, whatever happens after: a flood is calmed in the page itself.
    const now = Date.now();
    rate.n++;
    if (now - rate.since >= 1000) {
      const perSecond = (rate.n * 1000) / (now - rate.since);
      rate.n = 0;
      rate.since = now;
      if (perSecond > FLOOD_STOP) {
        if (++rate.strikes >= 2) stopFlood(guest);
      } else rate.strikes = 0;
      if (perSecond > FLOOD_TAME) void guest.executeJavaScript(TAME_CONSOLE).catch(() => {});
    }
    const msg = typeof d.message === 'string' ? d.message : '';
    if (!msg) return;
    const source = d.sourceId ? `${d.sourceId.replace(/[?#].*$/, '').slice(0, 280)}${d.lineNumber ? `:${d.lineNumber}` : ''}` : undefined;
    queueConsole(guest.id, { level: d.level, text: msg.slice(0, 1000), source });
  });
}

/*
 * Console floods. Each line a page logs costs this process (which also runs the bridge) an event,
 * before anything can drop it: a page logging tens of thousands of lines a second would freeze
 * the app and finally run it out of memory. Above FLOOD_TAME lines a second the page's console is
 * limited in the page itself (200 lines a second, with a note of how many were left out; a page
 * that logs less keeps its untouched console and true source lines). A page that keeps flooding
 * above FLOOD_STOP for two seconds (it never yields, so it cannot be calmed) is stopped: its tab
 * shows that, with Reload.
 */
const FLOOD_TAME = 1500;
const FLOOD_STOP = 4_000;
const TAME_CONSOLE = `(() => {
  if (window.__sableConsoleLimit) return;
  window.__sableConsoleLimit = true;
  const c = console;
  const info = c.info;
  let n = 0, since = 0, left = 0;
  const pass = () => {
    const now = performance.now();
    if (now - since >= 1000) {
      if (left) info.call(c, 'Sable left out ' + left + ' console lines (the page logged too fast)');
      since = now; n = 0; left = 0;
    }
    if (++n <= 200) return true;
    left++;
    return false;
  };
  for (const k of ['log', 'info', 'warn', 'error', 'debug', 'trace', 'dir', 'dirxml', 'table', 'count', 'assert', 'timeLog', 'group', 'groupCollapsed']) {
    const f = c[k];
    if (typeof f === 'function') c[k] = function () { if (pass()) return f.apply(this, arguments); };
  }
  addEventListener('error', (e) => { if (!pass()) e.preventDefault(); }, true);
  addEventListener('unhandledrejection', (e) => { if (!pass()) e.preventDefault(); }, true);
})()`;

function stopFlood(guest: WebContents) {
  if (guest.isDestroyed()) return;
  toApp({ type: 'flood', id: guest.id });
  flushBrowserEvents();
  try {
    guest.forcefullyCrashRenderer();
  } catch {
    /* already gone */
  }
}

/*
 * Request floods. The network service is shared with the app itself (its own page and the bridge's
 * socket), so a page firing thousands of requests a second can stall Sable. Every finished or failed
 * request of a panel page is counted per page; one that keeps above REQ_STOP a second for two
 * seconds in a row is stopped like a console flood (its tab shows that, with Reload).
 */
const REQ_STOP = 1_200;
const reqCount = new RequestFlood(REQ_STOP);

function countRequest(id: number | undefined) {
  if (typeof id !== 'number') return;
  // A request that ends after its page went counts nothing (and makes no entry for that page again).
  const guest = () => webContents.fromId(id);
  if (!reqCount.count(id, Date.now(), () => !!guest() && !guest()!.isDestroyed())) return;
  const g = guest();
  if (g && !g.isDestroyed() && g.getType() === 'webview') stopFlood(g);
}

/*
 * A page the user is not looking at (another tab, another pane, another chat's page kept alive) is
 * muted, and slowed down once it is seen busy, so a busy page in the background costs a fraction of
 * a core instead of a whole one. Only once busy: the slowing itself (DevTools' CPU throttling)
 * costs about 6% of a core per page however idle the page is, measured on a quiet form, which with
 * every chat's page kept alive was the whole idle cost. Never the page in front: it runs at full speed.
 */
const hidden = new Set<number>();
const HIDDEN_CPU_RATE = 10;
/** A hidden page's process above this share of a core (over the last look) is slowed until it shows again. */
const BUSY_CPU = 15;
const BUSY_LOOK_MS = 5_000;
let busyLook: ReturnType<typeof setInterval> | undefined;

/** The guests that share a process with `guest` (two tabs of one site can). */
function peersOf(guest: WebContents): WebContents[] {
  let pid = 0;
  try {
    pid = guest.getOSProcessId();
  } catch {
    return [];
  }
  return webContents.getAllWebContents().filter((w) => w.getType() === 'webview' && !w.isDestroyed() && w.hostWebContents === win?.webContents && safePid(w) === pid);
}

function setGuestShown(guest: WebContents, shown: boolean) {
  if (shown) hidden.delete(guest.id);
  else hidden.add(guest.id);
  try {
    guest.setAudioMuted(!shown);
  } catch {
    /* gone */
  }
  // A page that shows runs at full speed, and so does every page in its process.
  if (shown) for (const w of peersOf(guest)) throttle(w, 1);
  if (hidden.size && !busyLook) {
    // The first reading only starts the measure (it says each process's use since the last call).
    app.getAppMetrics();
    busyLook = setInterval(lookForBusy, BUSY_LOOK_MS);
  } else if (!hidden.size && busyLook) {
    clearInterval(busyLook);
    busyLook = undefined;
  }
}

/** Slows the hidden pages whose process kept a core busy, when no page in that process shows. */
function lookForBusy() {
  if (!hidden.size) {
    clearInterval(busyLook);
    busyLook = undefined;
    return;
  }
  const busy = new Set(app.getAppMetrics().filter((m) => m.type === 'Tab' && m.cpu.percentCPUUsage > BUSY_CPU).map((m) => m.pid));
  for (const id of [...hidden]) {
    const guest = webContents.fromId(id);
    if (!guest || guest.isDestroyed()) hidden.delete(id);
  }
  const guests = webContents.getAllWebContents().filter((w) => w.getType() === 'webview' && !w.isDestroyed() && w.hostWebContents === win?.webContents);
  // A page an agent's tool works right now is in use, shown or not: a slowed page fails the tool's own time limits.
  const slow = new Set(toSlow(guests.map((w) => ({ id: w.id, pid: safePid(w), hidden: hidden.has(w.id) && !agentAt(w.id) })), busy));
  for (const w of guests) if (slow.has(w.id)) throttle(w, HIDDEN_CPU_RATE);
}

const safePid = (w: WebContents) => {
  try {
    return w.getOSProcessId();
  } catch {
    return -1;
  }
};

function throttle(guest: WebContents, rate: number) {
  const dbg = guest.debugger;
  try {
    if (!dbg.isAttached()) {
      if (rate === 1) return;
      dbg.attach('1.3');
    }
    void dbg.sendCommand('Emulation.setCPUThrottlingRate', { rate }).catch(() => {});
  } catch {
    /* another debugger holds the page, or it is gone: it runs as it is */
  }
}

function hardenBrowser() {
  const ses = session.fromPartition(BROWSER_PARTITION);
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  // Local files never load in the panel browser, whoever asks.
  ses.protocol.handle('file', () => new Response('Files do not open in the panel browser.', { status: 403, headers: { 'content-type': 'text/plain' } }));
  // Downloads (electron/downloads.ts): only the person's own click on that page saves, to their Downloads
  // folder, never opened after; a program only once they said yes. Said with the page it came from.
  ses.on('will-download', (e, item, wc) => {
    const id = wc && !wc.isDestroyed() ? wc.id : undefined;
    handleDownload(e, item, id, {
      gate: downloadGate,
      dir: app.getPath('downloads'),
      exists: existsSync,
      now: Date.now,
      say: (m) => {
        if (win && !win.isDestroyed()) win.webContents.send('sable:browser-event', { type: 'download', id, ...m });
      },
      confirmProgram: async (name) => {
        const opts = { type: 'warning' as const, buttons: ['Save', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true, message: `Save ${name}?`, detail: 'It is a program or a script: it can run on this computer. Save it only if you trust the page it came from.' };
        const r = win && !win.isDestroyed() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
        return r.response === 0;
      },
      live: liveDownloads,
      saved: savedDownloads,
      token: () => String(++downloadSeq),
      remove: (file) => {
        try {
          rmSync(file, { force: true });
        } catch {
          /* still there: it was said as not saved */
        }
      },
    });
  });
  // The person asked a tab for an address themselves (its address field, a link in the conversation): if that
  // navigation is a file, it is theirs. Bound to the tab's own page; a tab with no page yet (0) gets it when its page attaches.
  ipcMain.on('sable:browser-asked', (e, id: unknown, url: unknown) => {
    if (!fromApp(e) || typeof url !== 'string' || url.length > 4096) return;
    if (!id) return void downloadGate.personAsked(undefined, url, Date.now());
    const guest = webContents.fromId(Number(id));
    if (!guest || guest.isDestroyed() || guest.getType() !== 'webview' || guest.hostWebContents !== e.sender) return;
    downloadGate.personAsked(guest.id, url, Date.now());
  });
  // Cancel and "Show in folder" from a download's toast: only a download of this run, by its token.
  ipcMain.on('sable:download-cancel', (e, token: unknown) => {
    if (!fromApp(e)) return;
    liveDownloads.get(String(token))?.item.cancel();
  });
  ipcMain.on('sable:download-reveal', (e, token: unknown) => {
    if (!fromApp(e)) return;
    const file = savedDownloads.get(String(token));
    if (file && existsSync(file)) shell.showItemInFolder(file);
  });

  // Saved sign-ins: decrypted and filled only here, in main (electron/sign-in.ts). The same folder the bridge's store uses.
  installSignIn({ partition: BROWSER_PARTITION, home: process.env.SABLE_HOME ?? path.join(app.getPath('home'), '.sable'), window: () => win, fromApp });

  ipcMain.handle('sable:browser-capture', async (e, id: unknown, forAgent: unknown) => {
    if (!fromApp(e)) throw new Error('Not allowed');
    const guest = webContents.fromId(Number(id));
    if (!guest || guest.getType() !== 'webview' || guest.hostWebContents !== e.sender) throw new Error('That page is gone');
    // No picture of a page held for a sign-in: neither for the agent nor for a message (it would be sent on).
    if (signInHeld(guest.id)) throw new Error('A sign-in holds this page');
    // A page that hangs may never paint again: the capture gives up rather than keep the caller waiting.
    const image = await Promise.race([guest.capturePage(), sleep(8000).then(() => Promise.reject(new Error('The page did not answer in time')))]);
    const { width, height } = image.getSize();
    const side = Math.max(width, height);
    // For the agent: at most 1568 px on the long side (what models look at in full) and JPEG, so it stays small.
    const max = forAgent === true ? 1568 : 2000;
    const fit = side > max ? image.resize(width >= height ? { width: max } : { height: max }) : image;
    if (forAgent === true) return `data:image/jpeg;base64,${fit.toJPEG(80).toString('base64')}`;
    return fit.toDataURL();
  });

  // Failed requests of panel pages, for the agent's browser_read: the address without its query, the
  // method, and the status or the network error. Never headers or bodies.
  const reportNet = (d: { id: number; webContentsId?: number; url: string; method: string; statusCode?: number; error?: string }) => {
    if (typeof d.webContentsId !== 'number') return;
    // The document the request started on, whatever its outcome (and the request is forgotten).
    const doc = guestLog.end(d.id, d.webContentsId, d.error === undefined);
    // Even a successful or aborted request can be the last one outstanding at load.
    if (guestLog.awaitingLoadBatch(d.webContentsId)) outboxTimer ??= setTimeout(flushBrowserEvents, EVENT_BEAT);
    if (!win || win.isDestroyed() || (d.statusCode !== undefined && d.statusCode < 400) || d.error === 'net::ERR_ABORTED') return;
    let url = d.url;
    try {
      const u = new URL(d.url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
      url = u.origin + u.pathname;
    } catch {
      return;
    }
    queueNet(d.webContentsId, doc, { url: url.slice(0, 300), method: d.method, status: d.statusCode, error: d.error?.slice(0, 80) });
  };
  // Every request of a panel page to the app itself is cancelled, whatever made it: a navigation, a
  // redirect, a frame, a fetch or a socket (will-navigate never hears a load the window asks for).
  watchGuestRequests(ses.webRequest, guestLog, (d) => isOwnAddress(d.url, appOrigin) || cancelSignInRequest(d), netBegan);
  ses.webRequest.onResponseStarted((d) => {
    const f = flying.get(d.id);
    if (f && f.answered === undefined) f.answered = Date.now();
  });
  ses.webRequest.onCompleted((d) => {
    netEnded(d.id, d.webContentsId);
    countRequest(d.webContentsId);
    reportNet({ id: d.id, webContentsId: d.webContentsId, url: d.url, method: d.method, statusCode: d.statusCode });
  });
  ses.webRequest.onErrorOccurred((d) => {
    netEnded(d.id, d.webContentsId);
    countRequest(d.webContentsId);
    // An aborted request (a navigation away, a cancelled fetch) is not a failure worth reporting (reportNet forgets it).
    reportNet({ id: d.id, webContentsId: d.webContentsId, url: d.url, method: d.method, error: d.error });
  });
  // The Browser tab says which of its pages is in front; the others are muted and slowed down.
  ipcMain.on('sable:browser-shown', (e, id: unknown, shown: unknown) => {
    if (!fromApp(e)) return;
    const guest = webContents.fromId(Number(id));
    if (!guest || guest.isDestroyed() || guest.getType() !== 'webview' || guest.hostWebContents !== e.sender) return;
    setGuestShown(guest, shown === true);
  });
  // An agent's tool starts or ends its work on a page (browser-agent.ts): dialogs the page raises meanwhile are answered at once.
  ipcMain.on('sable:browser-agent', (e, id: unknown, on: unknown) => {
    if (!fromApp(e)) return;
    const guest = webContents.fromId(Number(id));
    if (!guest || guest.isDestroyed() || guest.getType() !== 'webview' || guest.hostWebContents !== e.sender) return;
    // Never open-ended: a call that did not say it ended (the window reloaded) stops counting by itself.
    agentHands.set(guest.id, Date.now() + (on === true ? 60_000 : 1_500));
    // Downloads: the page counts as the agent's for a while after its tool let go (electron/downloads.ts).
    downloadGate.agentTouch(guest.id, on === true, Date.now());
    // A hidden page slowed for being busy runs at full speed while the tool works it (`lookForBusy` leaves it so).
    if (on === true && hidden.has(guest.id)) throttle(guest, 1);
  });
  // One of Sable's page scripts, run in the page's own document (browser-scripts.ts; the window could
  // run it through its <webview> as well, but that call waits until the page has finished loading:
  // a page with one slow picture or a stream answered nothing for as long as that took).
  ipcMain.handle('sable:browser-run', async (e, id: unknown, code: unknown, gesture: unknown) => {
    if (!fromApp(e)) throw new Error('Not allowed');
    const guest = webContents.fromId(Number(id));
    if (!guest || guest.isDestroyed() || guest.getType() !== 'webview' || guest.hostWebContents !== e.sender) throw new Error('That page is gone');
    if (typeof code !== 'string' || code.length > 200_000) throw new Error('Not a script');
    if (signInHeld(guest.id)) throw new Error('A sign-in holds this page');
    return guest.mainFrame.executeJavaScript(code, gesture === true);
  });
  // What a page still waits for, for browser_wait (counts and addresses without their query, nothing else).
  ipcMain.handle('sable:browser-pending', (e, id: unknown) => {
    if (!fromApp(e)) throw new Error('Not allowed');
    const guest = webContents.fromId(Number(id));
    if (!guest || guest.isDestroyed() || guest.getType() !== 'webview' || guest.hostWebContents !== e.sender) throw new Error('That page is gone');
    return pendingOf(guest.id);
  });
  ipcMain.handle('sable:browser-clear', async (e) => {
    if (!fromApp(e)) throw new Error('Not allowed');
    await ses.clearStorageData();
    await ses.clearCache();
    await ses.clearAuthCache();
  });
}

function harden() {
  app.on('web-contents-created', (_e, contents) => {
    if (contents.getType() === 'webview') {
      guardGuest(contents);
      return;
    }
    const guard = (e: { url: string; preventDefault(): void }) => {
      if (isAppUrl(e.url)) return;
      e.preventDefault();
      openOutside(e.url);
    };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
    // Only the app's own page may embed the panel browser, and only locked down: no Node, no preload,
    // sandboxed, isolated, in its own partition, starting on a web page.
    contents.on('will-attach-webview', (e, prefs, params) => {
      if (!isAppUrl(contents.getURL()) || (params.src && !isViewable(params.src))) {
        e.preventDefault();
        return;
      }
      delete prefs.preload;
      prefs.nodeIntegration = false;
      prefs.nodeIntegrationInSubFrames = false;
      prefs.nodeIntegrationInWorker = false;
      prefs.contextIsolation = true;
      prefs.sandbox = true;
      prefs.webSecurity = true;
      prefs.allowRunningInsecureContent = false;
      prefs.experimentalFeatures = false;
      prefs.webviewTag = false;
      prefs.partition = BROWSER_PARTITION;
      // allowpopups only lets window.open reach guardGuest's handler, which never opens a window.
      delete params.preload;
      params.partition = BROWSER_PARTITION;
      // The address the page about to attach starts on (an ask of the person's for a new tab is bound to it).
      attachingSrc = typeof params.src === 'string' ? params.src : '';
    });
    let attachingSrc = '';
    contents.on('did-attach-webview', (_e, guest) => {
      if (contents === win?.webContents) batchConsole(guest);
      guestDialogs(guest);
      // The person's own input on the page: what lets a download start (electron/downloads.ts). Agents
      // act through page scripts, which are not input; the gate counts their touch apart.
      const gid = guest.id;
      if (contents === win?.webContents && attachingSrc) downloadGate.attached(gid, attachingSrc, Date.now());
      attachingSrc = '';
      guest.on('input-event', (_ev, input) => {
        const i = input as { type: string; isAutoRepeat?: boolean; modifiers?: string[] };
        downloadGate.personEvent(gid, { type: i.type, repeat: i.isAutoRepeat === true || !!i.modifiers?.some((m) => /^isautorepeat$/i.test(m)) }, Date.now());
      });
      // Another navigation of the page ends the person's ask for it; a document that loads ends the ask and the gesture.
      guest.on('did-start-navigation', (ev, url, isInPlace, isMainFrame) => {
        const d = ev as unknown as { url?: string; isSameDocument?: boolean; isMainFrame?: boolean };
        if ((d.isMainFrame ?? isMainFrame) && !(d.isSameDocument ?? isInPlace)) downloadGate.navigationStarted(gid, d.url ?? url);
      });
      guest.on('did-navigate', () => downloadGate.committed(gid));
      guest.once('destroyed', () => downloadGate.forget(gid));
    });
    contents.setWindowOpenHandler(({ url }) => {
      openOutside(url);
      return { action: 'deny' };
    });
  });

  const allowed = new Set(['notifications', 'clipboard-read', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    callback(allowed.has(permission) && isAppUrl(details.requestingUrl));
  });
  // Electron passes the origin here as a URL with a trailing slash ("http://127.0.0.1:47317/"): compare origins.
  session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) => allowed.has(permission) && isAppUrl(requestingOrigin));
  windowCalls();
  attentionCalls();
}

/** The Content-Security-Policy of every page the app sends (`csp.ts`), for the origin it runs on now. */
const pageHeaders = (pathname: string) => csp(appOrigin, pathname);

/* ── menu and shortcuts ── */

/**
 * A shortcut the page itself answers (Settings, New session, Open a folder), shown in the menu with
 * its keys. The menu item does not register the accelerator, so the page keeps getting the key as
 * before; clicking the item sends the same key to the page.
 */
function pageKey(label: string, accelerator: string, keyCode: string, modifiers: ('shift' | 'alt')[] = []): MenuItemConstructorOptions {
  return {
    label,
    accelerator,
    registerAccelerator: false,
    click: () => {
      const wc = win?.webContents;
      if (!wc || wc.isDestroyed()) return;
      win?.show();
      const mods = ['meta' as const, ...modifiers];
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers: mods });
      wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers: mods });
    },
  };
}

function installMenu() {
  if (!isMac) {
    // No menu bar on Windows and Linux: Chromium handles the edit shortcuts itself, and the
    // view shortcuts are handled per window (see viewShortcuts) so nothing swallows the app's own keys.
    Menu.setApplicationMenu(null);
    return;
  }
  // The usual Mac set. Edit has to be here: on a Mac the copy, paste and undo keys only work through it.
  // Cmd+W closes the window (the app stays in the Dock), Cmd+Q quits and stops the agents.
  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        pageKey('Settings…', 'Cmd+,', ','),
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'File',
      submenu: [pageKey('New session', 'Shift+Cmd+O', 'o', ['shift']), pageKey('Open a folder…', 'Cmd+O', 'o'), { type: 'separator' }, { role: 'close' }],
    },
    {
      label: 'Edit',
      submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'pasteAndMatchStyle' }, { role: 'delete' }, { role: 'selectAll' }],
    },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }],
    },
    { label: 'Window', role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Sable on GitHub', click: () => void shell.openExternal('https://github.com/Leonxlnx/sable') },
        { label: 'Releases', click: () => void shell.openExternal('https://github.com/Leonxlnx/sable/releases') },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function viewShortcuts(w: BrowserWindow) {
  if (isMac) return; // the View menu carries them
  const wc = w.webContents;
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const mod = input.control || input.meta;
    const key = input.key.toLowerCase();
    let handled = true;
    if (input.key === 'F12' || (mod && input.shift && key === 'i')) wc.toggleDevTools();
    else if (input.key === 'F5' || (mod && !input.shift && !input.alt && key === 'r')) wc.reload();
    else if (mod && !input.alt && key === '0') wc.setZoomLevel(0);
    else if (mod && !input.alt && (key === '=' || key === '+')) wc.setZoomLevel(Math.min(wc.getZoomLevel() + 0.5, 4));
    else if (mod && !input.alt && key === '-') wc.setZoomLevel(Math.max(wc.getZoomLevel() - 0.5, -3));
    else handled = false;
    if (handled) e.preventDefault();
  });
}

/** A small native context menu: edit actions in fields, copy for selected text. */
function contextMenu(w: BrowserWindow) {
  w.webContents.on('context-menu', (_e, params) => {
    const f = params.editFlags;
    const items: MenuItemConstructorOptions[] = params.isEditable
      ? [
          { role: 'undo', enabled: f.canUndo },
          { role: 'redo', enabled: f.canRedo },
          { type: 'separator' },
          { role: 'cut', enabled: f.canCut },
          { role: 'copy', enabled: f.canCopy },
          { role: 'paste', enabled: f.canPaste },
          { type: 'separator' },
          { role: 'selectAll', enabled: f.canSelectAll },
        ]
      : params.selectionText.trim()
        ? [{ role: 'copy' }]
        : [];
    if (params.linkURL && !isAppUrl(params.linkURL)) {
      if (items.length) items.push({ type: 'separator' });
      items.push({ label: 'Open link in browser', click: () => openOutside(params.linkURL) });
    }
    if (items.length) Menu.buildFromTemplate(items).popup({ window: w });
  });
}

/* ── window ── */

/** Where a --screenshot window lives: far outside every display, so the run never appears on screen. */
const OFF_SCREEN = -32_000;

function createWindow(url: string) {
  // A screenshot run neither reads nor writes the saved window state: fixed size, off-screen.
  const state: WindowState = screenshotFile ? { x: OFF_SCREEN, y: OFF_SCREEN, width: 1360, height: 860 } : loadWindowState();
  const w = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: 900,
    minHeight: 600,
    show: false,
    skipTaskbar: !!screenshotFile,
    title: 'Sable',
    // The packaged executable carries the icon too; this covers `electron .` and Linux.
    icon: isMac ? undefined : path.join(__dirname, isWin ? 'icon.ico' : 'icon.png'),
    backgroundColor: BG,
    // Windows and Linux: no native caption buttons; the page draws its own (WindowControls in App.tsx).
    ...(isMac ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 23 } } : { titleBarStyle: 'hidden' as const }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // The panel's Browser tab; every guest is locked down in harden() (will-attach-webview).
      webviewTag: true,
      backgroundThrottling: !screenshotFile,
      additionalArguments: [`--sable-version=${app.getVersion()}`, ...(evalSnippet || perfRun ? ['--sable-debug'] : [])],
    },
  });

  bootMark('main:browserwindow');
  w.once('ready-to-show', () => {
    bootMark('main:ready-to-show');
    // The compile cache main.cjs turned on (it holds the compiled bundle): written out once, now.
    setTimeout(() => flushCompileCache(), 3000);
    if (screenshotFile) {
      // Shown (so it paints) but off-screen and out of the taskbar; the bounds are set again in case
      // the system moved the window back onto a display when it was created.
      w.setBounds({ x: OFF_SCREEN, y: OFF_SCREEN, width: state.width, height: state.height });
      w.showInactive();
      return;
    }
    if (state.maximized) w.maximize();
    if (perfRun) w.showInactive();
    else w.show();
  });
  if (!screenshotFile) {
    measureDrift(w, state);
    w.on('close', () => saveWindowState(w));
  }
  w.on('closed', () => (win = undefined));
  // Focused: a flash asked for by a chat that waits has done its work.
  w.on('focus', () => taskbar.stop(attentionWindow(w)));

  reportWindowState(w);
  viewShortcuts(w);
  contextMenu(w);
  if (screenshotFile) {
    w.webContents.on('console-message', (e) => {
      if (e.level === 'error' || e.level === 'warning') console.log(`[page ${e.level}] ${e.message}`);
    });
    w.webContents.on('render-process-gone', (_e, d) => console.log(`[page] renderer gone: ${d.reason}`));
  }

  void w.loadURL(url);
  return w;
}

/* ── verification capture ── */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Writes out what Node's compile cache holds (main.cjs turned it on; a no-op without it). */
function flushCompileCache() {
  try {
    (nodeModule as { flushCompileCache?: () => void }).flushCompileCache?.();
  } catch {
    /* the cache is a hint */
  }
}

async function capture(w: BrowserWindow, file: string) {
  const wc = w.webContents;
  // The home screen, a session, or the first-run welcome (.onb) on a fresh profile.
  const rendered = "!document.querySelector('.logo-intro') && !!document.querySelector('.home, .session, .onb')";
  const deadline = Date.now() + 30_000;
  while (!(await wc.executeJavaScript(rendered).catch(() => false))) {
    if (Date.now() > deadline) {
      const seen = await wc.executeJavaScript("location.href + ' :: ' + (document.body?.innerText ?? '').split(/[\\n\\t ]+/).join(' ').slice(0, 300)").catch(() => '?');
      throw new Error(`The app did not render within 30 s (${seen})`);
    }
    await sleep(200);
  }
  if (evalSnippet) {
    const result = await wc.executeJavaScript(evalSnippet, true);
    if (result !== undefined) console.log('[eval]', typeof result === 'string' ? result : JSON.stringify(result));
  }
  await sleep(captureWait);
  const image = await wc.capturePage();
  const out = path.resolve(file);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, image.toPNG());
  const size = image.getSize();
  console.log(`[screenshot] ${out} (${size.width}x${size.height})`);
  if (process.env.SABLE_WINDOW_SHOT) await captureWindow(w, out.replace(/\.png$/i, '') + '-window.png');
}

/**
 * The real window as the system composes it, native caption buttons included (capturePage only has
 * the page). May come back empty when the display is off or capture is not permitted.
 */
async function captureWindow(w: BrowserWindow, file: string) {
  try {
    const { width, height } = w.getContentBounds();
    const scale = screen.getDisplayMatching(w.getBounds()).scaleFactor;
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: Math.round(width * scale), height: Math.round(height * scale) } });
    const own = sources.find((s) => s.id === w.getMediaSourceId());
    if (!own || own.thumbnail.isEmpty()) {
      console.log('[window-shot] the system returned no image for this window');
      return;
    }
    writeFileSync(file, own.thumbnail.toPNG());
    const s = own.thumbnail.getSize();
    console.log(`[window-shot] ${file} (${s.width}x${s.height})`);
  } catch (err) {
    console.log('[window-shot] failed:', (err as Error)?.message ?? err);
  }
}

/* ── lifecycle ── */

let quitting = false;
/**
 * Keep awake (server/core/awake.ts). While an agent works anywhere, Windows does not suspend (an
 * overnight run would stop halfway); released a minute after the last work ends. With a phone
 * paired, the computer also stays up while on mains power, so the phone can reach it; never on
 * battery for that. The screen may still turn off either way.
 */
function keepAwake(s: RunningServer) {
  let block: number | undefined;
  let work = false;
  let phone = false;
  const apply = () => {
    const want = work || (phone && !powerMonitor.isOnBatteryPower());
    if (want && block === undefined) block = powerSaveBlocker.start('prevent-app-suspension');
    else if (!want && block !== undefined) {
      if (powerSaveBlocker.isStarted(block)) powerSaveBlocker.stop(block);
      block = undefined;
    }
  };
  s.watchBusy((busy) => ((work = busy), apply()));
  // The phone's part a few seconds in: reading its state lists the network adapters, which is not
  // worth doing while the window loads (a phone waits for the computer to stay up, not for this).
  setTimeout(() => {
    if (!quitting) s.watchPhone((on) => ((phone = on), apply()));
  }, PHONE_AWAKE_DELAY_MS);
  powerMonitor.on('on-ac', apply);
  powerMonitor.on('on-battery', apply);
}
const PHONE_AWAKE_DELAY_MS = 4000;

/**
 * Customize Sable (server/services/custom.ts): the window reloads when what it is served changes (the
 * person's build set aside because it did not start, or switched on or off). Shift held while the
 * window opens leaves the person's styles and build out for this run, as `--original` does.
 */
function customize(s: RunningServer) {
  s.watchCustom(() => {
    if (win && !win.isDestroyed()) win.webContents.reload();
  });
  const w = win;
  if (!w || original || screenshotFile) return;
  const until = Date.now() + SHIFT_WINDOW_MS;
  const onKey = (_e: Electron.Event, input: Electron.Input) => {
    if (Date.now() > until) return void w.webContents.off('before-input-event', onKey);
    if (input.type !== 'keyDown' || input.key !== 'Shift') return;
    w.webContents.off('before-input-event', onKey);
    if (s.ignoreCustom()) w.webContents.reload();
  };
  w.webContents.on('before-input-event', onKey);
  setTimeout(() => w.isDestroyed() || w.webContents.off('before-input-event', onKey), SHIFT_WINDOW_MS + 100);
}

app.on('before-quit', (e) => {
  if (!server) return;
  e.preventDefault();
  if (quitting) return;
  quitting = true;
  if (win && !win.isDestroyed() && !screenshotFile) saveWindowState(win);
  if (win && !win.isDestroyed()) win.hide();
  void closeForQuit(server.close).catch(err => {
    console.error('[quit]', err);
    process.exitCode = 1;
  }).finally(() => app.exit(typeof process.exitCode === 'number' ? process.exitCode : 0));
});
// On a Mac closing the window leaves the app running in the Dock (agents keep working, the phone stays
// connected); clicking the Dock icon opens a window again, Cmd+Q quits.
app.on('window-all-closed', () => {
  if (!isMac || screenshotFile || perfRun) app.quit();
});
app.on('activate', () => {
  if (!server || quitting) return;
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
  } else win = createWindow(server.url);
});
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => app.quit());

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (quitting) return;
    // Started again with `--original`: the running app leaves the person's changes out from now on.
    if (argv.includes('--original') && server && server.ignoreCustom() && win && !win.isDestroyed()) win.webContents.reload();
    if (!win || win.isDestroyed()) {
      // A Mac keeps the app running without a window: opening it again brings one back.
      if (server && !quitting) win = createWindow(server.url);
      return;
    }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  /*
   * Start-up. The server (its port, then the bridge: the store, the sessions, the services) starts
   * at once, while Electron itself is still getting ready; the window opens as soon as Electron is
   * ready and the port is known. When the port comes after Electron, the window opens before the
   * bridge is built (in the same task, so no request reaches the server before the bridge is
   * there), and the window's renderer starts while the bridge is built.
   */
  let electronReady = false;
  const openWindow = (url: string) => {
    if (win) return;
    appOrigin = new URL(url).origin;
    harden();
    bootMark('main:harden');
    win = createWindow(url);
    bootMark('main:window');
    // The panel browser's own session: needed once a page opens in the Browser tab, not for the first frame.
    hardenBrowser();
    if (screenshotFile) {
      capture(win, screenshotFile)
        .catch((err) => {
          console.error('[screenshot] failed:', err);
          process.exitCode = 1;
        })
        .finally(() => app.quit());
    }
  };
  const serve = () =>
    startServer({
      root: path.join(app.getAppPath(), 'dist'),
      original,
      // The Customize chat's reference (CLAUDE.md and the app's CSS), staged by scripts/build-electron.mjs.
      reference: app.isPackaged ? path.join(process.resourcesPath, 'reference') : path.join(app.getAppPath(), 'dist-resources', 'reference'),
      port: PREFERRED_PORT,
      fallbackToFreePort: true,
      // An installed build updates itself; a build run from a folder (or a test run) does not.
      updates: app.isPackaged && !screenshotFile ? { quit: () => app.quit() } : undefined,
      // Windows' own thumbnails for the files an agent hands over.
      thumbs: windowsThumbs,
      // The Disk cleaner's Recycle Bin: one item per call, never a permanent delete (`server/services/disk.ts`).
      disk: { trash: (file) => shell.trashItem(file) },
      headers: pageHeaders,
      onListening: (url) => {
        if (electronReady) openWindow(url);
      },
    });
  // Started from Finder or the Dock, a Mac app has launchd's bare PATH: the person's login shell is
  // asked for theirs (so `codex`, `git` and `node` are found as in a terminal) before the bridge
  // starts any of them. Windows starts at once, as before.
  const starting = isWin ? serve() : fixPathFromLoginShell().catch(() => undefined).then(serve);
  // Handled below, once Electron is ready (a failure before that must not count as unhandled).
  starting.catch(() => {});

  app.whenReady().then(async () => {
    electronReady = true;
    bootMark('main:ready');
    installMenu();
    try {
      server = await starting;
    } catch (err) {
      dialog.showErrorBox('Sable could not start', String((err as Error)?.message ?? err));
      app.quit();
      return;
    }
    bootMark('main:server');
    openWindow(server.url);
    keepAwake(server);
    customize(server);
    bootMark('main:awake');
  });
}
