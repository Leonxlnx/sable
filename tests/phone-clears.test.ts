/**
 * A phone hears every clear the window hears for the fields it shows: a limit wait decided
 * (`limitWait`), a paused queue resumed (`queuePaused`), an "After this turn" pick made (`switchDue`).
 * Without them the phone kept the amber "Waiting: limit reached", raised a fresh waiting notification
 * after each later turn, and kept the paused queue's head. Read from the bridge's own event, over JSON.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BridgeEvent } from '../shared/protocol';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';
import { phoneEvent } from '../server/services/phone';

const dirs: string[] = [];
const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('clears a phone hears', () => {
  it('sends limitWait, queuePaused and switchDue as null once they are cleared', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'sable-phone-clears-'));
    const cwd = mkdtempSync(path.join(tmpdir(), 'sable-phone-clears-cwd-'));
    dirs.push(home, cwd);
    const app = new App({ home, userHome: home, providers: [(ctx) => new DemoProvider(ctx, { speed: 0 })], quiet: true });
    apps.push(app);
    const { session } = await app.call('session.create', { provider: 'demo', cwd });
    const rt = app.sessions.get(session.id)!;
    rt.update({ limitWait: { id: 'card', window: '5-hour limit' }, queuePaused: 'failed', switchDue: { kind: 'account', accountId: 'x' } });
    const seen: BridgeEvent[] = [];
    app.subscribe((e) => e.type === 'session.updated' && e.id === session.id && seen.push(e));
    rt.update({ limitWait: undefined, queuePaused: undefined, switchDue: undefined });
    const wire = JSON.parse(JSON.stringify(phoneEvent(seen.at(-1)!)));
    expect(wire.patch).toEqual({ limitWait: null, queuePaused: null, switchDue: null });
  });
});
