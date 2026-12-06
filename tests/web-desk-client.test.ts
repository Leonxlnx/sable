import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { choosesDesk, DESK_MIN_SIDE } from '../mobile/src/web/desk-choice';

// The desktop's own interface in a paired browser (brief F): which interface a page loads, the transport
// that carries the desktop window's bridge API over the phone's sealed channel, and the build that puts it there.

describe('which interface a paired browser loads', () => {
  const base = { screen: { width: 1024, height: 1366 }, hash: '', search: '', paired: true };
  it('a tablet or a computer with a pairing kept gets the desktop interface, in either orientation', () => {
    expect(choosesDesk(base)).toBe(true);
    expect(choosesDesk({ ...base, screen: { width: 1366, height: 1024 } })).toBe(true);
    expect(choosesDesk({ ...base, screen: { width: 820, height: 1180 } })).toBe(true);
    expect(choosesDesk({ ...base, screen: { width: 744, height: 1133 } })).toBe(true);
  });
  it('a phone keeps the phone interface whatever its orientation', () => {
    expect(choosesDesk({ ...base, screen: { width: 390, height: 844 } })).toBe(false);
    expect(choosesDesk({ ...base, screen: { width: 844, height: 390 } })).toBe(false);
    expect(choosesDesk({ ...base, screen: { width: DESK_MIN_SIDE - 1, height: 2000 } })).toBe(false);
  });
  it('pairing, a removal and no pairing are always the phone screen', () => {
    expect(choosesDesk({ ...base, paired: false })).toBe(false);
    expect(choosesDesk({ ...base, hash: '#p=' + 'a'.repeat(22) + '&f=' + 'b'.repeat(43) })).toBe(false);
    expect(choosesDesk({ ...base, search: '?phone' })).toBe(false);
    // Just paired from the removal screen (the query is still there): the desktop interface again.
    expect(choosesDesk({ ...base, search: '?phone' }, true)).toBe(true);
  });
});

// A stand-in for the phone's connection (mobile/src/lib/conn.ts): the transport only uses this surface.
const fake = vi.hoisted(() => {
  type L = () => void;
  const f = {
    state: 'unpaired' as string,
    calls: [] as { method: string; params: unknown; resolve: (v: unknown) => void; reject: (e: unknown) => void }[],
    events: new Set<(e: unknown) => void>(),
    opens: new Set<L>(),
    states: new Set<L>(),
    init: async () => {},
    on(l: (e: unknown) => void) { f.events.add(l); return () => f.events.delete(l); },
    onOpen(l: L) { f.opens.add(l); return () => f.opens.delete(l); },
    onState(l: L) { f.states.add(l); return () => f.states.delete(l); },
    call(method: string, params: unknown) { return new Promise((resolve, reject) => f.calls.push({ method, params, resolve, reject })); },
    set(s: string) { f.state = s; for (const l of f.states) l(); if (s === 'open') for (const l of f.opens) l(); },
    async forget() { f.set('unpaired'); },
  };
  return f;
});
vi.mock('../mobile/src/lib/conn', () => ({ conn: fake }));

describe('the desk transport', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('makes every new wire a desk link with its first call, and holds the window\'s calls until it answers', async () => {
    const replace = vi.fn();
    vi.stubGlobal('location', { replace });
    const { Bridge } = await import('../src/web/bridge-web');
    const { remote } = await import('../src/lib/remote');
    const b = new Bridge();
    const statuses: string[] = [];
    b.onStatus((s) => statuses.push(s));
    b.start();
    fake.set('connecting');
    const early = b.call('session.snapshot', { sessionId: 's1', page: 'end' });
    fake.set('open');
    await Promise.resolve();
    // The first call on the wire is the desk hello; nothing else went before it answered.
    expect(fake.calls.map((c) => c.method)).toEqual(['app.hello']);
    expect(fake.calls[0].params).toEqual({ ui: 'desk' });
    const caps = { send: true, newChat: false };
    fake.calls[0].resolve({ sessions: [], remote: caps });
    await new Promise((r) => setTimeout(r, 0));
    expect(statuses).toEqual(['open']);
    expect(remote()).toEqual(caps);
    expect(fake.calls.map((c) => c.method)).toEqual(['app.hello', 'session.snapshot']);
    // The window's own first hello on this wire is the one already answered: no second request.
    const hello = await b.call('app.hello', {});
    expect(hello).toMatchObject({ remote: caps });
    expect(fake.calls).toHaveLength(2);
    // An event before an answer is applied before the answer is handed back.
    const order: string[] = [];
    b.beforeAnswer = () => order.push('events');
    fake.calls[1].resolve({ items: [] });
    await early.then(() => order.push('answer'));
    expect(order).toEqual(['events', 'answer']);

    // The connection drops: closed; the next wire asks the desk hello again before anything else.
    fake.set('offline');
    expect(statuses.at(-1)).toBe('closed');
    const later = b.call('session.item', { sessionId: 's1', itemId: 'i1' });
    fake.set('open');
    await Promise.resolve();
    expect(fake.calls.slice(2).map((c) => c.method)).toEqual(['app.hello']);
    fake.calls[2].resolve({ remote: caps });
    await new Promise((r) => setTimeout(r, 0));
    expect(fake.calls.slice(3).map((c) => c.method)).toEqual(['session.item']);
    fake.calls[3].reject(new Error('Open the chat first.'));
    await expect(later).rejects.toThrow('Open the chat first.');

    // Refused by the computer (it does not know this pairing): forgotten here, and the phone's pairing screen says
    // why and pairs again (web-desk-reconnect.test.ts has the reasons).
    const waiting = b.call('session.snapshot', { sessionId: 's2', page: 'end' });
    fake.set('denied');
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith('/?phone=unknown'));
    expect(replace).toHaveBeenCalledTimes(1);
    fake.set('offline');
    void waiting.catch(() => {});
  });
});

describe('the desk build', () => {
  it('is the desktop interface on the sealed channel: no local socket, no boot script, only the pairing kept', async () => {
    const outDir = mkdtempSync(path.join(process.env.TEMP!, 'web-desk-build-'));
    try {
      await build({ configFile: path.resolve('vite.web-desk.config.ts'), configLoader: 'runner',
        build: { outDir, emptyOutDir: false, reportCompressedSize: false }, logLevel: 'silent' });
      const html = readFileSync(path.join(outDir, 'index.html'), 'utf8');
      expect(html).not.toMatch(/<style\b|\sstyle\s*=|\son\w+\s*=/i);
      for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
        expect(attrs).toMatch(/\bsrc="\/desk\/assets\/[\w-]+\.js"/);
        expect(body.trim()).toBe('');
      }
      for (const [, src] of html.matchAll(/(?:src|href)="([^"]+)"/g)) expect(existsSync(path.join(outDir, src.replace(/^\/desk\//, '')))).toBe(true);
      // The shell stands before any script (React replaces it): a quiet line, and a way out to this same page
      // for scripts that never ran (4 Dec: the owner's iPad over Tailscale stood on an empty page).
      expect(html).toMatch(/<div id="root"><div class="boot" role="status"><p class="boot-line">Loading Sable<\/p>/);
      expect(html).toContain('<a href="">Try again</a>');
      // One bridge in the page: a module that imports bridge-web.ts by its path shares the window's (the reach
      // card once read a second Bridge that never started, and said "Can't reach" beside a working page).
      const chunks = readdirSync(path.join(outDir, 'assets')).filter((n) => n.endsWith('.js'));
      expect(chunks.filter((n) => readFileSync(path.join(outDir, 'assets', n), 'utf8').includes('HELLO_RETRY_MAX_MS'))).toHaveLength(1);
      const js = chunks.map((n) => readFileSync(path.join(outDir, 'assets', n), 'utf8')).join('\n');
      // The sealed channel, never the desktop's local bridge socket or its boot script.
      expect(js).toContain('/sable-web');
      expect(js).not.toContain('/__sable');
      expect(js).not.toContain('/custom/styles.css');
      // Persistent storage only for the pairing (the phone's stand-in); everything else is the page's.
      const stores = js.match(/\b(?:localStorage|sessionStorage)\b[^,'"`]/g) ?? [];
      expect(stores).toHaveLength(1);
      expect(js).toMatch(/window\.localStorage:/);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 240_000);
});

describe('what the browser\'s window offers', () => {
  it('leaves Edit out of the queue tray where taking a message back is not offered', async () => {
    const { trayActs } = await import('../src/features/composer/queue-rows');
    expect(trayActs({}, true, true)).toEqual(['steer', 'edit', 'remove']);
    expect(trayActs({}, true, true, false)).toEqual(['steer', 'remove']);
    expect(trayActs({ byHand: true }, false, true, false)).toEqual(['send', 'remove']);
  });

  it('asks one capability object, and offers everything in the desktop window', async () => {
    const { may, setRemote, isRemote } = await import('../src/lib/remote');
    setRemote(null);
    expect(isRemote()).toBe(false);
    expect(may('takeBack')).toBe(true);
    setRemote({ takeBack: false, send: true, methods: ['session.send'] } as never);
    expect(may('takeBack')).toBe(false);
    expect(may('send')).toBe(true);
    const { mayCall } = await import('../src/lib/remote');
    expect(mayCall('session.send')).toBe(true);
    expect(mayCall('history.list')).toBe(false);
    // Sable's own slash commands: only those a browser can run.
    const { appCommandsFor } = await import('../src/features/composer/commands');
    expect(appCommandsFor('s1').map((c) => c.name).sort()).toEqual(['context', 'copy', 'diff', 'effort', 'fast', 'help', 'mode', 'model', 'new', 'rename', 'stop']);
    setRemote(null);
    expect(mayCall('history.list')).toBe(true);
    expect(appCommandsFor('s1').some((c) => c.name === 'terminal')).toBe(true);
  });
});

describe('the side panel in a paired browser', () => {
  it('offers only the tabs a browser may read, and shows another tab asked for as the first of those', async () => {
    const { setRemote } = await import('../src/lib/remote');
    const tabs = await import('../src/features/rail/tabs');
    setRemote(null);
    expect(tabs.RAIL_TABS.map((t) => t.id)).toEqual(['changes', 'files', 'browser', 'terminal', 'agents', 'tasks', 'context', 'device']);
    setRemote({ changes: true, agents: true, context: true, files: false } as never);
    expect(tabs.RAIL_TABS.map((t) => t.id)).toEqual(['changes', 'agents', 'tasks', 'context']);
    expect(tabs.shownTab('terminal')).toBe('changes');
    expect(tabs.shownTab('context')).toBe('context');
    expect(tabs.railTabAt(4)).toBeUndefined();
    setRemote(null);
    expect(tabs.RAIL_TABS).toHaveLength(8);
  });

  it('limits travel as figures only', async () => {
    const { deskLimits } = await import('../server/services/web-desk');
    const out = deskLimits([{ provider: 'claude', accountId: 'a1', limits: [{ id: 'five_hour', label: '5-hour', percent: 40, resetsAt: 5, email: 'x@example.com' } as never],
      readAt: 3, history: { five_hour: [[1, 2]] }, pace: { five_hour: { perHour: 2, basis: 'recent' } }, credits: { label: 'Work account' } } as never]);
    expect(JSON.stringify(out)).not.toMatch(/example\.com|Work account/);
    expect(out[0].limits[0]).toEqual({ id: 'five_hour', label: '5-hour', percent: 40, resetsAt: 5 });
  });
});

// A tablet's browser loads a dropped tab again: the page opened on home and the person had lost their place.
describe('the open chat across a reload', () => {
  it('reads a chat id from the query of the address and nothing else, and writes it back the same', async () => {
    const { chatInQuery, queryForChat } = await import('../src/web/place');
    const id = '0dc9bb9b-7a72-4c50-8fa9-69a55c26296e';
    expect(chatInQuery('?c=' + id)).toBe(id);
    expect(queryForChat(id)).toBe('?c=' + id);
    expect(queryForChat(null)).toBe('');
    for (const bad of ['', '?', '?c=', '?c=short', '?c=' + 'a'.repeat(65), '?c=../../x', '?c=a b c d e f g h', '?phone', '?c=' + id + '&x=1', '?x=1&c=' + id, '?c=<script>'])
      expect(chatInQuery(bad), bad).toBeNull();
    expect(queryForChat('../../../etc')).toBe('');
  });

  it('keeps the address in step with the open chat by replaceState, never a navigation or the browser storage', async () => {
    const calls: string[] = [];
    vi.stubGlobal('location', { hash: '', pathname: '/desk/index.html', search: '' });
    vi.stubGlobal('history', { state: null, replaceState: (_s: unknown, _t: string, url: string) => void calls.push(url) });
    try {
      const { startPlace } = await import('../src/web/place');
      const win = { active: null as string | null, ready: false, chats: ['chat-0001-aaaa'], opened: [] as string[], tell: () => {} };
      const host = { active: () => win.active, known: (id: string) => (win.ready ? win.chats.includes(id) : undefined), open: (id: string) => { win.opened.push(id); win.active = id; win.tell(); }, subscribe: (l: () => void) => void (win.tell = l) };
      startPlace(host);
      win.ready = true; win.tell();
      win.active = 'chat-0001-aaaa'; win.tell();
      win.tell();
      win.active = null; win.tell();
      expect(calls).toEqual(['/desk/index.html?c=chat-0001-aaaa', '/desk/index.html']);
      expect(win.opened).toEqual([]);

      // Loaded again with a chat in the address: nothing is written while the list is on its way, then that chat opens.
      calls.length = 0;
      (location as { search: string }).search = '?c=chat-0001-aaaa';
      Object.assign(win, { active: null, ready: false, opened: [] });
      startPlace(host);
      win.tell();
      expect([calls, win.opened]).toEqual([[], []]);
      win.ready = true; win.tell();
      expect(win.opened).toEqual(['chat-0001-aaaa']);
      expect(calls).toEqual([]);
      // A chat that is gone: the page stays on home, and nothing of the list's is asked for by that id.
      (location as { search: string }).search = '?c=chat-9999-gone';
      Object.assign(win, { active: null, ready: false, opened: [] });
      startPlace(host);
      win.ready = true; win.tell();
      expect(win.opened).toEqual([]);
      expect(calls).toEqual(['/desk/index.html']);
    } finally {
      vi.unstubAllGlobals();
    }
    const src = readFileSync('src/web/place.ts', 'utf8');
    expect(src).not.toMatch(/window\.localStorage|sessionStorage|document\.cookie|indexedDB/);
  });
});

describe('touch, the keyboard and the drawer', () => {
  it('reads an on-screen keyboard from the visible part of the page, and has the sidebar as a drawer below 900 px', async () => {
    const { keyboardUp } = await import('../src/web/viewport');
    expect(keyboardUp(1024, 1024)).toBe(false);
    expect(keyboardUp(1004, 1024)).toBe(false); // a bar that comes and goes is no keyboard
    expect(keyboardUp(660, 1024)).toBe(true);
    const { isDrawer } = await import('../src/web/drawer');
    expect(isDrawer(820)).toBe(true);
    expect(isDrawer(899)).toBe(true);
    expect(isDrawer(1024)).toBe(false);
  });

  // Turned to portrait with the sidebar open, the drawer lay over the chat that was being read.
  it('a turn to portrait closes the drawer, and the turn back brings the sidebar back if it stood open', async () => {
    const { turned } = await import('../src/web/drawer');
    expect(turned(false, true, true, false)).toEqual({ open: false, kept: true });
    expect(turned(true, false, false, true)).toEqual({ open: true, kept: false });
    // Folded by hand before the turn: it stays folded after the turn back.
    expect(turned(false, true, false, false)).toEqual({ open: false, kept: false });
    expect(turned(true, false, false, false)).toEqual({ open: false, kept: false });
    // Opened as a drawer in portrait, then turned: it stays open as the sidebar.
    expect(turned(true, false, true, false)).toEqual({ open: true, kept: false });
    // No change of kind (the keyboard, a bar): nothing moves.
    expect(turned(true, true, true, false)).toEqual({ open: true, kept: false });
    expect(turned(false, false, false, true)).toEqual({ open: false, kept: true });
  });

  // A finger has no hover: what the desktop shows under the pointer has a rule for touch, and the queue's acts stand there.
  it('gives every hover-only tool a touch path', async () => {
    const css = readFileSync('src/web/web.css', 'utf8');
    const { TOUCH_HOSTS } = await import('../src/web/touch');
    for (const host of ['.tl-item', '.tg', '.rail-row-host', '.agx-row', '.agx-card', '.tool[data-server]']) {
      expect(TOUCH_HOSTS.split(', '), host).toContain(host);
      expect(css, host).toContain(host.replace('.agx-row', '.agx-row:not(.agx-cmd)').replace('.agx-card', '.agx-card') );
    }
    expect(css).toMatch(/\[data-touch\] \.cq-row:not\(\[data-lifted\]\) \.cq-actions \{\s*opacity: 1;\s*pointer-events: auto;/);
    expect(css).toMatch(/\[data-touch\] \.cq-row \{[^}]*touch-action: pan-x;/);
    expect(css).toMatch(/\[data-touch\] :is\(\.srow, \.srow-in\) \{[^}]*height: 44px;/);
  });

  it('marks what a finger touched, and lets go of what it left', async () => {
    const made: Record<string, { attrs: Set<string>; parent?: unknown }> = {};
    const el = (name: string, parent?: unknown) => {
      const attrs = new Set<string>();
      const me = {
        name, parentElement: parent as { closest: (s: string) => unknown } | undefined,
        closest(): unknown { return me; },
        hasAttribute: (a: string) => attrs.has(a), setAttribute: (a: string) => void attrs.add(a), removeAttribute: (a: string) => void attrs.delete(a),
      };
      // A host's parent chain: `parentElement.closest` gives the next host up, or null.
      made[name] = { attrs, parent };
      return me;
    };
    const { touched } = await import('../src/web/touch');
    const turn = el('turn', { closest: () => null });
    const message = el('message', { closest: () => turn });
    touched(message as unknown as Element);
    expect([made.message.attrs.has('data-touched'), made.turn.attrs.has('data-touched')]).toEqual([true, true]);
    const other = el('other', { closest: () => null });
    touched(other as unknown as Element);
    expect([made.message.attrs.has('data-touched'), made.turn.attrs.has('data-touched'), made.other.attrs.has('data-touched')]).toEqual([false, false, true]);
    touched(null);
    expect(made.other.attrs.has('data-touched')).toBe(false);
  });

  it('counts the home indicator once, under the desktop\'s own gap, and drops it while the keys are up', () => {
    const css = readFileSync('src/web/web.css', 'utf8');
    expect(css).toMatch(/calc\(var\(--gap\) \+ var\(--web-sab, 0px\)\)/);
    expect(css).not.toMatch(/\b\d+vh\b/);
    const vp = readFileSync('src/web/viewport.ts', 'utf8');
    expect(vp).toMatch(/const up = keyboardUp\(h, window\.innerHeight\);/);
    expect(vp).toMatch(/up \? '0px' : 'env\(safe-area-inset-bottom, 0px\)'/);
  });

  // Round 9 (T03k): with the keys up a wide tablet kept the sidebar beside a chat 500 px tall.
  it('folds the sidebar while the keyboard is up and brings it back only if the keyboard folded it', async () => {
    const { keysSidebar } = await import('../src/web/viewport');
    // Up with the sidebar open: it folds, and the keys going brings it back.
    const up = keysSidebar(true, false, true, false);
    expect(up).toEqual({ open: false, folded: true });
    expect(keysSidebar(false, true, up.open, up.folded)).toEqual({ open: true, folded: false });
    // Up with the sidebar closed: nothing changes either way.
    expect(keysSidebar(true, false, false, false)).toEqual({ open: false, folded: false });
    expect(keysSidebar(false, true, false, false)).toEqual({ open: false, folded: false });
    // Opened by the person while the keys are up: theirs, it stays when the keys go.
    const mine = keysSidebar(true, true, true, true);
    expect(mine).toEqual({ open: true, folded: false });
    expect(keysSidebar(false, true, true, mine.folded)).toEqual({ open: true, folded: false });
    // A name edited in the sidebar raised the keys: the field stays in view, nothing to bring back after.
    expect(keysSidebar(true, false, true, false, true)).toEqual({ open: true, folded: false });
    // No touch (a desktop browser's pinch zoom shrinks the visible page too): never folded.
    expect(keysSidebar(true, false, true, false, false, false)).toEqual({ open: true, folded: false });
  });

  // Round 10 (a Codex review of 0.3.2): keys up wide, the tablet turned to portrait, keys down there, turned back.
  it('a restore owed by the keys waits through a turn to portrait and is paid once the page is wide again', async () => {
    const { keysSidebar } = await import('../src/web/viewport');
    const { turned } = await import('../src/web/drawer');
    // Wide, the sidebar open: the keys fold it.
    let st = keysSidebar(true, false, true, false, false, true, false);
    expect(st).toEqual({ open: false, folded: true });
    // Turned to portrait with the keys still up: the drawer keeps nothing (the sidebar was already closed).
    let dr = turned(false, true, st.open, false);
    expect(dr).toEqual({ open: false, kept: false });
    st = keysSidebar(true, true, dr.open, st.folded, false, true, true);
    expect(st).toEqual({ open: false, folded: true });
    // The keys go in portrait: the drawer stays closed, the restore stays owed.
    st = keysSidebar(false, true, st.open, st.folded, false, true, true);
    expect(st).toEqual({ open: false, folded: true });
    // The keys come up again in portrait: still owed, nothing folds in a drawer.
    expect(keysSidebar(true, false, false, true, false, true, true)).toEqual({ open: false, folded: true });
    expect(keysSidebar(true, false, true, false, false, true, true)).toEqual({ open: true, folded: false });
    // Turned back: the drawer opens nothing, the resize runs the viewport's rule, which pays the restore.
    dr = turned(true, false, st.open, dr.kept);
    expect(dr.open).toBe(false);
    expect(keysSidebar(false, false, dr.open, st.folded, false, true, false)).toEqual({ open: true, folded: false });
  });

  it('the person’s own toggle cancels a restore that waits', () => {
    const vp = readFileSync('src/web/viewport.ts', 'utf8');
    // No drawer guard on the write any more: the rule itself knows the drawer and keeps the debt.
    expect(vp).toContain("keysSidebar(up, wasUp, s.ui.sidebarOpen, folded, inside, 'touch' in root.dataset, isDrawer())");
    expect(vp).not.toContain('!== s.ui.sidebarOpen && !isDrawer()');
    // While owed, `ours` holds the closed state this code made, so the person opening the drawer clears the debt.
    expect(vp).toContain('else if (!folded) ours = null;');
  });

  it('a change the person makes to the sidebar while the keys are up is theirs: never undone when the keys go', () => {
    const vp = readFileSync('src/web/viewport.ts', 'utf8');
    expect(vp).toContain("document.activeElement?.closest?.('.app-side')");
    expect(vp).toContain("'touch' in root.dataset");
    // The subscription clears the fold on any change of the sidebar this code did not make.
    expect(vp).toMatch(/useStore\.subscribe\(\(st\) => \{\s*if \(ours === null \|\| st\.ui\.sidebarOpen === ours\) return;\s*ours = null;\s*folded = false;/);
  });
});
