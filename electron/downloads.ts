import path from 'node:path';
import { freeName, runsAsProgram } from '../shared/local-files';

/**
 * Downloads from the Browser tab (main.ts wires `will-download` to `handleDownload`).
 *
 * A download is saved only when the person asked for it with their own hand, on that page, a moment ago:
 * - Chromium says the request came with a user activation (`hasUserGesture`);
 * - the person's own input reached that page within `INPUT_MS` (the shell hears every real key, press
 *   and touch of a guest: `personEvent`), and that gesture has not started another download already.
 *   One gesture is one press, one touch or one key going down, whatever events it is made of (a
 *   press and its release, a touch and its tap, a held key's repeats): a page cannot turn one of
 *   them into many files. A new document in the page ends the gesture;
 * - no agent tool has touched the page within `AGENT_TAIL_MS` (longer than the activation Chromium
 *   gives a script the agent ran: about 5 s), so neither the agent nor a timer it set can download.
 * One more way is the person's: an address they themselves asked a tab for (typed into its address
 * field, a link they clicked in the conversation; the window says so: `personAsked`). When that very
 * navigation turns out to be a file (the address itself, or where it redirects), it is saved: a
 * navigation carries no activation and no input on the page. The ask belongs to that tab's page
 * alone and to that navigation: another navigation of the page, or a document that loads, ends it;
 * the agent's veto comes before it; once, within `ASK_MS`. An agent's `browser_open` is never an ask.
 * Anything else is refused and the page's tab says so. A program (an .exe, a script, a DLL: anything
 * `runsAsProgram` names) is saved only after the person confirmed it in a dialog. A download that
 * grows past `DOWNLOAD_CAP` is stopped, and so is one that brings nothing for `IDLE_MS`. Every saved
 * download is said from its start ("Downloading", with Cancel) to its end ("Saved", with Show in
 * folder, only for a file that is whole and within the cap), whatever chat is on screen, and nothing
 * is ever opened once it is saved.
 */

/** How long after the person's own input on a page a download may start. */
export const INPUT_MS = 5_000;
/** How long after an agent's tool last touched a page no download from it is saved. */
export const AGENT_TAIL_MS = 10_000;
/** How long after the person asked a tab for an address a download by that navigation may start (a slow server's headers). */
export const ASK_MS = 30_000;
/** How long an ask for a tab that has no page yet waits for that page. */
const LOOSE_MS = 10_000;
/** How many asks without a page are remembered at once. */
const ASKS = 20;
/** A tap follows its touch within this; a press held longer than `HELD_MS` with no release heard is over. */
const TAP_MS = 1_500;
const HELD_MS = 10_000;
/** A key's two "down" events (raw, then the key) come this close together. */
const SAME_KEY_MS = 50;
/** A download stops at this size. */
export const DOWNLOAD_CAP = 4 * 1024 ** 3;
/** A download that brings no byte for this long is stopped. */
export const IDLE_MS = 60_000;
/** Progress is said at most this often. */
export const PROGRESS_MS = 400;
/** How many numbered names are tried before the name gets the time instead. */
const NAME_TRIES = 50;

export type Refusal = 'no-click' | 'agent' | 'once' | 'no-page';

/** One input event of a guest, as far as the gate reads it. */
export interface PersonEvent {
  type: string;
  /** A held key repeating. */
  repeat?: boolean;
}

interface PageState {
  /** The gesture now: its number and when it began; the one a download used. */
  token: number;
  at: number;
  spent: number;
  /** A press or a touch under way since then (0: none), the last touch's start, the last raw key down. */
  mouse: number;
  touch: number;
  touchAt: number;
  rawAt: number;
}

/** What the shell knows of each page: the person's gesture, the one a download used, their ask, the agent's last touch. */
export class DownloadGate {
  private pages = new Map<number, PageState>();
  private agent = new Map<number, number>();
  private asks = new Map<number, { key: string; at: number }>();
  private loose = new Map<string, number>();
  private seq = 0;

  private page(id: number): PageState {
    let p = this.pages.get(id);
    if (!p) this.pages.set(id, (p = { token: 0, at: -Infinity, spent: 0, mouse: 0, touch: 0, touchAt: -Infinity, rawAt: -Infinity }));
    return p;
  }

  /** A new gesture of the person's on this page begins. */
  personInput(id: number, at: number) {
    const p = this.page(id);
    p.token = ++this.seq;
    p.at = at;
  }

  /**
   * One input event of the person on this page (the guest's `input-event`). A gesture begins with a
   * press, a touch or a key going down; its other events (the release, the touch's tap, a second
   * finger or button, a held key's repeats, the key's second "down") begin nothing.
   */
  personEvent(id: number, e: PersonEvent, at: number) {
    const p = this.page(id);
    switch (e.type) {
      case 'mouseDown':
        if (p.mouse && at - p.mouse < HELD_MS) return;
        p.mouse = at;
        return this.personInput(id, at);
      case 'mouseUp':
        p.mouse = 0;
        return;
      case 'touchStart':
        if (p.touch && at - p.touch < HELD_MS) return;
        p.touch = p.touchAt = at;
        return this.personInput(id, at);
      case 'touchEnd':
      case 'touchCancel':
        p.touch = 0;
        return;
      case 'gestureTap':
        if (at - p.touchAt <= TAP_MS) return;
        return this.personInput(id, at);
      case 'rawKeyDown':
      case 'keyDown':
        if (e.repeat) return;
        if (e.type === 'keyDown' && at - p.rawAt <= SAME_KEY_MS) return;
        if (e.type === 'rawKeyDown') p.rawAt = at;
        return this.personInput(id, at);
      default:
        return;
    }
  }

  /** An agent's tool starts (`on`) or ends its work on this page. While on, the page counts as touched (60 s at most, as main's `agentHands`). */
  agentTouch(id: number, on: boolean, at: number) {
    this.agent.set(id, on ? at + 60_000 : at);
  }

  /**
   * The person asked a tab for this address themselves (the address field, a link in the conversation).
   * `id` is that tab's page; a tab that has none yet (`undefined`) gets the ask when its page attaches (`attached`).
   */
  personAsked(id: number | undefined, url: string, at: number) {
    const key = sameAddress(url);
    if (!key) return;
    if (id !== undefined) return void this.asks.set(id, { key, at });
    this.loose.delete(key);
    this.loose.set(key, at);
    if (this.loose.size > ASKS) this.loose.delete(this.loose.keys().next().value!);
  }

  /** A tab's page came to be, starting on `src`: an ask waiting for a page at that address is its own now. */
  attached(id: number, src: string, at: number) {
    const key = sameAddress(src);
    const asked = key ? this.loose.get(key) : undefined;
    if (!key || asked === undefined) return;
    this.loose.delete(key);
    if (at - asked <= LOOSE_MS) this.asks.set(id, { key, at: asked });
  }

  /** The page begins a navigation (not a redirect of one): to another address than the one asked for, it ends the ask. */
  navigationStarted(id: number, url: string) {
    const ask = this.asks.get(id);
    if (ask && sameAddress(url) !== ask.key) this.asks.delete(id);
  }

  /** A document loaded in the page: what was asked for was no file, and the gesture that led here is over. */
  committed(id: number) {
    this.asks.delete(id);
    const p = this.pages.get(id);
    if (p) p.at = -Infinity;
  }

  forget(id: number) {
    this.pages.delete(id);
    this.agent.delete(id);
    this.asks.delete(id);
  }

  /**
   * Whether a download that starts now on page `id` is the person's; a yes spends their gesture or
   * their ask. `first` is the address the download's request began at (before any redirect).
   */
  decide(id: number | undefined, gesture: boolean, now: number, first?: string): true | Refusal {
    if (id === undefined) return 'no-page';
    if ((this.agent.get(id) ?? -Infinity) > now - AGENT_TAIL_MS) return 'agent';
    // The navigation the person asked this page for is itself the file (or redirects to it).
    const ask = this.asks.get(id);
    if (ask && first && sameAddress(first) === ask.key) {
      this.asks.delete(id);
      if (now - ask.at <= ASK_MS) return true;
    }
    const p = this.pages.get(id);
    if (!gesture || !p || now - p.at > INPUT_MS) return 'no-click';
    if (p.spent === p.token) return 'once';
    p.spent = p.token;
    return true;
  }
}

/** An address as Chromium writes it, so the one asked for and the one downloaded compare; '' when it is no web address. */
function sameAddress(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}

/** The parts of Electron's DownloadItem used here (a fake one in tests). */
export interface DownloadItemLike {
  getFilename(): string;
  getURL(): string;
  /** Every address of the request, the first the one it began at. */
  getURLChain?(): string[];
  getTotalBytes(): number;
  getReceivedBytes(): number;
  hasUserGesture(): boolean;
  setSavePath(file: string): void;
  pause(): void;
  resume(): void;
  cancel(): void;
  on(event: 'updated', cb: () => void): unknown;
  once(event: 'done', cb: (e: unknown, state: 'completed' | 'cancelled' | 'interrupted') => void): unknown;
}

export interface DownloadDeps {
  gate: DownloadGate;
  /** The person's Downloads folder. */
  dir: string;
  exists: (file: string) => boolean;
  now: () => number;
  /** Tells the window (a 'download' browser event). */
  say: (m: Record<string, unknown>) => void;
  /** Asks the person whether to save a program; true to save it. */
  confirmProgram: (name: string) => Promise<boolean>;
  /** Downloads on their way, by token (Cancel), and their files (lowercased: a second of the same name takes the next number). */
  live: Map<string, { item: DownloadItemLike; file: string }>;
  /** Files saved this run, by token (Show in folder). */
  saved: Map<string, string>;
  token: () => string;
  /** Runs `fn` after `ms`; the answer takes it back (a timer; a hand-driven one in tests). */
  after?: (ms: number, fn: () => void) => () => void;
  /** Removes a file that was written but is not what was asked for (over the cap, cut short). */
  remove?: (file: string) => void;
}

const timer = (ms: number, fn: () => void) => {
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
};

/** One download, from `will-download` to its end. */
export function handleDownload(event: { preventDefault(): void }, item: DownloadItemLike, id: number | undefined, d: DownloadDeps) {
  const name = item.getFilename();
  const first = item.getURLChain?.()[0] ?? item.getURL();
  const verdict = d.gate.decide(id, item.hasUserGesture(), d.now(), first);
  if (verdict !== true) {
    event.preventDefault();
    d.say({ kind: 'refused', name, error: verdict, url: item.getURL(), from: first });
    return;
  }
  const pending = new Set([...d.live.values()].map((x) => x.file.toLowerCase()));
  const file = path.join(d.dir, freeName(name, (n) => {
    const f = path.join(d.dir, n);
    return d.exists(f) || pending.has(f.toLowerCase());
  }, NAME_TRIES));
  item.setSavePath(file);
  const token = d.token();
  d.live.set(token, { item, file });
  const shown = path.basename(file);
  const total = item.getTotalBytes();
  const program = runsAsProgram(shown);
  const after = d.after ?? timer;
  let said = 0;
  let capped = total > DOWNLOAD_CAP;
  let stalled = false;
  let got = 0;
  let idle: (() => void) | undefined;
  /** No byte for `IDLE_MS` from now: a server that holds a transfer open keeps nothing of ours for ever. */
  const watch = () => {
    idle?.();
    idle = after(IDLE_MS, () => {
      stalled = true;
      item.cancel();
    });
  };
  // Every handler stands before anything that can end the item (a cancel may say so at once).
  item.on('updated', () => {
    if (capped || stalled) return;
    const now = item.getReceivedBytes();
    if (now > DOWNLOAD_CAP) {
      capped = true;
      item.cancel();
      return;
    }
    if (now > got) {
      got = now;
      if (idle) watch();
    }
    const at = d.now();
    if (at - said < PROGRESS_MS) return;
    said = at;
    d.say({ kind: 'progress', text: token, name: shown, count: now, status: item.getTotalBytes() });
  });
  item.once('done', (_e, state) => {
    idle?.();
    idle = undefined;
    d.live.delete(token);
    let error = capped ? 'too-big' : stalled ? 'stalled' : undefined;
    if (state === 'completed' && !error) {
      // "Saved" only for a file that is whole and within the cap, by the item's last reading.
      const size = item.getReceivedBytes();
      const whole = item.getTotalBytes();
      if (size > DOWNLOAD_CAP) error = 'too-big';
      else if (whole > 0 && size < whole) error = 'short';
    }
    if (state === 'completed' && error) d.remove?.(file);
    if (state === 'completed' && !error) {
      d.saved.set(token, file);
      // Bounded: the oldest saved files can no longer be shown from their toast.
      if (d.saved.size > 200) d.saved.delete(d.saved.keys().next().value!);
    }
    const kind = error ? 'failed' : state === 'completed' ? 'done' : state === 'cancelled' ? 'cancelled' : 'failed';
    d.say({ kind, text: token, name: shown, ...(error ? { error } : {}) });
  });
  d.say({ kind: 'started', text: token, name: shown, count: 0, status: total, url: item.getURL(), from: first });
  if (capped) {
    item.cancel();
  } else if (program) {
    // A program waits for the person's yes before a byte of it is kept; the wait for them is no stall.
    item.pause();
    void d.confirmProgram(shown).then(
      (yes) => {
        if (!yes) return item.cancel();
        if (d.live.has(token)) watch();
        item.resume();
      },
      () => item.cancel(),
    );
  } else watch();
}
