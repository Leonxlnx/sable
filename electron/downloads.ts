import path from 'node:path';
import { freeName, runsAsProgram } from '../shared/local-files';

/**
 * Downloads from the Browser tab (main.ts wires `will-download` to `handleDownload`).
 *
 * A download is saved only when the person asked for it with their own hand, on that page, a moment ago:
 * - Chromium says the request came with a user activation (`hasUserGesture`);
 * - the person's own input reached that page within `INPUT_MS` (the shell hears every real key, press
 *   and touch of a guest: `personInput`), and that input has not started another download already
 *   (one download per gesture: a page cannot turn one click into many files);
 * - no agent tool has touched the page within `AGENT_TAIL_MS` (longer than the activation Chromium
 *   gives a script the agent ran: about 5 s), so neither the agent nor a timer it set can download.
 * Anything else is refused and the page's tab says so. A program (an .exe, a script, a DLL: anything
 * `runsAsProgram` names) is saved only after the person confirmed it in a dialog. A download that
 * grows past `DOWNLOAD_CAP` is stopped. Every saved download is said from its start ("Downloading",
 * with Cancel) to its end ("Saved", with Show in folder), whatever chat is on screen, and nothing is
 * ever opened once it is saved.
 */

/** How long after the person's own input on a page a download may start. */
export const INPUT_MS = 5_000;
/** How long after an agent's tool last touched a page no download from it is saved. */
export const AGENT_TAIL_MS = 10_000;
/** A download stops at this size. */
export const DOWNLOAD_CAP = 4 * 1024 ** 3;
/** Progress is said at most this often. */
export const PROGRESS_MS = 400;
/** How many numbered names are tried before the name gets the time instead. */
const NAME_TRIES = 50;

export type Refusal = 'no-click' | 'agent' | 'once' | 'no-page';

/** What the shell knows of each page: the person's last input, the one a download used, the agent's last touch. */
export class DownloadGate {
  private input = new Map<number, number>();
  private spent = new Map<number, number>();
  private agent = new Map<number, number>();

  /** A real key, press or touch of the person on this page (the guest's `input-event`). */
  personInput(id: number, at: number) {
    this.input.set(id, at);
  }

  /** An agent's tool starts (`on`) or ends its work on this page. While on, the page counts as touched (60 s at most, as main's `agentHands`). */
  agentTouch(id: number, on: boolean, at: number) {
    this.agent.set(id, on ? at + 60_000 : at);
  }

  forget(id: number) {
    this.input.delete(id);
    this.spent.delete(id);
    this.agent.delete(id);
  }

  /** Whether a download that starts now on page `id` is the person's; a yes spends their input. */
  decide(id: number | undefined, gesture: boolean, now: number): true | Refusal {
    if (id === undefined) return 'no-page';
    if ((this.agent.get(id) ?? -Infinity) > now - AGENT_TAIL_MS) return 'agent';
    const input = this.input.get(id);
    if (!gesture || input === undefined || now - input > INPUT_MS) return 'no-click';
    if (this.spent.get(id) === input) return 'once';
    this.spent.set(id, input);
    return true;
  }
}

/** The parts of Electron's DownloadItem used here (a fake one in tests). */
export interface DownloadItemLike {
  getFilename(): string;
  getURL(): string;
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
}

/** One download, from `will-download` to its end. */
export function handleDownload(event: { preventDefault(): void }, item: DownloadItemLike, id: number | undefined, d: DownloadDeps) {
  const name = item.getFilename();
  const verdict = d.gate.decide(id, item.hasUserGesture(), d.now());
  if (verdict !== true) {
    event.preventDefault();
    d.say({ kind: 'refused', name, error: verdict, url: item.getURL() });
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
  if (total > DOWNLOAD_CAP) {
    item.cancel();
  } else if (program) {
    // A program waits for the person's yes before a byte of it is kept.
    item.pause();
    void d.confirmProgram(shown).then((yes) => (yes ? item.resume() : item.cancel()), () => item.cancel());
  }
  d.say({ kind: 'started', text: token, name: shown, count: 0, status: total, url: item.getURL() });
  let said = 0;
  let capped = total > DOWNLOAD_CAP;
  item.on('updated', () => {
    if (capped) return;
    const got = item.getReceivedBytes();
    if (got > DOWNLOAD_CAP) {
      capped = true;
      item.cancel();
      return;
    }
    const now = d.now();
    if (now - said < PROGRESS_MS) return;
    said = now;
    d.say({ kind: 'progress', text: token, name: shown, count: got, status: item.getTotalBytes() });
  });
  item.once('done', (_e, state) => {
    d.live.delete(token);
    if (state === 'completed') {
      d.saved.set(token, file);
      // Bounded: the oldest saved files can no longer be shown from their toast.
      if (d.saved.size > 200) d.saved.delete(d.saved.keys().next().value!);
    }
    const kind = capped ? 'failed' : state === 'completed' ? 'done' : state === 'cancelled' ? 'cancelled' : 'failed';
    d.say({ kind, text: token, name: shown, ...(capped ? { error: 'too-big' } : {}) });
  });
}
