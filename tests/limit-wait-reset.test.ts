/**
 * "Continue at reset" decides the limit card: the chat carries on by itself at the reset, so it waits on
 * nobody (`limitWait` cleared, on the desktop row, the taskbar count and the phone alike), also when the
 * card's own move ends after the wait began and after a restart; Cancel makes the card owed again.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { NoticeItem } from '../shared/protocol';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';
import { statusTone } from '../src/features/sidebar/status';
import { Attention } from '../src/lib/attention';
import { waitsOnYou } from '../mobile/src/lib/chat-rules';

const dirs: string[] = [];
const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function setup(home = mkdtempSync(path.join(tmpdir(), 'sable-reset-wait-'))) {
  if (!dirs.includes(home)) dirs.push(home);
  const app = new App({ home, userHome: home, providers: [(ctx) => new DemoProvider(ctx, { speed: 0 })], quiet: true });
  apps.push(app);
  return { app, home };
}

describe('continue at reset and the limit wait', () => {
  it('clears the wait, keeps it cleared through the card\'s own changes and a restart, and Cancel brings it back', async () => {
    const first = setup();
    const cwd = mkdtempSync(path.join(tmpdir(), 'sable-reset-wait-cwd-'));
    dirs.push(cwd);
    const { session } = await first.app.call('session.create', { provider: 'demo', cwd });
    const rt = first.app.sessions.get(session.id)!;
    const card = rt.add<NoticeItem>({ type: 'notice', variant: 'error', text: 'You have reached your usage limit.', limit: { provider: 'demo', origin: 'user', window: '5-hour limit', resetsAt: Date.now() + 3_600_000, moving: true } });
    rt.patch<NoticeItem>(card.id, { limit: { ...rt.get<NoticeItem>(card.id)!.limit, moving: undefined } });
    expect(rt.meta.limitWait?.id).toBe(card.id);

    expect((await first.app.call('spare.atReset', { sessionId: session.id, refusalId: card.id })).ok).toBe(true);
    expect(rt.meta.limitWait).toBeUndefined();
    // The card's move flag going and coming does not make it owed again while the wait carries it.
    rt.patch<NoticeItem>(card.id, { limit: { ...rt.get<NoticeItem>(card.id)!.limit, moving: true } });
    rt.patch<NoticeItem>(card.id, { limit: { ...rt.get<NoticeItem>(card.id)!.limit, moving: undefined } });
    expect(rt.meta.limitWait).toBeUndefined();
    // Every reader agrees: not waiting on the person.
    expect(statusTone(rt.meta)).not.toBe('awaiting');
    expect(waitsOnYou(rt.meta)).toBe(false);
    const att = new Attention();
    att.seed([rt.meta]);
    expect(att.limitWaits(session.id)).toBe(false);

    // After a restart: still nobody waited on.
    await first.app.dispose();
    apps.splice(apps.indexOf(first.app), 1);
    const { app } = setup(first.home);
    const again = app.sessions.get(session.id)!;
    expect(again.meta.limitWait).toBeUndefined();
    expect(again.meta.spare?.reason).toBe('reset');

    // Cancel: the card is owed again.
    await app.call('session.snapshot', { sessionId: session.id });
    expect((await app.call('spare.cancel', { sessionId: session.id })).ok).toBe(true);
    expect(again.meta.limitWait?.id).toBe(card.id);
  });
});
