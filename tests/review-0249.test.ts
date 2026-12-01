/**
 * The review of 0.2.47 to 0.2.49 (scratch/ux50a/findings.md), the bridge's part:
 * a message sent while "Bring the whole conversation" runs goes out when it is over (it was left in
 * the queue with nothing to send it), and "Continue with <model>" on the limit card leaves the chat's
 * model as it was when the continuation is refused. The Demo agent; temporary folders only.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { NoticeItem, TimelineItem, ToolItem } from '@shared/protocol';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';
import type { ProviderContext } from '../server/providers/types';
import type { SessionRuntime } from '../server/core/runtime';

const temps: string[] = [];
const apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose();
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const temp = (name: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), name));
  temps.push(dir);
  return dir;
};
async function until(pred: () => boolean, what: string, ms = 6000) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** The Demo agent whose copy of a conversation takes as long as the test lets it. */
class SlowCopyDemo extends DemoProvider {
  constructor(ctx: ProviderContext, private gate: { wait?: Promise<void>; copies: number }) {
    super(ctx, { speed: 0 });
  }
  override async adoptConversation(): Promise<boolean> {
    this.gate.copies++;
    await this.gate.wait;
    return true;
  }
}

function start() {
  const gate: { wait?: Promise<void>; copies: number } = { copies: 0 };
  const home = temp('sable-rev49-');
  const app = new App({ home, providers: [(ctx) => new SlowCopyDemo(ctx, gate)], quiet: true, userHome: temp('sable-rev49-user-') });
  apps.push(app);
  return { app, home, gate };
}

async function demoAccount(app: App, label: string, profile: 'cap' | 'light' | 'modelcap') {
  const { account } = await app.call('account.add', { provider: 'demo', label });
  writeFileSync(path.join(account.dir!, 'demo-auth.json'), JSON.stringify({ email: `${label.toLowerCase()}@example.invalid`, plan: 'Max', limits: profile }));
  await app.call('auth.refresh', { provider: 'demo', accountId: account.id });
  await app.call('provider.limits', { provider: 'demo', accountId: account.id });
  return account;
}

const notices = (items: TimelineItem[]) => items.filter((i): i is NoticeItem => i.type === 'notice');
const card = (rt: SessionRuntime) => notices(rt.items).find((n) => n.limit?.provider);

describe('bring the whole conversation', { timeout: 20_000 }, () => {
  it('sends a message that arrived while the conversation was copied', async () => {
    const { app, home, gate } = start();
    const studio = await demoAccount(app, 'Studio', 'cap');
    const work = await demoAccount(app, 'Work', 'light');
    const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'p'), accountId: studio.id });
    const rt = app.runtime(snap.session.id);
    rt.update({ providerSessionId: 'conv-2', usage: { ...rt.meta.usage, contextTokens: 600_000, contextWindow: 1_000_000 } });
    rt.add({ type: 'user', text: 'port the importer', state: 'sent' });
    rt.add({ type: 'text', text: 'Working on it.', streaming: false });
    const res = await app.call('session.switchAccount', { sessionId: rt.id, accountId: work.id });
    expect(res.carried).toBe('summary');

    // The copy takes a while (a long conversation): the person writes on meanwhile.
    let open!: () => void;
    gate.wait = new Promise<void>((r) => (open = r));
    const copies = gate.copies;
    const bring = app.call('session.switchAccount', { sessionId: rt.id, accountId: work.id, context: 'whole' });
    await until(() => gate.copies > copies, 'the copy to start');
    const sent = await app.call('session.send', { sessionId: rt.id, text: 'hi' });
    expect(sent.queued).toBe(true);
    expect(rt.queue.map((q) => q.text)).toEqual(['hi']);
    open();
    expect(await bring).toEqual({ ok: true, carried: 'conversation' });
    expect(rt.meta.moving).toBeFalsy();
    // It goes out on the conversation that was brought, by itself.
    await until(() => !rt.queue.length && rt.items.some((i) => i.type === 'user' && i.text.startsWith('hi')), `the queued message to go (queue ${rt.queue.length}, ${rt.meta.status})`, 3000);
  });
});

describe('continue with another model from the limit card', { timeout: 20_000 }, () => {
  it('keeps the chat’s model when the continuation is refused', async () => {
    const { app, home } = start();
    const held = await demoAccount(app, 'Studio', 'modelcap');
    const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'p'), accountId: held.id, model: 'demo-large' });
    const rt = app.runtime(snap.session.id);
    await app.call('session.send', { sessionId: rt.id, text: 'hi' });
    await until(() => !!card(rt)?.limit?.provider && !rt.turnActive, 'the limit card');
    // A sub-agent still works in the background: nothing carries on beside it.
    rt.add<ToolItem>({ type: 'tool', name: 'Agent', kind: 'agent', title: 'Survey the parsers', status: 'done', detail: { description: 'Survey the parsers' }, result: { agent: { taskId: 't1', background: 'running' } } });
    await expect(app.call('session.switchAccount', { sessionId: rt.id, accountId: held.id, retry: true, refusalId: card(rt)!.id, model: 'demo-fast' })).rejects.toThrow(/Background work/);
    // Nothing went on, so nothing changed: the chat is on the model it was, and the card still stands.
    expect(rt.meta.model).toBe('demo-large');
    expect(card(rt)!.limit!.continuedWith).toBeUndefined();
  });
});
