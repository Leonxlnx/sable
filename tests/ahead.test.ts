import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AHEAD_REST_MS, aheadWanted, dropAhead, mayBuildAhead, onAhead, wantAhead, type AheadCase } from '../src/app/ahead';
import { cueOpen, onOpenCue, openCued } from '../src/app/open-cue';
import { afterFrame, soon } from '../src/lib/after-frame';

const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const tick = () => new Promise((r) => setTimeout(r, 30));

// N27: a warm change of chat. The view is begun one frame after the click, under the veil, in one commit
// with the sidebar and the top bar; and the chat whose row the pointer rests on has its view built ahead.
describe('a view built ahead of its click', () => {
  const base: AheadCase = { target: 'b', shown: 'a', opening: null, swapping: false, loaded: true, status: 'idle', reduced: false, handoff: false };

  it('is built only beside a chat, for a conversation that is here and at rest', () => {
    expect(mayBuildAhead(base)).toBe(true);
    expect(mayBuildAhead({ ...base, status: 'awaiting' })).toBe(true);
    expect(mayBuildAhead({ ...base, status: 'error' })).toBe(true);
    // Home and a race change by the full cover; the chat on screen is not built twice.
    expect(mayBuildAhead({ ...base, shown: null })).toBe(false);
    expect(mayBuildAhead({ ...base, target: 'a' })).toBe(false);
    // Not read yet, gone, or working (its view would stream unseen).
    expect(mayBuildAhead({ ...base, loaded: false })).toBe(false);
    expect(mayBuildAhead({ ...base, status: undefined })).toBe(false);
    expect(mayBuildAhead({ ...base, status: 'running' })).toBe(false);
    expect(mayBuildAhead({ ...base, status: 'starting' })).toBe(false);
    expect(mayBuildAhead({ ...base, reduced: true })).toBe(false);
    expect(mayBuildAhead({ ...base, handoff: true })).toBe(false);
  });

  it('stays through the change of view that opens it, and goes in any other', () => {
    expect(mayBuildAhead({ ...base, swapping: true, opening: 'b' })).toBe(true);
    expect(mayBuildAhead({ ...base, swapping: true, opening: 'c' })).toBe(false);
    expect(mayBuildAhead({ ...base, swapping: true, opening: null })).toBe(false);
  });

  it('follows the one row the pointer rests on', () => {
    const seen: (string | null)[] = [];
    const off = onAhead((id) => seen.push(id));
    wantAhead('b');
    wantAhead('b');
    expect(aheadWanted()).toBe('b');
    // Another row's leave does not take it away; its own does.
    dropAhead('c');
    expect(aheadWanted()).toBe('b');
    wantAhead('c');
    dropAhead('c');
    dropAhead('c');
    expect(seen).toEqual(['b', 'c', null]);
    off();
    wantAhead('d');
    expect(seen).toHaveLength(3);
    dropAhead();
    expect(aheadWanted()).toBeNull();
  });

  it('is the same element once its chat opens, unseen and out of reach until then', () => {
    const app = read('src/app/App.tsx');
    const views = app.slice(app.indexOf('const StageViews = memo('), app.indexOf('export function App()'));
    // One keyed list, one shape for both: nothing is mounted again at the click.
    expect(views).toContain('{viewKey == null ? null : view(viewKey, sessionId, raceId, false)}');
    expect(views).toContain('{ahead && ahead !== viewKey && view(ahead, ahead, null, true)}');
    expect(views).toContain('<motion.div key={key} className="stage-view" data-view={key} data-ahead={isAhead || undefined}');
    // Asked for in a transition: React yields to input while it renders it.
    expect(views).toContain('onAhead((id) => startTransition(() => setAsked(id)))');
    // Inert while it waits: no Tab, no pointer, nothing read out.
    expect(views).toContain('aria-hidden={isAhead || undefined} inert={isAhead}');
    // Inertness is inherited: it comes off in the row's press, ahead of the click's commit.
    // (and back on when the press opens nothing: review-0277-ui.test.ts)
    const ahead = read('src/app/ahead.ts');
    expect(ahead).toContain("const view = document.querySelector('.stage-view[data-ahead][inert]');");
    expect(ahead).toContain("view.removeAttribute('inert');");
    const css = read('src/app/app.css');
    const rule = css.slice(css.indexOf('.stage-view[data-ahead] {'), css.indexOf('}', css.indexOf('.stage-view[data-ahead] {')));
    expect(rule).toContain('opacity: 0 !important;');
    expect(rule).toContain('will-change: opacity;');
    expect(rule).toContain('z-index: -1;');
    expect(rule).not.toContain('pointer-events');
    // The veil switches the view on screen and the one that comes; a view built ahead of another chat is neither.
    expect(app).toContain("':scope > [data-view]:not([data-ahead])'");
  });

  it('hears no key and shows no map or find bar until it is on screen', () => {
    const tl = read('src/features/timeline/Timeline.tsx');
    expect(tl).toContain('if (!busy || !present || ahead) return;');
    expect(tl).toContain('{!NO_NAV && mapped && whole && !ahead && <Navigator');
    expect(read('src/features/session/SessionView.tsx')).toContain('{extras && !ahead && <ConversationFind sessionId={sessionId} />}');
    // The map's key counts the conversations on screen (a race has two): not the one built ahead.
    expect(read('src/features/timeline/Navigator.tsx')).toContain("document.querySelectorAll('.stage-view:not([data-ahead]) .tl').length > 1");
  });

  it('is asked for when the pointer has rested on the row, or pressed it, and dropped when it leaves', () => {
    const row = read('src/features/sidebar/SessionRow.tsx');
    expect(AHEAD_REST_MS).toBeGreaterThanOrEqual(100);
    expect(row).toContain('aheadTimer = setTimeout(() => wantAhead(id), AHEAD_REST_MS);');
    expect(row).toMatch(/function restOff\(id: string\) \{\s*dropAhead\(id\);/);
    expect(row).toContain('onPointerDown={(e) => e.button === 0 && (prefetchSession(id), wantAhead(id), releaseAhead())}');
    // The pill answers the click in the click, and the row's own pill takes the same glide over.
    expect(row).toContain('onOpenWait(leadPill);');
    expect(row).toContain('glide.startTime = lead.at;');
    const cue = read('src/app/open-cue.ts');
    expect(cue).toContain('if (frame) for (const l of waits) l(sessionId);');
  });
});

describe('an open behind the veil’s first frame', () => {
  const offs: (() => void)[] = [];
  afterEach(() => {
    for (const off of offs.splice(0)) off();
    vi.restoreAllMocks();
  });

  it('opens at once when nothing asks for a frame', () => {
    const opened: string[] = [];
    offs.push(onOpenCue(() => undefined));
    openCued('a', (id) => opened.push(id));
    expect(opened).toEqual(['a']);
    expect(cueOpen('a')).toBe(false);
  });

  it('waits one frame when the stage started a veil for a conversation that is here, and keeps the order of two clicks', async () => {
    const opened: string[] = [];
    const said: string[] = [];
    offs.push(onOpenCue((id) => (said.push(id), id !== 'cold')));
    openCued('a', (id) => opened.push(id));
    // The cue is said in the click; the open is not made in it.
    expect(said).toEqual(['a']);
    expect(opened).toEqual([]);
    // A second open asked for meanwhile goes behind the first, even one that needs no frame.
    openCued('cold', (id) => opened.push(id));
    expect(opened).toEqual([]);
    await tick();
    expect(opened).toEqual(['a', 'cold']);
    // Nothing is left waiting: the next one that needs no frame opens at once.
    openCued('cold', (id) => opened.push(id));
    expect(opened).toEqual(['a', 'cold', 'cold']);
  });

  it('runs a task once, and not at all when cancelled', async () => {
    let n = 0;
    soon(() => n++);
    const stop = soon(() => (n += 10));
    stop();
    const cancel = afterFrame(() => (n += 100));
    cancel();
    afterFrame(() => (n += 1000));
    await tick();
    expect(n).toBe(1001);
    // A window that draws no frame goes on all the same: the cap is a timer.
    expect(read('src/lib/after-frame.ts')).toContain('const timer = setTimeout(run, cap);');
  });
});
