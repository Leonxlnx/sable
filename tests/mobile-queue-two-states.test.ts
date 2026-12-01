/**
 * Phone 2.23: the desktop's two states on the phone (desktop 0.2.45, `tests/queue-two-states.test.ts`).
 * A message sent mid-turn is queued (goes by itself as the next turn) or steered (goes into the running
 * turn by itself): no countdown and no "Send now" under a steer, no per-row "Send again" on something
 * already sent, and a queue a failed turn held says so once in the tray's head with one Resume, the same
 * `queue.resume` the desktop calls, now on the phone's allowlist (and refused for the Customize chat).
 * A desktop before 0.2.45 keeps what the phone showed it before (`twoStates`).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHONE_METHODS, WEB_METHODS, type QueuedMessage, type TimelineItem, type ToolItem } from '@shared/protocol';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';
import { registerPhone } from '../server/services/phone';
import { pairSecure } from './phone-wire';

vi.mock('@desk/features/composer/queue-rows', async () => await import('../src/features/composer/queue-rows'));

const { twoStates, queueHead, resumable, stopsOne } = await import('../mobile/src/lib/queue-rules');
const { trayActs, keptByHand } = await import('../src/features/composer/queue-rows');
const { steeredLine, waitingOn } = await import('../src/features/timeline/steer-wait');

describe('which desktop the phone talks to', () => {
  it('0.2.45 and later have the two states; older, unknown or odd versions keep the older words', () => {
    for (const v of ['0.2.45', '0.2.47', '0.2.48', '0.3.0', '1.0.0', '0.2.45-beta']) expect(twoStates(v), v).toBe(true);
    for (const v of ['0.2.44', '0.2.9', '0.1.99', undefined, '', 'dev']) expect(twoStates(v), String(v)).toBe(false);
  });
});

describe('what an older desktop would only refuse', () => {
  it('offers Resume from 0.2.48 on (queue.resume joined the phone’s allowlist then): before, the head says why with no Resume', () => {
    for (const v of ['0.2.48', '0.2.49', '0.3.0']) expect(resumable(v), v).toBe(true);
    for (const v of ['0.2.45', '0.2.46', '0.2.47', undefined, 'dev']) expect(resumable(v), String(v)).toBe(false);
    expect(queueHead({ queuePaused: 'failed' }, 2, resumable('0.2.47'))).toEqual({ words: 'Paused: the last turn failed', resume: false, paused: true });
    expect(queueHead({ queuePaused: 'failed' }, 2, resumable('0.2.48'))).toEqual({ words: 'Paused: the last turn failed', resume: true, paused: true });
    expect(queueHead({}, 2, false)).toEqual({ words: 'Queued', resume: false });
  });
  it('shows the Stop of one row only to a desktop that has phone.stopAgent (0.2.49)', () => {
    for (const v of ['0.2.49', '0.2.50', '1.0.0']) expect(stopsOne(v), v).toBe(true);
    for (const v of ['0.2.48', '0.2.45', undefined, '']) expect(stopsOne(v), String(v)).toBe(false);
  });
  it('keeps a paused row’s arrow and the Stop behind those versions in the screens', async () => {
    const { readFileSync } = await import('node:fs');
    const composer = readFileSync(path.join(__dirname, '../mobile/src/screens/Composer.tsx'), 'utf8');
    expect(composer).toContain('queueHead({ queuePaused: paused }, queue.length, canResume)');
    expect(composer).toMatch(/const arrow = mayAct && \(!tray \|\| tray\.includes\('steer'\) \|\| tray\.includes\('send'\) \|\| push\)/);
    const sheet = readFileSync(path.join(__dirname, '../mobile/src/screens/WorkSheet.tsx'), 'utf8');
    expect(sheet).toMatch(/const can = useStore\(\(st\) => stopsOne\(st\.version\)\);\s+if \(custom \|\| !can \|\|/);
  });
});

describe('the tray on the phone', () => {
  it('says Queued once, or why it is paused with one Resume; nothing with no rows', () => {
    expect(queueHead({}, 2)).toEqual({ words: 'Queued', resume: false });
    expect(queueHead({ queuePaused: 'failed' }, 1)).toEqual({ words: 'Paused: the last turn failed', resume: true, paused: true });
    expect(queueHead({ queuePaused: 'ended' }, 1)).toEqual({ words: 'Paused: the last turn ended early', resume: true, paused: true });
    expect(queueHead({ queuePaused: 'restart' }, 3)).toEqual({ words: 'Paused: Sable restarted mid-turn', resume: true, paused: true });
    expect(queueHead({ queuePaused: 'failed' }, 0)).toBeNull();
    expect(queueHead(undefined, 0)).toBeNull();
  });

  it('a row offers Steer while a turn runs, Send only for a row kept by hand at rest, never Send again', () => {
    const q = (p: Partial<QueuedMessage> = {}) => ({ id: 'q', text: 'x', createdAt: 0, ...p }) as QueuedMessage;
    expect(trayActs(q(), true, true)).toEqual(['steer', 'edit', 'remove']);
    // An agent that takes nothing mid-turn (OpenCode): no steer.
    expect(trayActs(q(), true, false)).toEqual(['edit', 'remove']);
    // At rest a queued message goes by itself: nothing to send by hand.
    expect(trayActs(q(), false, true)).toEqual(['edit', 'remove']);
    // A Spare row goes only when sent: Send at rest, with its hand mark.
    const spare = q({ byHand: true });
    expect(keptByHand(spare)).toBe(true);
    expect(trayActs(spare, false, true)).toEqual(['send', 'edit', 'remove']);
    // A row an older bridge marked by hand with a reason: still no "Send again" (the bridge sends it again itself).
    const unknown = q({ byHand: true, steerWait: { stepId: 's', reason: 'Issued to Claude. Receipt unknown.' } as QueuedMessage['steerWait'] });
    expect(keptByHand(unknown)).toBe(false);
    expect(trayActs(unknown, false, true)).toEqual(['edit', 'remove']);
    // A row with pictures cannot be taken back on the phone: no edit.
    expect(trayActs(q(), true, true, false)).toEqual(['steer', 'remove']);
  });
});

describe('a steer that waits, on the phone', () => {
  it('reads "Steered · after <step>" while the step runs, "at the next step" once none runs; no clock, nothing to press', () => {
    const items: Record<string, TimelineItem> = {
      u: { id: 'u', ts: 1, type: 'user', text: 'Build it', state: 'sent' } as TimelineItem,
      b: { id: 'b', ts: 2, type: 'tool', name: 'Bash', kind: 'bash', title: 'Run the release build', status: 'running', detail: {} } as ToolItem,
      s: { id: 's', ts: 3, type: 'user', text: 'Also lint', state: 'queued', steered: true, steerWait: { stepId: 'b', autoAt: 99 } } as TimelineItem,
    };
    const roots = ['u', 'b', 's'];
    const under = (steps: ToolItem[]) => steps.filter((x) => x.status === 'running' || x.status === 'pending' || x.status === 'awaiting');
    const line = steeredLine(under(waitingOn((id) => items[id], roots, 'b')));
    expect(line).toEqual({ word: 'Steered', after: 'after Run the release build', spoken: 'Steered, goes in after Run the release build' });
    expect(JSON.stringify(line)).not.toMatch(/Send now|Sends in|\d:\d\d/);
    (items.b as ToolItem).status = 'done';
    expect(steeredLine(under(waitingOn((id) => items[id], roots, 'b'))).after).toBe('at the next step');
  });
});

describe('Resume from a phone', () => {
  const homes: string[] = [];
  const apps: App[] = [];
  afterEach(async () => {
    for (const a of apps.splice(0)) await a.dispose();
    for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it('is on the phone’s allowlist (and a browser’s since 2.24) and lets a paused queue go as the next turn', async () => {
    expect(PHONE_METHODS).toContain('queue.resume');
    expect(WEB_METHODS as readonly string[]).toContain('queue.resume');
    const root = mkdtempSync(path.join(tmpdir(), 'sable-phone-resume-'));
    homes.push(root);
    const app = new App({ home: path.join(root, 'data'), userHome: root, quiet: true, providers: [(ctx) => new DemoProvider(ctx, { speed: 0 })] });
    apps.push(app);
    registerPhone(app, { port: 0, host: '127.0.0.1' });
    const status = await app.call('phone.setEnabled', { on: true });
    const { c } = await pairSecure(app, status.port);
    const { session } = await app.call('session.create', { provider: 'demo', cwd: root });
    const rt = app.runtime(session.id);
    rt.enqueue('hi there');
    rt.update({ queuePaused: 'failed' });
    // The phone is told why it waits.
    const tail = (await c.call('phone.tail', { sessionId: session.id })) as { ok: boolean; result: { session: { queuePaused?: string }; queue: unknown[] } };
    expect(tail.result.session.queuePaused).toBe('failed');
    expect(tail.result.queue).toHaveLength(1);
    expect(await c.call('queue.resume', { sessionId: session.id })).toMatchObject({ ok: true });
    expect(rt.meta.queuePaused).toBeUndefined();
    const sent = () => rt.items.some((it) => it.type === 'user' && it.text === 'hi there' && it.state === 'sent');
    for (let i = 0; i < 100 && !sent(); i++) await new Promise((r) => setTimeout(r, 30));
    expect(sent()).toBe(true);
  });
});
