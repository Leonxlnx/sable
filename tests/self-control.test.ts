/**
 * Sable's own tools for a chat's agent (`server/providers/self-tool.ts`, run by `server/core/self-control.ts`),
 * against the real App with the Demo agent: every change goes through the bridge method the window calls and
 * its event reaches subscribers; what needs the person asks on Sable's card; the refusals, the bounds, the
 * privacy of what is read; Claude Code's and Codex's wiring; the setting off.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, SELF_CONTROL_PROMPT, SELF_READ_PROMPT, type BridgeEvent, type PermissionRequest, type ToolItem, type UserItem } from '@shared/protocol';
import { App } from '../server/app';
import type { SessionRuntime } from '../server/core/runtime';
import { INTERRUPT_CHOICES, TURN_CAPS } from '../server/core/self-control';
import { ClaudeProvider } from '../server/providers/claude';
import { CodexProvider } from '../server/providers/codex';
import { DemoProvider } from '../server/providers/demo';
import { pickScenario } from '../server/providers/demo-scenarios';
import { SELF_DESCRIPTIONS, SELF_INPUT_SCHEMAS, SELF_NAMESPACE, SELF_TOOLS, selfCallOf, selfToolId, selfToolOf, type SelfTool } from '../server/providers/self-tool';
import type { ProviderContext } from '../server/providers/types';
import { STEER_AFTER } from '../src/features/timeline/steer-wait';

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
async function until(pred: () => boolean, what: string, ms = 5000) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

let ctxOf: ProviderContext | undefined;
class Spy extends DemoProvider {
  constructor(ctx: ProviderContext) {
    super(ctx, { speed: 0 });
    if (!ctx.account) ctxOf = ctx;
  }
}

async function start() {
  const home = temp('sable-self-');
  const app = new App({ home, providers: [(ctx) => new Spy(ctx)], quiet: true, userHome: temp('sable-self-user-') });
  apps.push(app);
  const events: BridgeEvent[] = [];
  app.subscribe((e) => events.push(e));
  // The projects live outside Sable's data folder, as a person's do: no answer may name that folder.
  const folder = path.join(temp('sable-self-work-'), 'proj');
  mkdirSync(folder, { recursive: true });
  await app.call('project.add', { path: folder });
  const chat = async (title: string, mode = 'default') => app.runtime((await app.call('session.create', { provider: 'demo', cwd: folder, title, mode })).session.id);
  const rt = await chat('This chat');
  /** One call as the agent makes it: its own step in the chat, then the bridge's run. */
  const run = async (tool: SelfTool, args: Record<string, unknown>, on: SessionRuntime = rt, extra: Partial<ToolItem> = {}) => {
    const step = on.add<ToolItem>({ type: 'tool', name: selfToolId(tool), kind: 'other', title: tool, status: 'running', detail: {}, input: args, ...extra });
    const r = await ctxOf!.selfControl!(on, tool, args, step.id);
    return { ...r, step: on.get<ToolItem>(step.id)! };
  };
  /** The next permission the bridge asks, answered. */
  const answer = (optionId: 'allow' | 'deny', message?: string) => {
    const seen = new Set(events.filter((e) => e.type === 'permission.added').map((e) => (e as { request: PermissionRequest }).request.id));
    let asked: PermissionRequest | undefined;
    const off = app.subscribe((e) => {
      if (e.type !== 'permission.added' || seen.has(e.request.id)) return;
      asked = e.request;
      setImmediate(() => void app.call('permission.respond', { sessionId: e.request.sessionId, requestId: e.request.id, optionId, ...(message ? { message } : {}) }));
    });
    return { asked: () => asked, off };
  };
  return { app, home, folder, events, rt, chat, run, answer };
}

async function demoAccount(app: App, label: string, limits = 'calm') {
  const { account } = await app.call('account.add', { provider: 'demo', label });
  writeFileSync(path.join(account.dir!, 'demo-auth.json'), JSON.stringify({ email: 'someone@example.dev', plan: 'Max', limits }));
  await app.call('auth.refresh', { provider: 'demo', accountId: account.id });
  await app.call('provider.limits', { provider: 'demo', accountId: account.id });
  return account;
}

describe('sable_read', () => {
  it('tells this chat, the sidebar, the accounts and the settings, never another chat\'s words or an email', async () => {
    const { app, rt, chat, run } = await start();
    const other = await chat('Other chat', 'bypassPermissions');
    await app.call('session.send', { sessionId: other.id, text: 'zebra-secret words of the other chat' });
    await until(() => other.meta.status === 'idle' && other.items.some((i) => i.type === 'text'), 'the other chat answered', 15_000);
    await demoAccount(app, 'someone@example.dev');
    await demoAccount(app, 'Work');

    const me = await run('sable_read', {});
    expect(me.ok).toBe(true);
    expect(me.text).toContain(`This chat: "This chat" (id ${rt.id})`);
    expect(me.text).toMatch(/Agent: Demo\. Model: .+\. Effort: .+\. Speed: standard\. Mode: .+/);
    expect(me.text).toContain('Capabilities: Browser tab on');

    const chats = await run('sable_read', { about: 'chats' });
    expect(chats.text).toContain(`- ${other.id} "Other chat" · Demo`);
    expect(chats.text).toContain('Sidebar, top entries in order');
    expect(chats.text).not.toContain('zebra-secret');

    const accounts = await run('sable_read', { about: 'accounts' });
    expect(accounts.text).toMatch(/- Work \(id [0-9a-f]+\), Max/);
    expect(accounts.text).toMatch(/- Account \d \(id /);
    expect(accounts.text).toContain('[this chat, new chats start here]');
    for (const r of [me, chats, accounts, await run('sable_read', { about: 'settings' })]) {
      expect(r.text).not.toMatch(/@|token|password/i);
      expect(r.text).not.toContain(app.store.dir);
    }
    const settings = await run('sable_read', { about: 'settings' });
    expect(settings.text).toContain('- notifications: true (true or false)');
    expect(settings.text).toContain('Presets: Quiet, Streaks, Corner');
    // Another chat's state by its id: its title and state, nothing it says.
    const one = await run('sable_read', { chat: other.id });
    expect(one.text).toContain('Chat: "Other chat"');
    expect(one.text).not.toContain('zebra-secret');
    expect((await run('sable_read', { chat: 'nope' })).text).toContain('No chat has that id');
  });

  it('pages the sidebar and finds chats by title', async () => {
    const { chat, run } = await start();
    for (let i = 0; i < 45; i++) await chat(`Chat number ${i}`);
    const first = await run('sable_read', { about: 'chats' });
    expect(first.text).toContain('Chats 1 to 40 of 46');
    expect(first.text).toContain('More: offset 40.');
    const next = await run('sable_read', { about: 'chats', offset: 40 });
    expect(next.text).toContain('Chats 41 to 46 of 46');
    const found = await run('sable_read', { about: 'chats', query: 'number 17' });
    expect(found.text).toContain('"Chat number 17"');
    expect(found.text).toContain('Chats 1 to 1 of 1');
  });
});

describe('sable_chats', () => {
  it('pins through session.update, says so on the step, and the step\'s Undo puts it back once', async () => {
    const { app, events, chat, run } = await start();
    const a = await chat('Alpha');
    const b = await chat('Beta');
    const r = await run('sable_chats', { action: 'pin', chats: [a.id, b.id] });
    expect(r.ok).toBe(true);
    expect(a.meta.pinned && b.meta.pinned).toBe(true);
    expect(events.some((e) => e.type === 'session.updated' && e.id === a.id && e.patch.pinned === true)).toBe(true);
    expect(r.step.self).toMatchObject({ change: 'Pinned 2 chats', icon: 'pin' });
    expect(r.text).toContain('Undo');

    // A window cannot undo a step by naming another chat: the step is looked up in the chat named.
    expect(await app.call('self.undo', { sessionId: a.id, itemId: r.step.id })).toMatchObject({ ok: false });
    expect(a.meta.pinned).toBe(true);
  });

  it('undoes a pin, a rename, an archive and a mute from the step', async () => {
    const { app, rt, chat, run } = await start();
    const a = await chat('Alpha');
    const pin = await run('sable_chats', { action: 'pin', chats: [a.id] });
    expect(pin.step.self?.change).toBe('Pinned "Alpha"');
    expect(await app.call('self.undo', { sessionId: rt.id, itemId: pin.step.id })).toEqual({ ok: true });
    expect(a.meta.pinned).toBe(false);
    expect(rt.get<ToolItem>(pin.step.id)?.self?.undone).toBe(true);
    expect((await app.call('self.undo', { sessionId: rt.id, itemId: pin.step.id })).ok).toBe(false);

    const rename = await run('sable_chats', { action: 'rename', chat: a.id, title: '  Renamed\nnow  ' });
    expect(a.meta.title).toBe('Renamed now');
    expect(rename.step.self?.change).toBe('Renamed "Alpha" to "Renamed now"');
    await app.call('self.undo', { sessionId: rt.id, itemId: rename.step.id });
    expect(a.meta.title).toBe('Alpha');

    await run('sable_chats', { action: 'archive', chats: [a.id] });
    expect(a.meta.archived).toBe(true);
    const unarchive = await run('sable_chats', { action: 'unarchive', chats: [a.id] });
    expect(a.meta.archived).toBe(false);
    expect(unarchive.step.self?.change).toBe('Unarchived "Alpha"');
    await run('sable_chats', { action: 'mute', chats: [a.id] });
    expect(a.meta.muted).toBe(true);
    await run('sable_chats', { action: 'unread', chats: [a.id] });
    expect(a.meta.unread).toBe(true);
    // Nothing to change: no step mark, no undo.
    const again = await run('sable_chats', { action: 'mute', chats: [a.id] });
    expect(again.ok).toBe(true);
    expect(again.step.self).toBeUndefined();
  });

  it('makes a project, moves a folder into it, orders the sidebar, and puts the arrangement back', async () => {
    const { app, home, rt, folder, run } = await start();
    const second = path.join(path.dirname(folder), 'site');
    mkdirSync(second);
    await app.call('project.add', { path: second });
    const made = await run('sable_chats', { action: 'new_project', name: 'Release work', folders: [folder] });
    expect(made.ok).toBe(true);
    const g = app.store.state.groups!.find((x) => x.name === 'Release work')!;
    expect(app.store.state.projects.find((p) => p.path === folder)?.group).toBe(g.id);
    const moved = await run('sable_chats', { action: 'move_folder', folder: second, project: g.id });
    expect(moved.step.self?.change).toBe('Moved "site" into "Release work"');
    expect(app.store.state.projects.find((p) => p.path === second)?.group).toBe(g.id);
    await app.call('self.undo', { sessionId: rt.id, itemId: moved.step.id });
    expect(app.store.state.projects.find((p) => p.path === second)?.group).toBeUndefined();
    await app.call('self.undo', { sessionId: rt.id, itemId: made.step.id });
    expect(app.store.state.groups?.some((x) => x.id === g.id)).toBe(false);
    // A folder the sidebar does not show is never made a project by the back door.
    const before = app.store.state.projects.length;
    expect((await run('sable_chats', { action: 'move_folder', folder: path.join(home, 'nowhere'), project: 'none' })).ok).toBe(false);
    expect((await run('sable_chats', { action: 'new_project', name: 'X', folders: ['C:/Windows'] })).ok).toBe(false);
    expect(app.store.state.projects.length).toBe(before);
    const ordered = await run('sable_chats', { action: 'order', order: [second, folder] });
    expect(ordered.ok).toBe(true);
    const top = app.store.state.projects.filter((p) => !p.group).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((p) => p.path);
    expect(top.slice(0, 2)).toEqual([second, folder]);
  });

  it('starts chats only after the person allows it, with the request whole, and sends their first message by the send path', async () => {
    const { app, rt, events, run, answer } = await start();
    const asked = answer('allow');
    const r = await run('sable_chats', { action: 'new', starts: [
      { agent: 'demo', folder: 'none', title: 'Release notes', message: 'Draft the release notes.\nPlain words.' },
      { agent: 'demo', folder: 'none', title: 'Links', message: 'Check the links.' },
    ] });
    asked.off();
    expect(r.ok).toBe(true);
    const req = asked.asked()!;
    expect(req.title).toBe('Start 2 chats');
    expect(req.options.map((o) => o.label)).toEqual(['Start 2 chats', 'Deny']);
    expect(req.detail.selfAsk?.lines.map((l) => l.text)).toEqual(['Draft the release notes.\nPlain words.', 'Check the links.']);
    expect(req.description).toContain('Draft the release notes.\nPlain words.');
    const made = events.flatMap((e) => (e.type === 'session.added' ? [e.session] : [])).filter((s) => s.title === 'Release notes' || s.title === 'Links');
    expect(made).toHaveLength(2);
    for (const s of made) {
      const other = app.runtime(s.id);
      expect(s.chat).toBe(true);
      await until(() => other.items.some((i) => i.type === 'user'), 'the first message');
      expect((other.items.find((i) => i.type === 'user') as UserItem).text).toMatch(/^(Draft the release notes|Check the links)/);
    }
    expect(r.step.self?.change).toBe('Started 2 chats');
    expect(rt.meta.mode).toBe('default');
  });

  it('starts nothing when the person declines, and holds the per-turn caps', async () => {
    const { rt, events, chat, run, answer } = await start();
    const no = answer('deny', 'not now');
    const r = await run('sable_chats', { action: 'new', agent: 'demo', folder: 'none', title: 'Nope', message: 'go' });
    no.off();
    expect(r.ok).toBe(false);
    expect(r.text).toContain('They said: not now');
    expect(events.some((e) => e.type === 'session.added' && e.session.title === 'Nope')).toBe(false);
    // Bypass answers at once (as every ask in it is); the caps hold whatever the mode.
    rt.update({ mode: 'bypassPermissions' });
    rt.beginTurn();
    const four = await run('sable_chats', { action: 'new', starts: [1, 2, 3, 4].map((i) => ({ agent: 'demo', folder: 'none', title: `C${i}`, message: 'x' })) });
    expect(four.ok).toBe(false);
    for (let i = 0; i < TURN_CAPS.started; i++) expect((await run('sable_chats', { action: 'new', agent: 'demo', folder: 'none', title: `S${i}` })).ok).toBe(true);
    expect((await run('sable_chats', { action: 'new', agent: 'demo', folder: 'none', title: 'Too many' })).text).toContain('At most 3 chats');
    const other = await chat('Target');
    for (let i = 0; i < TURN_CAPS.sent; i++) expect((await run('sable_chats', { action: 'send', chat: other.id, message: `m${i}` })).ok).toBe(true);
    expect((await run('sable_chats', { action: 'send', chat: other.id, message: 'one more' })).text).toContain('At most 5 messages');
    // A new turn counts from nothing.
    rt.endTurn();
    await new Promise((r) => setTimeout(r, 5));
    rt.beginTurn();
    expect((await run('sable_chats', { action: 'new', agent: 'demo', folder: 'none', title: 'Next turn' })).ok).toBe(true);
    rt.endTurn();
  });

  it('sends a message to another chat by its normal send path, after the person allows it', async () => {
    const { app, rt, chat, run, answer } = await start();
    const other = await chat('Target');
    const yes = answer('allow');
    const r = await run('sable_chats', { action: 'send', chat: other.id, message: 'Please rebase on main.' });
    yes.off();
    expect(r.ok).toBe(true);
    expect(yes.asked()?.detail.selfAsk?.lines[0].text).toBe('Please rebase on main.');
    await until(() => other.items.some((i) => i.type === 'user' && i.text === 'Please rebase on main.'), 'the message in the other chat');
    expect(r.step.self).toMatchObject({ change: 'Sent a message to "Target"', icon: 'send', chat: other.id });
    expect((await run('sable_chats', { action: 'send', chat: rt.id, message: 'me' })).ok).toBe(false);
    void app;
  });

  it('refuses a mode that never asks, unknown chats and actions, and anything unbounded', async () => {
    const { app, rt, run } = await start();
    const danger = await run('sable_chats', { action: 'new', agent: 'demo', folder: 'none', mode: 'bypassPermissions', message: 'x' });
    expect(danger.ok).toBe(false);
    expect(danger.text).toContain('never starts in a mode that never asks');
    expect((await run('sable_chats', { action: 'delete', chats: [rt.id] })).text).toContain('Unknown action');
    expect((await run('sable_chats', { action: 'pin', chats: ['nope'] })).ok).toBe(false);
    expect((await run('sable_chats', { action: 'pin', chats: Array.from({ length: 51 }, (_, i) => `c${i}`) })).text).toContain('At most 50');
    expect((await run('sable_chats', { action: 'send', chat: rt.id, message: 'x'.repeat(20_001) })).ok).toBe(false);
    expect((await run('sable_chats', { action: 'new', agent: 'demo', folder: 'C:/somewhere/else' })).text).toContain('is not a folder in the sidebar');
    const long = await run('sable_chats', { action: 'rename', chat: rt.id, title: 'y'.repeat(500) });
    expect(rt.meta.title.length).toBeLessThanOrEqual(80);
    expect(long.ok).toBe(true);
    void app;
  });
});

describe('sable_accounts', () => {
  it('moves a chat by the move path once the person allows it, this chat after its turn', async () => {
    const { app, rt, chat, run, answer } = await start();
    const work = await demoAccount(app, 'Work');
    const other = await chat('Resting chat');
    const yes = answer('allow');
    const r = await run('sable_accounts', { action: 'move', chat: other.id, account: 'Work' });
    expect(r.ok).toBe(true);
    expect(yes.asked()?.title).toBe('Move "Resting chat" to Work');
    await until(() => other.meta.accountId === work.id, 'the move');
    expect(r.step.self?.change).toBe('Moved "Resting chat" to Work');
    // This chat is the one at work: it moves when its turn is over, as a pick in the account menu does.
    const self = await run('sable_accounts', { action: 'move', account: work.id });
    yes.off();
    expect(self.ok).toBe(true);
    expect(rt.meta.switchDue).toEqual({ kind: 'account', accountId: work.id });
    expect((await run('sable_accounts', { action: 'move', account: 'Nobody' })).ok).toBe(false);
  });

  it('sets where new chats start, with an Undo', async () => {
    const { app, rt, run } = await start();
    const work = await demoAccount(app, 'Work');
    const r = await run('sable_accounts', { action: 'default', agent: 'demo', account: 'Work' });
    expect(app.store.state.settings.defaultAccounts?.demo).toBe(work.id);
    expect(r.step.self?.change).toBe('New Demo chats start on Work');
    await app.call('self.undo', { sessionId: rt.id, itemId: r.step.id });
    expect(app.store.state.settings.defaultAccounts?.demo).toBeUndefined();
  });
});

describe('sable_app', () => {
  it('changes the backdrop through the settings path, normalized, with an Undo', async () => {
    const { app, rt, events, run } = await start();
    const before = app.store.state.settings.backdropConfig;
    const r = await run('sable_app', { action: 'backdrop', backdrop: { preset: 'corner', speed: 500 } });
    expect(r.ok).toBe(true);
    const now = app.store.state.settings.backdropConfig;
    expect(now.pattern).toBe('aurora');
    expect(now.speed).toBe(100);
    expect(events.some((e) => e.type === 'settings.updated' && e.settings.backdropConfig.speed === 100)).toBe(true);
    expect(r.step.self?.change).toBe('Backdrop: Corner, speed 100');
    await app.call('self.undo', { sessionId: rt.id, itemId: r.step.id });
    expect(app.store.state.settings.backdropConfig).toEqual(before);
    expect((await run('sable_app', { action: 'backdrop', backdrop: { preset: 'Dusk' } })).text).toContain('No preset "Dusk"');
  });

  it('changes the allowed settings only, and never custom styles, modes or this switch', async () => {
    const { app, rt, run } = await start();
    const off = await run('sable_app', { action: 'setting', setting: 'notifications', value: 'off' });
    expect(off.ok).toBe(true);
    expect(app.store.state.settings.notifyOnDone).toBe(false);
    await app.call('self.undo', { sessionId: rt.id, itemId: off.step.id });
    expect(app.store.state.settings.notifyOnDone).toBe(true);
    await run('sable_app', { action: 'setting', setting: 'interrupt_waiting', value: '2m' });
    expect(app.store.state.settings.steerAfterMs).toBe(120_000);
    await run('sable_app', { action: 'setting', setting: 'browser_tab', agent: 'demo', value: false });
    expect(app.store.state.settings.sessionOptions?.demo?.browserTab).toBe(false);
    for (const setting of ['customStyles', 'selfControl', 'creditsAtLimit', 'mode']) {
      const r = await run('sable_app', { action: 'setting', setting, value: false });
      expect(r.ok).toBe(false);
    }
    expect(app.store.state.settings.selfControl).toBeUndefined();
    expect(app.store.state.settings.customStyles).toBeUndefined();
  });

  it('sets this chat\'s model and effort as a person\'s change, and refuses another agent\'s model', async () => {
    const { rt, run } = await start();
    await until(() => !!rt.caps?.models.length, 'the Demo models');
    const other = rt.caps!.models.find((m) => m.id !== rt.meta.model && m.efforts?.length)!;
    const r = await run('sable_app', { action: 'model', model: other.id, effort: other.efforts![0] });
    expect(r.ok).toBe(true);
    expect(rt.meta.model).toBe(other.id);
    expect(rt.meta.effort).toBe(other.efforts![0]);
    expect((await run('sable_app', { action: 'model', model: 'gpt-5-codex' })).ok).toBe(false);
  });

  it('asks the window to show a side panel tab or a Settings page', async () => {
    const { rt, events, run } = await start();
    await run('sable_app', { action: 'show', panel: 'browser' });
    expect(events).toContainEqual({ type: 'app.show', show: { kind: 'panel', sessionId: rt.id, tab: 'browser' } });
    await run('sable_app', { action: 'show', settings: 'appearance' });
    expect(events).toContainEqual({ type: 'app.show', show: { kind: 'settings', page: 'appearance' } });
    expect((await run('sable_app', { action: 'show', panel: 'secrets' })).ok).toBe(false);
  });
});

describe('the boundaries', () => {
  it('a sub-agent, Plan mode, the Customize chat and the setting off only read', async () => {
    const { app, rt, chat, run } = await start();
    const a = await chat('Alpha');
    const sub = await run('sable_chats', { action: 'pin', chats: [a.id] }, rt, { parentId: 'task-1' });
    expect(sub.ok).toBe(false);
    expect(sub.text).toContain('A sub-agent only reads Sable');
    const plan = await chat('Planning', 'plan');
    expect((await run('sable_chats', { action: 'pin', chats: [a.id] }, plan)).text).toContain('Plan mode');
    rt.update({ custom: true });
    expect((await run('sable_read', {})).ok).toBe(false);
    rt.update({ custom: undefined });
    await app.call('app.setSettings', { patch: { selfControl: false } });
    const offed = await run('sable_chats', { action: 'pin', chats: [a.id] });
    expect(offed.ok).toBe(false);
    expect(offed.text).toContain('Let agents use Sable');
    expect((await run('sable_read', {})).ok).toBe(true);
    expect(a.meta.pinned).toBeFalsy();
  });

  it('a turn asked from a phone does only what a phone may call', async () => {
    const { rt, chat, run } = await start();
    const a = await chat('Alpha');
    rt.add<UserItem>({ type: 'user', text: 'tidy up', state: 'sent', phoneSender: { deviceId: 'p1', generation: 1 } });
    expect((await run('sable_chats', { action: 'pin', chats: [a.id] })).ok).toBe(true);
    const r = await run('sable_app', { action: 'backdrop', backdrop: { preset: 'Vivid' } });
    expect(r.ok).toBe(false);
    expect(r.text).toContain('from the phone');
  });

  it('a call that names no step of its own changes nothing', async () => {
    const { rt } = await start();
    const r = await ctxOf!.selfControl!(rt, 'sable_chats', { action: 'pin', chats: [rt.id] }, 'missing-step');
    expect(r.ok).toBe(false);
    expect(rt.meta.pinned).toBeFalsy();
  }, 10_000);
});

describe('the Demo agent', () => {
  it('organizes the sidebar end to end: the steps say what changed and keep their Undo', async () => {
    const { app, rt, chat } = await start();
    await chat('Older A');
    await chat('Older B');
    await chat('Older C');
    rt.update({ mode: 'bypassPermissions' });
    await app.call('session.send', { sessionId: rt.id, text: 'organize my sidebar' });
    await until(() => rt.meta.status === 'idle' && rt.items.some((i) => i.type === 'text' && /pinned the two chats/.test(i.text)), 'the organize turn', 15_000);
    const marks = rt.items.filter((i): i is ToolItem => i.type === 'tool' && !!i.self).map((i) => i.self!.change);
    expect(marks).toEqual(['Pinned 2 chats', 'Made the project "Atlas"']);
    const atlas = app.store.state.groups?.find((g) => g.name === 'Atlas');
    expect(app.store.state.projects.filter((p) => p.group === atlas?.id)).toHaveLength(1);
    // Its Undo takes the project away again and leaves the folder loose.
    const step = rt.items.find((i): i is ToolItem => i.type === 'tool' && !!i.self?.change.startsWith('Made the project'))!;
    await app.call('self.undo', { sessionId: rt.id, itemId: step.id });
    expect(app.store.state.groups?.some((g) => g.name === 'Atlas')).toBe(false);
    expect(app.store.state.projects.every((p) => !p.group)).toBe(true);
  }, 20_000);
});

describe('the Demo keywords', () => {
  it('pick the scenarios that operate Sable, and leave the Browser tab tools their own', () => {
    const pick = (t: string) => pickScenario(t, 'default', 0).id;
    expect(pick('organize my sidebar')).toBe('selfOrganize');
    expect(pick('switch this chat to another account')).toBe('selfAccount');
    expect(pick('change the backdrop')).toBe('selfBackdrop');
    expect(pick('start two chats for me')).toBe('selfStart');
    expect(pick('show the browser tab')).toBe('selfBrowser');
    expect(pick('open the browser at http://localhost:4599/ and try the form')).toBe('browser');
    expect(pick('open the browser')).toBe('browser');
  });
});

describe('the wiring', () => {
  const settings = (patch = {}) => () => ({ ...DEFAULT_SETTINGS, generativeUi: false, userProfile: false, ...patch });
  const ctx = (patch = {}): ProviderContext => ({ emit: () => {}, log: () => {}, settings: settings(patch), selfControl: async () => ({ ok: true, text: 'done' }) });
  const meta = { cwd: process.cwd(), model: '', mode: 'default', options: { browserTab: false } };
  type Registered = { handler(args: unknown, extra: unknown): Promise<{ content: { text: string }[]; isError?: boolean }> };
  const toolsOf = (opts: { mcpServers?: Record<string, unknown> }) => (opts.mcpServers?.sable as { instance: { _registeredTools: Record<string, Registered> } } | undefined)?.instance._registeredTools ?? {};

  it('Claude Code gets the four tools allowed and the guidance; a child, a check and the Customize chat get none; off leaves reading', async () => {
    const p = new ClaudeProvider(ctx());
    const opts = p.agentOptions(meta, {});
    for (const t of SELF_TOOLS) expect(opts.allowedTools).toContain(selfToolId(t));
    expect(Object.keys(toolsOf(opts))).toEqual(expect.arrayContaining([...SELF_TOOLS]));
    expect((opts.systemPrompt as { append?: string }).append).toContain(SELF_CONTROL_PROMPT);
    for (const other of [{ ...meta, id: 'sub-1' }, { ...meta, options: { readOnly: true } }, { ...meta, custom: true }]) {
      const o = p.agentOptions(other, {});
      expect(o.allowedTools ?? []).not.toContain(selfToolId('sable_read'));
      expect((o.systemPrompt as { append?: string }).append ?? '').not.toContain('sable_read');
    }
    const offed = new ClaudeProvider(ctx({ selfControl: false })).agentOptions(meta, {});
    expect(Object.keys(toolsOf(offed)).filter((n) => selfToolOf(n))).toEqual(['sable_read']);
    expect((offed.systemPrompt as { append?: string }).append).toContain(SELF_READ_PROMPT);
    // The call reaches the bridge with its own step.
    const calls: unknown[] = [];
    const q = new ClaudeProvider({ ...ctx(), selfControl: async (_rt, tool, args, id) => (calls.push([tool, args, id]), { ok: true, text: 'Pinned' }) });
    const rt = { id: 'chat' } as unknown as SessionRuntime;
    const t = toolsOf(q.agentOptions(meta, { session: { runtime: () => rt } } as never)).sable_chats;
    expect((await t.handler({ action: 'pin', chats: ['a'] }, { _meta: { 'claudecode/toolUseId': 'toolu_9' } })).content[0].text).toBe('Pinned');
    expect(calls).toEqual([['sable_chats', { action: 'pin', chats: ['a'] }, 'toolu_9']]);
  });

  it('Codex gets them as client-defined tools with the same inputs: reading in every request, acting behind its tool search', () => {
    const flat = (tools: ReturnType<CodexProvider['dynamicTools']>) => (tools ?? []).flatMap((t) => (t.type === 'namespace' ? t.tools.map((f) => ({ ...f, ns: t.name })) : [{ ...t, ns: undefined as string | undefined }]));
    const p = new CodexProvider(ctx());
    const tools = flat(p.dynamicTools({ options: {} }));
    for (const t of SELF_TOOLS) expect(tools.find((x) => x.name === t)).toMatchObject({ type: 'function', description: SELF_DESCRIPTIONS[t], inputSchema: SELF_INPUT_SCHEMAS[t] });
    expect(tools.find((x) => x.name === 'sable_read')?.ns).toBeUndefined();
    for (const t of ['sable_chats', 'sable_accounts', 'sable_app']) expect(tools.find((x) => x.name === t)).toMatchObject({ ns: SELF_NAMESPACE, deferLoading: true });
    expect(selfCallOf('sable_chats', SELF_NAMESPACE)).toBe('sable_chats');
    expect(selfCallOf('sable_chats', 'someone_else')).toBeUndefined();
    expect(SELF_INPUT_SCHEMAS.sable_chats).toMatchObject({ required: ['action'] });
    expect(flat(p.dynamicTools({ id: 'sub-1', options: {} })).some((x) => selfToolOf(x.name))).toBe(false);
    expect(flat(p.dynamicTools({ options: {}, custom: true })).some((x) => selfToolOf(x.name))).toBe(false);
    expect(flat(new CodexProvider(ctx({ selfControl: false })).dynamicTools({ options: {} })).filter((x) => selfToolOf(x.name)).map((x) => x.name)).toEqual(['sable_read']);
  });

  it('knows the waiting-message choices as Settings offers them', () => {
    expect(Object.fromEntries(STEER_AFTER.map((o) => [o.id, o.ms]))).toEqual(INTERRUPT_CHOICES);
  });
});
