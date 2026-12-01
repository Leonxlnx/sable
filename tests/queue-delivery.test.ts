import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { QueuedMessage } from '../shared/protocol';
import { PAUSED_WORDS, keptByHand, rowActs, rowDelivery, trayActs } from '../src/features/composer/queue-rows';

const read = (file: string) => readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
const queued = (over: Partial<QueuedMessage> = {}): QueuedMessage => ({ id: 'q1', text: 'answer me', createdAt: 1, ...over });

// The phone (not rebuilt this round) still reads rowDelivery and rowActs; the desktop reads trayActs.
describe('what a queued message says of its delivery (the phone)', () => {
  it('a message the bridge issued and got no receipt for: its reason, Send again and Discard', () => {
    const d = rowDelivery(queued({ byHand: true, issuedUuid: 'u-1', steerWait: { reason: 'Issued to Claude. Receipt unknown.' } }));
    expect(d).toEqual({ reason: 'Issued to Claude. Receipt unknown.', again: true, hand: false });
    expect(rowActs(d, false)).toEqual({ send: 'Send again', remove: 'Discard' });
    // Also while a turn runs that takes a message now: it was sent before, so it is never "Steer now".
    expect(rowActs(d, true)).toEqual({ send: 'Send again', remove: 'Discard' });
  });

  it('a message from before the update, and one edited after an attempt, read the same way', () => {
    for (const reason of ['Delivery before the update was not confirmed.', 'Edited after the previous delivery attempt.']) {
      expect(rowDelivery(queued({ byHand: true, steerWait: { reason } }))).toEqual({ reason, again: true, hand: false });
    }
  });

  it('a message kept from a Spare wait is by hand with no reason: the hand mark, Send now and Remove', () => {
    const d = rowDelivery(queued({ byHand: true }));
    expect(d).toEqual({ reason: '', again: false, hand: true });
    expect(rowActs(d, false)).toEqual({ send: 'Send now', remove: 'Remove' });
  });

  it('a reason on a message the bridge still sends by itself is said, and nothing else changes', () => {
    const d = rowDelivery(queued({ steerWait: { reason: 'Claude confirmed withdrawal.' } }));
    expect(d).toEqual({ reason: 'Claude confirmed withdrawal.', again: false, hand: false });
    expect(rowActs(d, true)).toEqual({ send: 'Steer now', remove: 'Remove' });
  });

  it('a plain queued message says nothing', () => {
    for (const q of [queued(), queued({ steerWait: null }), queued({ steerWait: {} }), queued({ steerWait: { autoAt: 5 } })]) {
      expect(rowDelivery(q)).toEqual({ reason: '', again: false, hand: false });
    }
    expect(rowActs(rowDelivery(queued()), false)).toEqual({ send: 'Send now', remove: 'Remove' });
  });

  it('takes the reason as one bounded line (an error’s own text may be long)', () => {
    const d = rowDelivery(queued({ byHand: true, steerWait: { reason: `Refused:\n${'x'.repeat(400)}` } }));
    expect(d.reason).toHaveLength(160);
    expect(d.reason).not.toContain('\n');
  });
});

describe('the desktop’s tray: queued, or steered, nothing between', () => {
  const tray = read('src/features/composer/QueueTray.tsx');
  const row = tray.slice(tray.indexOf('function Row('), tray.indexOf('const ACT: Record<TrayAct'));

  it('acts: Steer only while a turn runs and the agent steers, then Edit and Remove; never a send of what was sent', () => {
    expect(trayActs(queued(), true, true)).toEqual(['steer', 'edit', 'remove']);
    expect(trayActs(queued(), true, false)).toEqual(['edit', 'remove']);
    expect(trayActs(queued(), false, true)).toEqual(['edit', 'remove']);
    // A message whose delivery is not known reads as any queued message: Sable sends it again by itself.
    expect(trayActs(queued({ resend: true, issuedUuid: 'u-1', steerWait: { reason: 'Issued to Claude. Receipt unknown.' } }), false, true)).toEqual(['edit', 'remove']);
    expect(trayActs(queued({ byHand: true, steerWait: { reason: 'Issued to Claude. Receipt unknown.' } }), true, true)).toEqual(['steer', 'edit', 'remove']);
  });

  it('a row the person kept by hand (Spare) keeps its hand mark and its own Send at rest', () => {
    expect(keptByHand(queued({ byHand: true }))).toBe(true);
    expect(keptByHand(queued({ byHand: true, steerWait: { reason: 'x' } }))).toBe(false);
    expect(trayActs(queued({ byHand: true }), false, true)).toEqual(['send', 'edit', 'remove']);
    expect(trayActs(queued({ byHand: true }), true, true)).toEqual(['steer', 'edit', 'remove']);
  });

  it('never says Send now, Send again or Discard, and shows no reason line', () => {
    for (const words of ['Send now', 'Send again', 'Discard', 'Steer now', 'cq-why', 'delivery.reason', 'rowDelivery']) expect(tray).not.toContain(words);
    expect(row).toMatch(/const acts = trayActs\(q, running, steerable(, may\('takeBack'\)|, mayTakeBack\(q\))?\);/);
    expect(tray).toMatch(/steer: \{ icon: 'fast-forward', label: 'Steer'/);
    // The same bridge calls as before: Steer is queue.sendNow while a turn runs (the bridge steers it).
    expect(tray).toMatch(/onSend=\{\(\) => void sendQueuedNow\(sessionId, q\.id\)\}/);
    expect(tray).toMatch(/void removeQueued\(sessionId, q\.id\)/);
  });

  it('says "Queued" once, in the head; a paused queue says why there, with one Resume for the whole tray', () => {
    expect(tray).toMatch(/\{paused \? PAUSED_WORDS\[paused\] : 'Queued'\}/);
    expect(tray.match(/className="cq-resume"/g)).toHaveLength(1);
    expect(row).not.toMatch(/>\s*Queued\s*</);
    expect(row).not.toContain('Resume');
    expect(PAUSED_WORDS).toEqual({ failed: 'Paused: the last turn failed', ended: 'Paused: the last turn ended early', restart: 'Paused: Sable restarted mid-turn' });
    // While a turn runs nothing is paused (the queue goes at its end).
    expect(tray).toMatch(/paused=\{running \? undefined : paused\}/);
    const actions = read('src/state/actions.ts');
    expect(actions).toMatch(/export const resumeQueue = \(sessionId: string\) => bridge\.call\('queue\.resume', \{ sessionId \}\)/);
  });

  it('lays the acts over the row’s end: nothing in the row moves when they show', () => {
    const css = read('src/features/composer/composer.css');
    const acts = /\n\.cq-actions \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(acts).toMatch(/position: absolute;/);
    expect(acts).toMatch(/opacity: 0;/);
    expect(acts).toMatch(/pointer-events: none;/);
    expect(/transition: ([^;]*);/.exec(acts)?.[1]).toBe('opacity var(--d-1) var(--ease)');
    // Rows stay 28 px, the words on the field's edge (6 + 10).
    const r = /\n\.cq-row \{\n  position: relative;([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(r).toMatch(/height: 28px;/);
    expect(r).toMatch(/padding: 0 3px 0 10px;/);
    expect(css).not.toMatch(/\n\.cq-why \{/);
  });
});

describe('the phone’s queue row', () => {
  const screen = read('mobile/src/screens/Composer.tsx');
  const row = screen.slice(screen.indexOf('function QueueRow('), screen.indexOf('/** Photos go to the desktop'));

  it('reads the desktop’s model and says the reason under the words (a desktop before 0.2.45)', () => {
    expect(screen).toMatch(/import \{[^}]*rowActs, rowDelivery, trayActs \} from '@desk\/features\/composer\/queue-rows';/);
    // 2.23: with a desktop of 0.2.45 or later the row's acts are the tray's (`trayActs`) and no reason shows.
    expect(row).toContain(': rowDelivery(q)) :');
    expect(row).toContain('trayActs(props.q, props.running, props.steerable, editable)');
    expect(row).toMatch(/<span className="queued-why">\{delivery\.reason\}<\/span>/);
    const css = read('mobile/src/styles/chat.css');
    expect(css).toMatch(/\n\.queued-text\[data-why\] \{[^}]*flex-direction: column;/);
    expect(css).toMatch(/\n\.queued-why \{[^}]*color: var\(--text-3\);/);
  });

  it('names its two keys Send again and Discard, on the same two calls', () => {
    expect(row).toMatch(/aria-label=\{acts\.send\}/);
    expect(row).toMatch(/aria-label=\{acts\.remove\}/);
    expect(row).toMatch(/conn\.call\('queue\.sendNow', \{ sessionId: sid, id: q\.id \}\)/);
    expect(row).toMatch(/conn\.call\('queue\.remove', \{ sessionId: sid, id: q\.id \}\)/);
  });
});
