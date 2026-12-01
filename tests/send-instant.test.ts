/**
 * A send shows at once (brief N1, 1 Dec: "after sending there is random loading; it must be instant").
 * - A first send from home: `session.create` with `early` answers at once with the chat starting,
 *   never after a wait of up to 1.5 s for the agent (the home screen stood with nothing working).
 * - A message sent at rest that the agent has not taken yet heads its running turn already
 *   (`startingTurn`): the same turn, same key, that grouping gives once it is taken, so the row is
 *   never made again (one blank frame, then the card 8 px lower gliding up).
 * - No loader on the message itself: the late hairline is gone, the live line says "Starting".
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';
import { groupTurns, startingTurn, type TurnGroup } from '../src/features/timeline/turns';

const temps: string[] = [];
const apps: App[] = [];
const OPEN = process.env.SABLE_DEMO_OPEN_MS;
afterEach(async () => {
  if (OPEN === undefined) delete process.env.SABLE_DEMO_OPEN_MS;
  else process.env.SABLE_DEMO_OPEN_MS = OPEN;
  for (const app of apps.splice(0)) await app.dispose();
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const temp = (name: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), name));
  temps.push(dir);
  return dir;
};
function start() {
  const home = temp('sable-instant-');
  const app = new App({ home, providers: [(ctx) => new DemoProvider(ctx, { speed: 0 })], quiet: true, userHome: temp('sable-user-') });
  apps.push(app);
  return { app, home };
}

describe('a first send from home never waits for the agent to start', () => {
  it('early: the chat comes back at once, starting; without it the bridge still waits for a fast start', { timeout: 20_000 }, async () => {
    process.env.SABLE_DEMO_OPEN_MS = '1200';
    const { app, home } = start();
    let t = Date.now();
    const early = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'p'), early: true });
    expect(Date.now() - t).toBeLessThan(500);
    expect(early.session.status).toBe('starting');
    // The first message goes as ever: it waits in delivery for the agent, then runs.
    const rt = app.runtime(early.session.id);
    await app.call('session.send', { sessionId: rt.id, text: 'hi' });
    const t0 = Date.now();
    while (rt.meta.status !== 'idle' || !rt.items.some((i) => i.type === 'text')) {
      if (Date.now() - t0 > 10_000) throw new Error('no answer');
      await new Promise((r) => setTimeout(r, 10));
    }
    t = Date.now();
    const waited = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'p') });
    expect(Date.now() - t).toBeGreaterThanOrEqual(1000);
    expect(waited.session.status).toBe('idle');
  });

  it('the home screen asks for it', () => {
    const actions = readFileSync('src/state/actions.ts', 'utf8');
    const home = actions.slice(actions.indexOf('export async function startFromHome('), actions.indexOf('export async function sendMessage('));
    expect(home).toMatch(/createSession\(\{ \.\.\.choice, [^\n]*early: true \}/);
  });
});

describe('a message the agent has not taken yet heads the turn it starts (turns.ts startingTurn)', () => {
  const ids = ['u1', 't1', 'e1', 'u2'];
  it('while the chat works, the waiting row is a running turn, the one grouping gives once it is taken', () => {
    const waiting = groupTurns(ids, 'UtTQ', true);
    expect(waiting.queued).toEqual(['u2']);
    const shown = startingTurn(waiting, ids, 'UtTQ', true);
    expect(shown.queued).toEqual([]);
    const head = shown.groups.at(-1) as TurnGroup;
    const taken = groupTurns(ids, 'UtTU', true).groups.at(-1) as TurnGroup;
    expect(head.kind).toBe('turn');
    expect(head.state).toBe('running');
    expect(head.key).toBe('u2');
    expect(head).toEqual(taken);
  });

  it('at rest, behind a running turn, or for a waiting steer it changes nothing', () => {
    const resting = groupTurns(ids, 'UtTQ', false);
    expect(startingTurn(resting, ids, 'UtTQ', false)).toBe(resting);
    const running = groupTurns(['u1', 't1', 'q'], 'UtQ', true);
    expect(startingTurn(running, ['u1', 't1', 'q'], 'UtQ', true)).toBe(running);
    const steer = groupTurns(['u1', 't1', 'e1', 's'], 'UtTs', true);
    expect(startingTurn(steer, ['u1', 't1', 'e1', 's'], 'UtTs', true)).toBe(steer);
  });

  it('the turn list uses it', () => {
    expect(readFileSync('src/features/timeline/TurnView.tsx', 'utf8')).toContain('stabilize(startingTurn(grouping(ids, shape, busy, checkOf), ids, shape, busy), cache, kept)');
  });
});

describe('no loader on a sent message', () => {
  it('neither the card in the air nor the row has a waiting hairline', () => {
    expect(readFileSync('src/features/composer/flight.ts', 'utf8')).not.toContain('send-wait');
    expect(readFileSync('src/features/composer/composer.css', 'utf8')).not.toContain('.send-wait');
    const css = readFileSync('src/features/timeline/timeline.css', 'utf8');
    expect(css).not.toContain('standin-wait');
    expect(css).not.toMatch(/\.user\[data-late\]/);
  });
});

describe('the sidebar list: rows to the inset, the bar at the very edge (brief N2)', () => {
  const css = readFileSync('src/features/sidebar/sidebar.css', 'utf8');
  const rule = (sel: string) => {
    const at = css.indexOf(`\n${sel} {`);
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
  };
  it('the scroller keeps the inset on the left only; its gutter, the inset wide, is the right inset', () => {
    const list = rule('.side-list');
    expect(list).toContain('padding: 0 0 0 var(--side-inset);');
    expect(list).toContain('scrollbar-gutter: stable;');
    expect(rule('.side-list::-webkit-scrollbar')).toContain('width: var(--side-inset);');
    // Still no scrollbar-width or scrollbar-color (base.css draws the bar from its parts).
    expect(css).not.toMatch(/scrollbar-(width|color)\s*:/);
  });
});
