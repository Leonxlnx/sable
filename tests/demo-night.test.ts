/**
 * The Demo's night (3 Dec, the owner: "the chat stops after a couple of reports", "after an automatic
 * switch it does not carry on"): `night` hands out tracked jobs two at a time and every report wakes
 * the chat, whose reply starts the next job, with no message of the person's after the first. And
 * `demo.capNow`: a Demo account reaches its 5-hour limit in the middle of a turn, so the chat's next
 * step is refused, Sable moves it to the next account and it carries on by itself.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NoticeItem, TextItem, ToolItem } from '@shared/protocol';
import { App } from '../server/app';
import type { ProcessProbe } from '../server/core/track';
import { DemoProvider } from '../server/providers/demo';
import { pickScenario } from '../server/providers/demo-scenarios';
import { RESUME_LOST, RESUME_SUMMARY_TRAILER, RESUME_UNDER_ANOTHER, lostTasksNote, resumeBackgroundNote, stripWrappers } from '@shared/synthetic';

const cleanups: (() => Promise<void> | void)[] = [];
let speed: string | undefined;
beforeEach(() => {
  // The night's processes are real: at speed 0 each sleeps 6 s and ends by itself.
  speed = process.env.SABLE_DEMO_SPEED;
  process.env.SABLE_DEMO_SPEED = '0';
});
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  if (speed === undefined) delete process.env.SABLE_DEMO_SPEED;
  else process.env.SABLE_DEMO_SPEED = speed;
});
const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));
async function until(pred: () => boolean, what: string, ms = 8000) {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await wait(10);
  }
}
function temp(prefix: string) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return dir;
}

/** Processes the test ends by hand: every id lives until it is put in `gone`. */
function table() {
  const gone = new Set<number>();
  const probe: ProcessProbe = { alive: (pid) => !gone.has(pid), bornAll: async (pids) => new Map(pids.filter((p) => !gone.has(p)).map((p) => [p, 'b'])) };
  return { probe, gone };
}

function start(demoSpeed: number, probe: ProcessProbe) {
  const home = temp('sable-night-');
  const app = new App({ home, providers: [(ctx) => new DemoProvider(ctx, { speed: demoSpeed })], quiet: true, userHome: path.join(home, 'user'), trackProbe: probe });
  cleanups.push(() => app.dispose());
  return { app, home };
}

const tracker = (app: App) => (app as unknown as { tracker: { tick(): Promise<void> } }).tracker;
const said = (items: readonly { type: string }[]) => items.filter((i): i is TextItem => i.type === 'text').map((i) => i.text);
const jobs = (items: readonly { type: string }[]) => items.filter((i): i is ToolItem => i.type === 'tool' && !!(i as ToolItem).tracked);

describe('the Demo picks its night and its carry-ons', () => {
  it('a night by its word, a report by its head, a carry-on by its head', () => {
    expect(pickScenario('run the night', 'default', 0).id).toBe('night');
    expect(pickScenario('A background sub-agent reported.', 'default', 0).id).toBe('reported');
    expect(pickScenario(RESUME_UNDER_ANOTHER, 'default', 0).id).toBe('carryOn');
    // As the Demo reads a message: its notes for the agent taken off first.
    expect(pickScenario(stripWrappers(`${RESUME_LOST}${lostTasksNote(['Watch the tests'])}`), 'default', 0).id).toBe('carryOn');
    expect(pickScenario(`${RESUME_LOST}${lostTasksNote(['Watch the tests'])}`, 'default', 0).id).toBe('carryOn');
  });
});

describe('a night on its own', () => {
  it('eight reports in a row each wake the chat and get a reply that starts the next job; nobody writes after the first message', { timeout: 60_000 }, async () => {
    const t = table();
    const { app, home } = start(0, t.probe);
    const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'proj'), mode: 'bypassPermissions' });
    const rt = app.runtime(snap.session.id);
    await app.call('session.send', { sessionId: rt.id, text: 'run the night' });
    await until(() => rt.meta.status === 'idle' && jobs(rt.items).length === 2, 'the first two jobs');
    expect(rt.meta.tracked).toBe(2);

    const replies: string[] = [];
    for (let job = 1; job <= 8; job++) {
      const row = jobs(rt.items).find((r) => r.title.startsWith(`Night job ${job} of 8`));
      expect(row, `job ${job} was started`).toBeTruthy();
      const before = said(rt.items).length;
      t.gone.add(row!.tracked!.pid);
      await tracker(app).tick();
      await until(() => rt.get<ToolItem>(row!.id)?.delegateReport === 'delivered', `report ${job} delivered`);
      await until(() => rt.meta.status === 'idle' && said(rt.items).length > before, `reply ${job}`);
      replies.push(said(rt.items).slice(before).join(' '));
    }
    expect(replies[0]).toBe('Night job 1 of 8 reported: done, the tests pass. Starting job 3.');
    expect(replies[5]).toBe('Night job 6 of 8 reported: done, the tests pass. Starting job 8.');
    expect(replies[7]).toBe('Night job 8 of 8 reported: done, the tests pass. That was the last of the 8 jobs.');
    expect(jobs(rt.items)).toHaveLength(8);
    expect(rt.meta.tracked).toBe(0);
    // The person's first message is the only card of theirs; no "Reports wait" line.
    expect(rt.items.filter((i) => i.type === 'user')).toHaveLength(1);
    expect(rt.items.some((i) => i.type === 'notice' && /Reports wait/.test(i.text))).toBe(false);
  });
});

describe('a limit reached mid-turn (demo.capNow)', () => {
  it('refuses the next step, moves the chat to the next account and carries on by itself, naming the watcher it lost', { timeout: 60_000 }, async () => {
    const t = table();
    const { app, home } = start(0.05, t.probe);
    await app.call('app.setSettings', { patch: { continueAtLimit: true } });
    const add = async (label: string) => {
      const { account } = await app.call('account.add', { provider: 'demo', label });
      writeFileSync(path.join(account.dir!, 'demo-auth.json'), JSON.stringify({ email: `${label.toLowerCase()}@example.dev`, plan: 'Max', limits: 'light' }));
      await app.call('auth.refresh', { provider: 'demo', accountId: account.id });
      return account;
    };
    const work = await add('Work');
    const lab = await add('Lab');
    const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'proj'), mode: 'bypassPermissions', accountId: work.id });
    const rt = app.runtime(snap.session.id);
    await app.call('session.send', { sessionId: rt.id, text: 'run the night, watch the tests' });
    await until(() => jobs(rt.items).length === 2, 'the jobs are tracked');
    expect(rt.meta.status).toBe('running');
    expect(await app.call('demo.capNow', { accountId: work.id })).toEqual({ ok: true });

    await until(() => rt.items.some((i) => i.type === 'notice' && !!(i as NoticeItem).limit), 'the limit card');
    await until(() => rt.meta.accountId === lab.id, 'moved to Lab', 20_000);
    await until(() => rt.meta.status === 'idle' && said(rt.items).some((x) => x.startsWith('Carrying on here')), 'the carry-on', 20_000);
    const card = rt.items.find((i): i is NoticeItem => i.type === 'notice' && !!i.limit)!;
    expect(card.limit?.continuedWith).toBeTruthy();
    expect(said(rt.items).find((x) => x.startsWith('Carrying on here'))).toMatch(/Watch the tests/);
    expect(rt.items.filter((i) => i.type === 'user')).toHaveLength(1);

    // The night goes on under Lab: the next report wakes the chat there.
    const before = said(rt.items).length;
    const first = jobs(rt.items).find((r) => r.title.startsWith('Night job 1 of 8'))!;
    t.gone.add(first.tracked!.pid);
    await tracker(app).tick();
    await until(() => rt.meta.status === 'idle' && said(rt.items).length > before && said(rt.items).at(-1)!.includes('Starting job 3'), 'the report after the move', 20_000);
    expect(rt.meta.accountId).toBe(lab.id);
  });

  it('a report that wakes a chat whose account filled at rest is refused, moves the chat and travels with the carry-on', { timeout: 60_000 }, async () => {
    const t = table();
    const { app, home } = start(0, t.probe);
    await app.call('app.setSettings', { patch: { continueAtLimit: true } });
    const add = async (label: string) => {
      const { account } = await app.call('account.add', { provider: 'demo', label });
      writeFileSync(path.join(account.dir!, 'demo-auth.json'), JSON.stringify({ email: `${label.toLowerCase()}@example.dev`, plan: 'Max', limits: 'light' }));
      await app.call('auth.refresh', { provider: 'demo', accountId: account.id });
      return account;
    };
    const team = await add('Team');
    await add('Lab');
    const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'proj'), mode: 'bypassPermissions', accountId: team.id });
    const rt = app.runtime(snap.session.id);
    await app.call('session.send', { sessionId: rt.id, text: 'run the night 4' });
    await until(() => rt.meta.status === 'idle' && jobs(rt.items).length === 2, 'the first two jobs');
    expect(await app.call('demo.capNow', { accountId: team.id })).toEqual({ ok: true });
    const first = jobs(rt.items).find((r) => r.title.startsWith('Night job 1 of 4'))!;
    t.gone.add(first.tracked!.pid);
    await tracker(app).tick();
    await until(() => rt.items.some((i) => i.type === 'notice' && !!(i as NoticeItem).limit), 'the limit card', 10_000);
    await until(() => rt.meta.accountId !== team.id && rt.meta.status === 'idle' && said(rt.items).some((x) => x.includes('Night job 1 of 4 reported')), 'the carry-on with the report', 20_000);
    expect(rt.items.filter((i) => i.type === 'user')).toHaveLength(1);
  });
});

describe('a reset account after capNow elsewhere', () => {
  it('runs its turns: a capNow on one account never refuses the steps of an account that was reset', { timeout: 30_000 }, async () => {
    const t = table();
    const { app, home } = start(0, t.probe);
    const add = async (label: string, limits: string) => {
      const { account } = await app.call('account.add', { provider: 'demo', label });
      writeFileSync(path.join(account.dir!, 'demo-auth.json'), JSON.stringify({ email: `${label.toLowerCase()}@example.dev`, plan: 'Max', limits }));
      await app.call('auth.refresh', { provider: 'demo', accountId: account.id });
      return account;
    };
    const full = await add('Full', 'cap');
    const other = await add('Other', 'light');
    expect(await app.call('provider.useReset', { provider: 'demo', accountId: full.id, key: 'k1' })).toEqual({ outcome: 'reset' });
    expect(await app.call('demo.capNow', { accountId: other.id })).toEqual({ ok: true });
    const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'proj'), mode: 'bypassPermissions', accountId: full.id });
    const rt = app.runtime(snap.session.id);
    await app.call('session.send', { sessionId: rt.id, text: 'refactor the session module' });
    await until(() => rt.meta.status === 'idle' && said(rt.items).length > 0, 'the answer', 20_000);
    expect(rt.items.some((i) => i.type === 'notice' && !!(i as NoticeItem).limit)).toBe(false);
    expect(rt.items.some((i) => i.type === 'tool')).toBe(true);
  });
});

describe("the night's reply reads only the reports", () => {
  it('a carry-on whose summary quotes earlier job titles names no job that has not reported', async () => {
    const t = table();
    const { app, home } = start(0, t.probe);
    const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'proj'), mode: 'bypassPermissions' });
    const rt = app.runtime(snap.session.id);
    await app.call('session.send', { sessionId: rt.id, text: `${RESUME_UNDER_ANOTHER}\n\nEarlier: Night job 1 of 4: Codex sweeps the auth tests started.` });
    await until(() => rt.meta.status === 'idle' && said(rt.items).length > 0, 'the reply');
    expect(said(rt.items).at(-1)).toBe('Carrying on here from where the last turn stopped.');
  });

  it("a carry-on from a summary (the person's words again with Sable's trailer) carries on and does not start the night over", async () => {
    const t = table();
    const { app, home } = start(0, t.probe);
    const snap = await app.call('session.create', { provider: 'demo', cwd: path.join(home, 'proj'), mode: 'bypassPermissions' });
    const rt = app.runtime(snap.session.id);
    await app.call('session.send', { sessionId: rt.id, text: `run the night 6${RESUME_SUMMARY_TRAILER}${resumeBackgroundNote(['Watch the tests'])}` });
    await until(() => rt.meta.status === 'idle' && said(rt.items).length > 0, 'the reply');
    expect(said(rt.items).at(-1)).toBe('Carrying on here. The switch took Watch the tests with it; I will check what it left before starting it again.');
    expect(jobs(rt.items)).toHaveLength(0);
  });
});
