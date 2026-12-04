import type { BridgeEvent, RpcMethods, RpcName } from '@shared/protocol';
import { DESK_HELLO, DESK_REFUSED, type RemoteCaps } from '@shared/remote';
import { conn } from '../../mobile/src/lib/conn';
import { isTransport } from '../../mobile/src/lib/errors';
import { setRemote } from '@/lib/remote';
import { WEB_REMOVED } from '@shared/protocol';

/**
 * The desktop window's bridge client, in a paired browser (web access). The web build of the desktop's
 * interface (vite.web-desk.config.ts) puts this module in place of `src/lib/bridge.ts`: the same API
 * (`call`, `on`, `onStatus`, `beforeAnswer`, `start`, `status`), carried by the phone's reviewed sealed
 * channel (`mobile/src/lib/conn.ts`: the stored web pairing, the pinned desktop key, the signed ECDH
 * handshake, AES-GCM frames with sequence numbers, reconnecting on its own). No new listener, origin,
 * cookie or storage: only the pairing is kept, by the phone's own code.
 *
 * Each connection is a desk link from its first call: `app.hello` with `ui: 'desk'`, sent here before
 * anything else on every new wire, so the bridge serves it with the desk table (server/services/web-desk.ts).
 * Its `remote` capabilities go to `src/lib/remote.ts`. Until that hello has answered, calls wait as the
 * desktop's own client lets them wait (dropped when their caller gives up).
 */

export type ConnStatus = 'connecting' | 'open' | 'closed';

type Waiting = { run: () => void; drop: () => void };

/** Where the page goes when nothing is kept (Forget, no pairing): the phone's pairing screen. */
export const REMOVED_PATH = '/?phone';
/**
 * Where it goes after a verified refusal: the pairing screen, told why (`/?phone=unknown`: the computer does
 * not know this pairing; `removed`: removed there; `other`: forgotten here because something else answered).
 * The pairing is forgotten first, so the screen asks nothing of the computer again.
 */
export const pairPath = (why: 'unknown' | 'removed' | 'other') => `/?phone=${why}`;

/** The methods the bridge refused this page, newest last (bounded; read by the checks as `__sableRefused`). */
const refused: string[] = [];
(globalThis as { __sableRefused?: string[] }).__sableRefused = refused;
/** The methods this page asked, by name only, newest last (bounded; `__sableCalls` for the checks). */
const asked: string[] = [];
(globalThis as { __sableCalls?: string[] }).__sableCalls = asked;
const noteRefused = (method: string) => {
  if (refused.length >= 50) refused.shift();
  refused.push(method);
};

/** What a paired browser may do before its first hello answered: nothing. */
const NOTHING_YET: RemoteCaps = {
  newChat: false, send: false, steer: false, stop: false, queue: false, takeBack: false, answer: false, model: false, mode: false, mute: false, arrange: false,
  search: false, changes: false, review: false, commit: false, pulls: false, agents: false, context: false, limits: false, files: false, dangerModes: false, methods: [],
};

export class Bridge {
  status: ConnStatus = 'connecting';
  beforeAnswer?: () => void;
  private listeners = new Set<(e: BridgeEvent) => void>();
  private statusListeners = new Set<(s: ConnStatus) => void>();
  private waiting: Waiting[] = [];
  private started = false;
  /** The hello asked on the wire in use, kept for the window's own first `app.hello` on it. */
  private hello?: Promise<unknown>;
  private helloTaken = false;
  private wire = 0;
  private ready = false;
  /** The methods the last hello's table allows (undefined: not said, every call goes to the bridge). */
  private allowed?: Set<string>;

  /** The link has answered once since the page started (src/web/Reach.tsx: a start, or a link lost). */
  everLinked = false;
  /** Since when the link is down (the page's start before its first link), `Date.now()`. */
  downSince = Date.now();
  /** When an attempt last failed since then (a socket refused or silent, a hello that failed). */
  failedAt?: number;
  private reachListeners = new Set<() => void>();
  /** The page is on its way to the pairing screen: nothing else is said or asked. */
  private leaving = false;

  /** Something the reach card reads changed. */
  onReach(listener: () => void) {
    this.reachListeners.add(listener);
    return () => void this.reachListeners.delete(listener);
  }
  private reached() {
    for (const l of this.reachListeners) l();
  }

  /** Try again (the reach card): a hello again on a wire that is open, else a fresh connection at once. */
  retry() {
    if (conn.state === 'open' && !this.ready) {
      clearTimeout(this.helloTimer);
      this.askHello(this.wire, 0);
    } else (conn as { wake?: () => void }).wake?.();
    this.reached();
  }

  /** Something answered that is not the computer this browser was paired with, and the person chose to pair again. */
  pairAgain() {
    this.leave('other');
  }

  private leave(why: 'unknown' | 'removed' | 'other' | null) {
    if (this.leaving) return;
    this.leaving = true;
    for (const w of this.waiting.splice(0)) w.drop();
    const go = () => {
      if (typeof location !== 'undefined') location.replace(why ? pairPath(why) : REMOVED_PATH);
    };
    // Forgotten first (only on this page; the desktop's list is the desktop's), so the pairing screen does not
    // knock again with a pairing the computer refused: each refusal counts toward its limits.
    if (why) void conn.forget().then(go, go);
    else go();
  }

  start() {
    if (this.started) return;
    this.started = true;
    // Until the first hello says what this browser may do, it may do nothing: no control of the desktop's
    // (History, a folder's menu) shows for the moment the page waits for its connection.
    setRemote(NOTHING_YET);
    conn.on((e) => {
      this.heard = Date.now();
      for (const l of this.listeners) l(e);
    });
    // A wire that has said nothing for a while with the page in front is asked a small question: a socket
    // that died without a word (the tablet changed networks, the computer slept) says nothing either, and
    // nothing else would find it while the person only reads. Silent while events come.
    setInterval(() => this.listen(), Bridge.BUSY_QUIET_MS / 2);
    conn.onOpen(() => this.opened());
    conn.onState(() => this.stateChanged());
    void conn.init().then(() => this.stateChanged());
    // Back in front (a tablet woken, a tab chosen again): the socket may look open and be dead. The phone's
    // own screen does this in its App; this page has only this place.
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        const c = conn as { wake?: () => void; sleep?: () => void };
        if (document.hidden) c.sleep?.();
        else c.wake?.();
      });
    }
  }

  /** How long a wire in use may say nothing, with the page in front, before it is asked whether it lives. */
  static QUIET_MS = 8_000;
  /** The same while a call waits for its answer (a message just sent stands as a card until the bridge has it). */
  static BUSY_QUIET_MS = 4_000;
  /** How long that question (or the one after a call nobody answered) may take. */
  static CHECK_MS = 3_000;
  private heard = 0;
  /** Calls sent on the wire and not answered yet. */
  private inFlight = 0;

  private listen() {
    if (this.status !== 'open' || (typeof document !== 'undefined' && document.hidden)) return;
    if (Date.now() - this.heard < (this.inFlight > 0 ? Bridge.BUSY_QUIET_MS : Bridge.QUIET_MS)) return;
    this.heard = Date.now();
    (conn as { check?: (ms?: number) => void }).check?.(Bridge.CHECK_MS);
  }

  private opened() {
    const wire = ++this.wire;
    this.ready = false;
    // A wire replaced with no "offline" between (the connection's wake keeps the old socket until the new
    // one is in): the new link follows no chat yet and events may have been missed, so the window is told
    // as for any reconnect, and reads its hello and the chat on screen again once this wire's hello is in.
    if (this.status === 'open') this.setStatus('closed');
    this.askHello(wire, 0);
  }

  /** How long after a hello that failed on a wire still in use the next one is asked (doubling, at most `HELLO_RETRY_MAX_MS`). */
  static HELLO_RETRY_MS = 2_000;
  static HELLO_RETRY_MAX_MS = 30_000;
  private helloTimer?: ReturnType<typeof setTimeout>;

  private askHello(wire: number, attempt: number) {
    this.helloTaken = false;
    // The first call on this wire: it makes the link a desk link.
    const hello = conn.call('app.hello', DESK_HELLO as unknown as RpcMethods['app.hello']['params'], 30_000) as Promise<unknown>;
    this.hello = hello;
    hello.then(
      (h) => {
        if (wire !== this.wire) return;
        const caps = ((h as { remote?: RemoteCaps }).remote ?? null) as RemoteCaps | null;
        this.allowed = Array.isArray(caps?.methods) ? new Set(caps.methods) : undefined;
        setRemote(caps);
        this.heard = Date.now();
        this.ready = true;
        this.everLinked = true;
        this.failedAt = undefined;
        this.setStatus('open');
        this.reached();
        for (const w of this.waiting.splice(0)) w.run();
      },
      () => {
        if (wire !== this.wire) return;
        // A hello that failed on a wire still in use (a slow desktop, a socket that died without a word).
        // Nothing else would ask again: the connection says open, so the page stayed on "connecting" with
        // every call waiting until a reload. The wire is checked (a dead one is replaced, and the new one
        // asks its own hello), and a live one is asked again, at a slowing pace.
        this.hello = undefined;
        this.failedAt = Date.now();
        this.reached();
        (conn as { check?: (ms?: number) => void }).check?.(3000);
        clearTimeout(this.helloTimer);
        this.helloTimer = setTimeout(() => {
          if (wire === this.wire && conn.state === 'open') this.askHello(wire, attempt + 1);
        }, Math.min(Bridge.HELLO_RETRY_MAX_MS, Bridge.HELLO_RETRY_MS * 2 ** attempt));
      },
    );
  }

  private stateChanged() {
    const s = conn.state;
    if (s === 'denied' || s === 'unpaired') {
      // Refused by the computer (it does not know this pairing, or removed it), or nothing kept: the phone's
      // pairing screen says which and pairs again.
      this.leave(s === 'denied' ? (conn.error === WEB_REMOVED ? 'removed' : 'unknown') : null);
      return;
    }
    if (s === 'open') return; // `opened` reports once the desk hello answered
    if (s === 'offline') this.failedAt = Date.now();
    this.ready = false;
    this.wire++;
    this.hello = undefined;
    this.setStatus(this.status === 'connecting' && s === 'connecting' ? 'connecting' : 'closed');
    this.reached();
  }

  private setStatus(s: ConnStatus) {
    if (this.status === s) return;
    // The link goes down: from now on, until it is up again.
    if (this.status === 'open') {
      this.downSince = Date.now();
      this.failedAt = undefined;
    }
    this.status = s;
    for (const l of this.statusListeners) l(s);
  }

  call<M extends RpcName>(method: M, params: RpcMethods[M]['params'], timeoutMs = 60_000): Promise<RpcMethods[M]['result']> {
    if (asked.length >= 200) asked.shift();
    asked.push(method);
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        done = true;
        const at = this.waiting.indexOf(entry);
        if (at >= 0) this.waiting.splice(at, 1);
        // Nobody answered: the wire may be dead (a live one is left alone by the check).
        if (at < 0) (conn as { check?: (ms?: number) => void }).check?.(Bridge.CHECK_MS);
        reject(new Error(`${method} timed out`));
      }, timeoutMs);
      const settle = (ok: boolean, v: unknown) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (ok) this.heard = Date.now();
        // Events that came before this answer are applied before it is handed back.
        try {
          this.beforeAnswer?.();
        } catch (err) {
          console.error('Events before an answer could not be applied', err);
        }
        if (ok) resolve(v as RpcMethods[M]['result']);
        else reject(v instanceof Error ? v : new Error(String(v)));
      };
      const run = () => {
        if (done) return;
        // What the bridge's table refuses this browser is refused here, with the bridge's own words and no round trip.
        if (this.allowed && !this.allowed.has(method)) {
          noteRefused(method);
          return settle(false, new Error(DESK_REFUSED));
        }
        // The window's first hello on this wire is the one already asked (it made the link a desk link).
        const p = method === 'app.hello' && this.hello && !this.helloTaken ? ((this.helloTaken = true), this.hello) : (conn.call(method as never, params as never, timeoutMs) as Promise<unknown>);
        if (p !== this.hello) {
          this.inFlight++;
          const landed = () => void (this.inFlight = Math.max(0, this.inFlight - 1));
          p.then(landed, landed);
        }
        p.then(
          (v) => settle(true, v),
          (err) => {
            // What the table refused, by name (for checks: a control offered for it is a fault of its feature's gate).
            if ((err as Error)?.message === DESK_REFUSED) noteRefused(method);
            // The wire went away under the call: as the desktop's client, a lost connection fails it.
            settle(false, isTransport(err) ? new Error('Connection to the bridge was lost') : err);
          },
        );
      };
      const entry: Waiting = { run, drop: () => settle(false, new Error('Connection to the bridge was lost')) };
      if (this.ready) run();
      else this.waiting.push(entry);
    });
  }

  on(listener: (e: BridgeEvent) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onStatus(listener: (s: ConnStatus) => void) {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }
}

export const bridge = new Bridge();
