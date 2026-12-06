import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { frameWheel, INTENT_MS, PULL_UNDO_MS, unheardReader } from '../src/features/timeline/follow';
import { Flood } from '../src/features/genui/guard';

// The owner, 6 Dec: in a chat with a tall widget he could not scroll any more, "it holds me stuck". Measured in
// the packaged app (scratch/wobble/wheel.mjs, the wheel through the browser's own routing): at the end of a chat
// whose last turn holds a widget, every wheel step over the widget took the conversation 120 px up and the
// conversation's scroll handler pinned it straight back in the same frame; the page heard no wheel at all.
// The first fix guessed the wheel from where the pointer was last seen. Now the frame says it heard one.

/** The widget frame's own runtime (public/widget-frame.html), run with a fake window: what it posts to the app. */
function frameRuntime() {
  const html = readFileSync(new URL('../public/widget-frame.html', import.meta.url), 'utf8');
  const src = html.slice(html.indexOf('function runtime() {'), html.indexOf('var doc ='));
  const sent: { type: string; [k: string]: unknown }[] = [];
  const heard = new Map<string, ((e: unknown) => void)[]>();
  const listen = (t: string, fn: (e: unknown) => void) => void heard.set(t, [...(heard.get(t) ?? []), fn]);
  const node = { addEventListener: () => {}, style: { setProperty() {} }, classList: { add() {}, remove() {} }, setAttribute() {} };
  let now = 1_000_000;
  const win: Record<string, unknown> = {
    addEventListener: listen,
    document: { addEventListener: () => {}, documentElement: node, body: node, fonts: null, baseURI: 'about:srcdoc' },
    ResizeObserver: class { observe() {} },
    MutationObserver: class { observe() {} },
    HTMLFormElement: class {},
    HTMLImageElement: class {},
    Element: class {},
    Date: { now: () => now },
    requestAnimationFrame: () => 0,
    setTimeout: () => 0,
    getComputedStyle: () => ({}),
  };
  win.window = win;
  win.parent = { parent: { postMessage: (m: { type: string }) => sent.push(m) } };
  vm.runInNewContext(`${src}\nruntime();`, win);
  const wheel = (deltaY: number, isTrusted = true) => (heard.get('wheel') ?? []).forEach((fn) => fn({ deltaY, isTrusted }));
  return { sent, wheel, wait: (ms: number) => (now += ms), wheels: () => sent.filter((m) => m.type === 'wheel') };
}

describe('a widget’s frame says when it hears a wheel (public/widget-frame.html)', () => {
  it('says the way it turned, once for a burst, again after 80 ms, and at once when it turns', () => {
    const f = frameRuntime();
    expect(f.sent.some((m) => m.type === 'ready')).toBe(true);
    // A flick: a wheel event every few ms.
    for (let i = 0; i < 10; i++) {
      f.wheel(-120);
      f.wait(5);
    }
    expect(f.wheels()).toEqual([{ type: 'wheel', dy: -1, __sable: 1 }]);
    f.wait(80);
    f.wheel(-120);
    expect(f.wheels().length).toBe(2);
    // The reader turns round: said at once.
    f.wheel(120);
    expect(f.wheels().at(-1)).toMatchObject({ type: 'wheel', dy: 1 });
    expect(f.wheels().length).toBe(3);
  });
  it('says nothing for a wheel a script made up, or one that scrolls nothing down or up', () => {
    const f = frameRuntime();
    f.wheel(-120, false);
    f.wheel(0);
    expect(f.wheels()).toEqual([]);
  });
});

describe('the app hears it through the frame’s own channel, inside its budget (genui/host.ts)', () => {
  afterEach(() => vi.unstubAllGlobals());
  async function hosted() {
    let onMessage: (e: { source: unknown; data: unknown }) => void = () => {};
    vi.stubGlobal('window', { addEventListener: (t: string, fn: typeof onMessage) => t === 'message' && (onMessage = fn), setTimeout, clearTimeout });
    vi.resetModules();
    const host = await import('../src/features/genui/host');
    const frames = await import('../src/features/genui/frames');
    const inner = {};
    const outer = { contentWindow: { frames: [inner] } } as unknown as HTMLIFrameElement;
    const got: string[] = [];
    let killed = false;
    const unlink = host.linkFrame({ outer, flood: new Flood(), receive: (m) => got.push(m.type), kill: () => (killed = true) });
    const wheels: [HTMLIFrameElement, number][] = [];
    const off = frames.onFrameWheel((frame, dir) => wheels.push([frame, dir]));
    const post = (data: unknown, source: unknown = inner) => onMessage({ source, data });
    return { post, got, wheels, outer, off, unlink, killed: () => killed };
  }
  it('hands a frame’s wheel to the conversations, with the frame it came from, and never to the frame’s own component', async () => {
    const h = await hosted();
    h.post({ __sable: 1, type: 'wheel', dy: -1 });
    h.post({ __sable: 1, type: 'wheel', dy: 1 });
    h.post({ __sable: 1, type: 'wheel', dy: 'up' });
    expect(h.wheels).toEqual([[h.outer, -1], [h.outer, 1], [h.outer, 1]]);
    expect(h.got).toEqual([]);
    // Another window's word, or one without the mark, is nobody's.
    h.post({ __sable: 1, type: 'wheel', dy: -1 }, {});
    h.post({ type: 'wheel', dy: -1 });
    expect(h.wheels.length).toBe(3);
    h.off();
    h.post({ __sable: 1, type: 'wheel', dy: -1 });
    expect(h.wheels.length).toBe(3);
    h.unlink();
  });
  it('spends from the frame’s budget: a frame that floods wheels is heard a burst of times, then not', async () => {
    const h = await hosted();
    for (let i = 0; i < 400; i++) h.post({ __sable: 1, type: 'wheel', dy: -1 });
    expect(h.wheels.length).toBeGreaterThan(0);
    expect(h.wheels.length).toBeLessThanOrEqual(121);
    expect(h.killed()).toBe(false);
    h.unlink();
  });
});

describe('what the conversation makes of it (follow.ts frameWheel, unheardReader)', () => {
  const up = { top: 14600, lastTop: 14720 };
  it('a scroll up with no wheel heard is the reader’s only when no layout can have made it', () => {
    expect(unheardReader({ heard: false, laidOut: false, ...up })).toBe(true);
    // Laid out since the last scroll (the agent works): layout may have pulled the view up; pinned back, as before.
    expect(unheardReader({ heard: false, laidOut: true, ...up })).toBe(false);
    // A wheel the conversation heard (its own, or a frame's word) is the reader's anyway.
    expect(unheardReader({ heard: true, laidOut: false, ...up })).toBe(false);
    for (const top of [14720, 14719.5, 14800]) expect(unheardReader({ heard: false, laidOut: false, top, lastTop: 14720 })).toBe(false);
  });
  it('the word before the scroll: nothing to undo, the scroll that follows is the reader’s for as long as their own wheel counts', () => {
    expect(frameWheel(-1, 5000, null)).toEqual({ undo: 0 });
    expect(INTENT_MS).toBe(600);
  });
  it('the scroll before the word, while the agent works: the pin that took the step back is undone', () => {
    // 120 px up, read as layout pulling the view up and pinned back at 5000; the frame's word comes 30 ms later.
    expect(frameWheel(-1, 5030, { at: 5000, by: 120 })).toEqual({ undo: 120 });
    // Too late to be that wheel, a wheel down, or a pull of a pixel: nothing is undone.
    expect(frameWheel(-1, 5000 + PULL_UNDO_MS, { at: 5000, by: 120 })).toEqual({ undo: 0 });
    expect(frameWheel(1, 5030, { at: 5000, by: 120 })).toEqual({ undo: 0 });
    expect(frameWheel(-1, 5030, { at: 5000, by: 0.8 })).toEqual({ undo: 0 });
  });
});
