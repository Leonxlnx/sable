import { restoreWebAcl } from './web-acl-fixture';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';
import { registerPhone } from '../server/services/phone';
import { registerGit } from '../server/services/git';
import { registerSeen } from '../server/services/seen';
import { registerUsage } from '../server/services/usage';
import { DESK_REFUSED, WEB_DESK, deskEvent, deskHello, deskItem, deskNames, deskPatch, deskQueue, deskSession, deskSessionPatch, portLabel, remoteCaps } from '../server/services/web-desk';
import { accountWord } from '../src/features/sidebar/status';
import type { AppState, BridgeEvent, SessionMeta, TimelineItem } from '../shared/protocol';
import { pskOfKey } from '../mobile/src/lib/secure';
import { beside, handshake, wireClient } from './phone-wire';

// The desktop's own interface in a paired browser (server/services/web-desk.ts): one decision per desktop
// method, and positive projections of everything a browser receives.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
const clearance = vi.hoisted(() => ({ ships: true }));
vi.mock('../shared/protocol', async original => ({ ...await original<typeof import('../shared/protocol')>(), get WEB_SHIPS() { return clearance.ships; } }));

/** Every method name of `RpcMethods`, read from the protocol's source (types leave nothing at run time). */
function rpcNames(): string[] {
  const src = readFileSync('shared/protocol.ts', 'utf8');
  const start = src.indexOf('export interface RpcMethods {');
  expect(start).toBeGreaterThan(0);
  const names: string[] = [];
  let depth = 0;
  for (const line of src.slice(start).split('\n')) {
    const m = depth === 1 ? /^ {2}'([a-zA-Z]+\.[a-zA-Z]+)':/.exec(line) : null;
    if (m) names.push(m[1]);
    for (const ch of line.replace(/\/\/.*$/, '').replace(/'[^']*'/g, '')) {
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
    }
    if (depth === 0 && names.length) break;
  }
  return names;
}

describe('the desk table', () => {
  it('has one decision with a reason for every desktop method, and nothing else', () => {
    const names = rpcNames();
    expect(names.length).toBeGreaterThan(150);
    expect(Object.keys(WEB_DESK).sort()).toEqual([...names].sort());
    for (const [m, d] of Object.entries(WEB_DESK)) expect(d.why.length, m).toBeGreaterThan(10);
  });

  it('allows only what the plan names, and never the machine, sign-in or settings', () => {
    const allowed = Object.entries(WEB_DESK).filter(([, d]) => d.allow).map(([m]) => m).sort();
    expect(allowed).toEqual(['app.hello', 'git.diff', 'git.status', 'permission.respond', 'provider.caps', 'provider.limits', 'question.respond', 'queue.remove', 'queue.reorder', 'queue.resume', 'queue.sendNow', 'queue.take', 'queue.update',
      'search.messages', 'seen.mark', 'seen.state', 'session.context', 'session.create', 'session.fork', 'session.interrupt', 'session.item', 'session.markdown', 'session.rename', 'session.send', 'session.setEffort', 'session.setMode', 'session.setModel',
      'session.setSpeed', 'session.setSwitchDue', 'session.setUltracode', 'session.snapshot', 'session.steerNow', 'session.stopAgent', 'session.stopAgents', 'session.submission', 'session.switchAccount', 'session.update', 'turn.check', 'turn.checkStop', 'usage.limits']);
    // Besides the table: the phone's own file methods for the Files tab (web-desk.ts DESK_PHONE), and nothing else.
    expect(remoteCaps().methods).toEqual([...allowed, 'phone.fileChunk', 'phone.fileEnd', 'phone.fileStart'].sort());
    for (const m of ['app.setSettings', 'term.run', 'fs.read', 'auth.login', 'account.add', 'web.offer', 'phone.pair', 'update.install', 'custom.open', 'account.remove', 'account.rename', 'account.reorder', 'auth.logout', 'limit.resetInAgent', 'provider.useReset', 'git.commit', 'pulls.create', 'device.tap', 'browser.respond',
      'session.rewind', 'session.close', 'session.export', 'history.list', 'session.setOptions', 'until.set', 'race.start', 'spare.send', 'lane.land'])
      expect(WEB_DESK[m as keyof typeof WEB_DESK].allow, m).toBe(false);
  });

  it('offers a feature only once every method it needs is allowed', () => {
    expect(remoteCaps()).toMatchObject({ send: true, newChat: true, mode: true, model: true, answer: true, stop: true, queue: true, takeBack: true, changes: true, review: true, commit: false, pulls: false, context: true, limits: true, agents: true, files: 'shared' });
  });
});

describe('what a browser receives', () => {
  const session = {
    id: 's1', provider: 'claude', cwd: 'D:/work/private-client/relay-api', title: 'Fix it', titleSource: 'user', model: 'opus', mode: 'default',
    status: 'idle', createdAt: 1, updatedAt: 2, usage: { inputTokens: 1, outputTokens: 2, turns: 1 }, accountId: 'acc-1', providerSessionId: 'native-1',
    lastError: 'D:/work/private-client failed', remote: { url: 'https://claude.ai/code/secret' },
  } as unknown as SessionMeta;

  it('a chat by its folder name and an opaque id, never its path, account or native id', () => {
    const state = {
      version: '0.2.46', platform: 'win32', home: 'C:/Users/someone', dataDir: 'C:/Users/someone/.sable',
      providers: [{ id: 'claude', name: 'Claude Code', installed: true, auth: { loggedIn: true, email: 'person@example.com' }, accounts: [{ id: 'acc-1', label: 'work@example.com', dir: 'C:/x' }] }],
      projects: [{ path: 'D:/work/private-client/relay-api', name: 'relay-api', lastOpened: 3 }],
      sessions: [session], settings: { sendWithEnter: true, chatsFolder: 'D:/chats', accountOrder: { claude: ['acc-1'] }, webSteerDanger: true, defaultModels: {}, defaultEfforts: {}, defaultModes: {} },
      prompts: { permissions: [{ id: 'p', sessionId: 's1', toolName: 'Bash', input: { command: 'cat D:/work/x' } }], questions: [] },
      update: { state: 'ready' }, webAccess: true,
    } as unknown as AppState;
    const hello = deskHello(state);
    const text = JSON.stringify(hello);
    for (const secret of ['D:/work', 'private-client', 'C:/Users', 'person@example.com', 'work@example.com', 'acc-1', 'native-1', 'claude.ai/code', 'D:/chats', 'cat D:'])
      expect(text, secret).not.toContain(secret);
    expect(hello.projects[0].name).toBe('relay-api');
    expect(hello.projects[0].path).toMatch(/^web:[0-9a-f]{12}\/relay-api$/);
    expect(hello.sessions[0].cwd).toBe(hello.projects[0].path);
    expect(hello.settings.sendWithEnter).toBe(true);
    expect(hello.settings.webSteerDanger).toBeFalsy();
    expect(hello.remote.files).toBe('shared');
  });

  it('an item without sender, account, native delivery or process fields', () => {
    const user = deskItem({ id: 'u', ts: 1, type: 'user', text: 'hi', phoneSender: { kind: 'web', deviceId: 'dev', generation: 1 }, issuedUuid: 'x', providerId: 'p', issuedTo: { provider: 'claude', cwd: 'D:/w' } } as unknown as TimelineItem);
    expect(user).toEqual({ id: 'u', ts: 1, type: 'user', text: 'hi' });
    const tool = deskItem({ id: 't', ts: 1, type: 'tool', name: 'Bash', kind: 'exec', title: 'Run', status: 'done', detail: {}, input: { command: 'ls' },
      task: { id: 'k', kind: 'command', state: 'running', since: 1, pid: 77, log: 'D:/tmp/log' }, delegateAttempt: { provider: 'codex', account: 'a' }, delegateDeliveryId: 'd' } as unknown as TimelineItem);
    expect(JSON.stringify(tool)).not.toMatch(/pid|D:\/tmp|delegateAttempt|delegateDeliveryId/);
    expect((tool as { input?: unknown }).input).toEqual({ command: 'ls' });
    const notice = deskItem({ id: 'n', ts: 1, type: 'notice', variant: 'limit', text: 'Limit', limit: { provider: 'claude', accountId: 'acc-1', resetsAt: 5 }, auth: { state: 'signedOut', accountId: 'acc-1', label: 'Work' } } as unknown as TimelineItem);
    expect(JSON.stringify(notice)).not.toMatch(/acc-1|Work/);
  });

  // The three items the review of the desk interface left open (0.2.50), each as a table of what goes in and what comes out.
  it("a message's attachments: name, kind, type and size in a row or a queue row, never a path; the data only with the item asked for whole", () => {
    const picture = 'data:image/png;base64,' + 'A'.repeat(4000);
    const table: { name: string; item: Record<string, unknown>; row: unknown[]; whole: unknown[]; more?: true }[] = [
      { name: 'a file attached by its path', item: { attachments: [{ id: 'a1', kind: 'file', name: 'notes.md', path: 'D:/work/private-client/notes.md', size: 12, mime: 'text/markdown' }] },
        row: [{ id: 'a1', kind: 'file', name: 'notes.md', size: 12, mime: 'text/markdown' }], whole: [{ id: 'a1', kind: 'file', name: 'notes.md', size: 12, mime: 'text/markdown' }] },
      { name: 'a pasted picture', item: { attachments: [{ id: 'a2', kind: 'image', name: 'shot.png', dataUrl: picture, size: 3000 }] }, more: true,
        row: [{ id: 'a2', kind: 'image', name: 'shot.png', size: 3000, dataUrl: '' }], whole: [{ id: 'a2', kind: 'image', name: 'shot.png', size: 3000, dataUrl: picture }] },
      { name: 'a picture attached by its path', item: { attachments: [{ id: 'a3', kind: 'image', name: 'C:\\Users\\someone\\Pictures\\cat.png', path: 'C:/Users/someone/Pictures/cat.png' }] },
        row: [{ id: 'a3', kind: 'image', name: 'cat.png' }], whole: [{ id: 'a3', kind: 'image', name: 'cat.png' }] },
      { name: 'pasted text', item: { attachments: [{ id: 'a4', kind: 'text', name: 'Pasted text', text: 'long words', size: 10 }] }, more: true,
        row: [{ id: 'a4', kind: 'text', name: 'Pasted text', size: 10 }], whole: [{ id: 'a4', kind: 'text', name: 'Pasted text', size: 10, text: 'long words' }] },
      { name: 'a picture the window cut already, and an address in place of data', item: { more: true, attachments: [{ id: 'a5', kind: 'image', name: 'old.png', dataUrl: '' }, { id: 'a6', kind: 'image', name: 'far.png', dataUrl: 'file:///D:/work/far.png' }] }, more: true,
        row: [{ id: 'a5', kind: 'image', name: 'old.png', dataUrl: '' }, { id: 'a6', kind: 'image', name: 'far.png' }], whole: [{ id: 'a5', kind: 'image', name: 'old.png', dataUrl: '' }, { id: 'a6', kind: 'image', name: 'far.png' }] },
    ];
    for (const t of table) {
      const item = { id: 'u', ts: 1, type: 'user', text: 'see', ...t.item } as unknown as TimelineItem;
      const queued = deskQueue([{ id: 'q', text: 'see', createdAt: 1, ...t.item } as never]);
      const row = deskItem(item) as { attachments?: unknown[]; more?: boolean };
      expect(row.attachments, t.name).toEqual(t.row);
      expect(row.more, t.name).toBe(t.more);
      expect((deskItem(item, undefined, true) as { attachments?: unknown[] }).attachments, t.name + ' (whole)').toEqual(t.whole);
      for (const out of [row, deskItem(item, undefined, true), queued, deskPatch('user', t.item)])
        expect(JSON.stringify(out), t.name).not.toMatch(/D:\/work|C:\/Users|someone|private-client|file:\/\//);
      // A queue row never carries data: an edit names its attachments by id and the bridge keeps them.
      expect(JSON.stringify(queued), t.name).not.toMatch(/dataUrl|long words/);
      // A patch that brings attachments marks the row as a page's row is marked.
      expect(deskPatch('user', { attachments: t.item.attachments })?.more, t.name).toBe(t.more && !t.item.more ? true : undefined);
    }
  });

  it('an account in a sentence of Sable\'s: its label when it is a plain word, "another account" when it is an email', () => {
    const names = deskNames(['Default', 'Ultra1', 'person@example.com', 'second.person@example.com', undefined]);
    const table: [string, string][] = [
      ['Moved to person@example.com', 'Moved to another account'],
      ['Back on Ultra1', 'Back on Ultra1'],
      ['Started with second.person@example.com: person@example.com reached its cap', 'Started with another account: another account reached its cap'],
      ['Could not continue with person@example.com', 'Could not continue with another account'],
      ['The build failed.', 'The build failed.'],
    ];
    for (const [said, sent] of table) {
      expect((deskItem({ id: 'n', ts: 1, type: 'notice', variant: 'info', text: said, detail: said } as TimelineItem, names) as { text: string; detail: string }), said).toMatchObject({ text: sent, detail: sent });
      expect((deskItem({ id: 't', ts: 1, type: 'turn', error: said } as unknown as TimelineItem, names) as { error: string }).error, said).toBe(sent);
      expect((deskItem({ id: 'u', ts: 1, type: 'user', text: 'x', steerWait: { reason: said } } as unknown as TimelineItem, names) as { steerWait: { reason: string } }).steerWait.reason, said).toBe(sent);
      expect(deskQueue([{ id: 'q', text: 'x', createdAt: 1, steerWait: { reason: said } } as never], names)[0].steerWait?.reason, said).toBe(sent);
      expect(deskPatch('notice', { text: said }, names), said).toEqual({ text: sent });
      const added = deskEvent({ type: 'item.added', sessionId: 's1', seq: 1, item: { id: 'n', ts: 1, type: 'notice', variant: 'info', text: said } } as unknown as BridgeEvent, ['s1'], () => 'notice', names) as unknown as { item: { text: string } };
      expect(added.item.text, said).toBe(sent);
    }
    // What the person wrote themselves is theirs: a message's own words are never rewritten.
    expect((deskItem({ id: 'u', ts: 1, type: 'user', text: 'mail person@example.com' } as TimelineItem, names) as { text: string }).text).toBe('mail person@example.com');
    // The sidebar's row follows the same rule.
    const accounts = [{ id: 'default', label: 'Default' }, { id: 'a', label: 'person@example.com' }, { id: 'b', label: 'Ultra1' }];
    expect(accountWord(accounts, 'a')).toBeNull();
    expect(accountWord(accounts, 'b')).toBe('Ultra1');
  });

  it("what a command serves: its port alone, in the step's mark and on the chat; never a host name, a path or a command line", () => {
    const table: [unknown, unknown][] = [
      [true, true],
      ['localhost:3311', 'localhost:3311'],
      ['app.localhost:5173', 'localhost:5173'],
      ['studio-machine.lan:8080', 'localhost:8080'],
      ['localhost:3311/admin?key', true],
      ['node D:/work/private-client/server.js --port 3000', true],
      ['localhost:99999', true],
      ['person@host:22', true],
    ];
    for (const [serving, sent] of table) {
      const tool = deskItem({ id: 't', ts: 1, type: 'tool', name: 'Bash', kind: 'exec', title: 'Run', status: 'done', detail: {},
        task: { id: 'k', kind: 'command', state: 'running', since: 1, serving, pid: 77, log: 'D:/tmp/log', command: 'node D:/work/server.js' } } as unknown as TimelineItem) as unknown as { task: Record<string, unknown> };
      expect(tool.task, String(serving)).toEqual({ id: 'k', kind: 'command', state: 'running', since: 1, serving: sent });
      expect(deskPatch('tool', { task: { id: 'k', kind: 'command', state: 'running', since: 1, serving, pid: 77 } }), String(serving)).toEqual({ task: { id: 'k', kind: 'command', state: 'running', since: 1, serving: sent } });
      const chat = deskSession({ ...session, serving: 1, servingSince: 5, servingAddress: serving } as unknown as SessionMeta);
      expect(chat.servingAddress, String(serving)).toBe(typeof sent === 'string' ? sent : undefined);
      expect(chat).toMatchObject({ serving: 1, servingSince: 5 });
      expect(deskSessionPatch({ servingAddress: serving } as never).servingAddress ?? null, String(serving)).toBe(typeof sent === 'string' ? sent : null);
    }
    expect(deskSessionPatch({ servingAddress: undefined, serving: undefined } as Partial<SessionMeta>)).toEqual({ servingAddress: null, serving: null });
    expect(portLabel('localhost:3311')).toBe('localhost:3311');
  });

  it('the account a chat runs on, the accounts of a limit card, the line of a move, who works and "After this turn": by opaque ids and plain words', () => {
    const provider = deskEvent({ type: 'provider.updated', provider: { id: 'claude', name: 'Claude Code', installed: true, auth: { loggedIn: true },
      accounts: [{ id: 'default', provider: 'claude', label: 'Main', isDefault: true, auth: { loggedIn: true } }, { id: 'acc-1', provider: 'claude', label: 'Night', isDefault: false, auth: { loggedIn: true } }] } } as unknown as BridgeEvent, [], () => undefined) as unknown as { provider: { accounts: { id: string }[] } };
    const night = provider.provider.accounts[1].id;
    expect(night).toMatch(/^a[0-9a-f]{12}$/);
    // The chat names its account by the id the filtered providers list it under; the built-in one stays "default".
    const table: [Partial<SessionMeta>, Record<string, unknown>][] = [
      [{ accountId: 'acc-1' }, { accountId: night }],
      [{ accountId: 'default' }, { accountId: 'default' }],
      [{ accountId: undefined }, { accountId: null }],
      [{ switchDue: { kind: 'account', accountId: 'acc-1' } }, { switchDue: { kind: 'account', accountId: night } }],
      [{ switchDue: { kind: 'agent', provider: 'codex', model: 'gpt-5.1', effort: 'high', accountId: 'acc-1' } }, { switchDue: { kind: 'agent', provider: 'codex', model: 'gpt-5.1', effort: 'high' } }],
      [{ switchDue: undefined, moving: undefined }, { switchDue: null, moving: null }],
      [{ moving: true }, { moving: true }],
    ];
    for (const [patch, sent] of table) expect(deskSessionPatch(patch), JSON.stringify(patch)).toEqual(sent);
    expect(deskSession(session).accountId).toBe(night);
    // A limit card: the account it is on, the one the bridge goes on with and the one it went on with; never the others on offer.
    const card = deskItem({ id: 'n', ts: 1, type: 'notice', variant: 'error', text: 'Limit', limit: { provider: 'claude', accountId: 'acc-1', next: 'default', others: ['acc-7'], continuedWith: 'acc-1', continuedModel: 'opus',
      atReset: true, moving: true, resetsAt: 5, window: '5-hour limit', origin: 'user', userItemId: 'u-secret', wakeWindow: 'w' } } as unknown as TimelineItem) as unknown as { limit: Record<string, unknown> };
    expect(card.limit).toEqual({ provider: 'claude', accountId: night, next: 'default', continuedWith: night, continuedModel: 'opus', atReset: true, moving: true, resetsAt: 5, window: '5-hour limit', origin: 'user' });
    // A move's line: where to and what it did to the context; a label that is an email unnamed; never where the conversation stayed.
    const names = deskNames(['Night', 'person@example.com']);
    const moves: [Record<string, unknown>, Record<string, unknown>][] = [
      [{ to: 'Night', context: 'from a summary', tookMs: 900, whole: { from: 'acc-1', conversation: 'native-1' } }, { to: 'Night', context: 'from a summary', tookMs: 900 }],
      [{ to: 'person@example.com', live: true }, { to: 'another account', live: true }],
    ];
    for (const [move, sent] of moves) {
      const line = deskItem({ id: 'm', ts: 1, type: 'notice', variant: 'info', text: 'Moved', move } as unknown as TimelineItem, names) as { move: unknown };
      expect(line.move).toEqual(sent);
      expect(JSON.stringify(line)).not.toMatch(/acc-1|native-1|example\.com/);
      expect(deskPatch('notice', { move }, names)).toEqual({ move: sent });
    }
    // Who works: a sub-agent's model by name and a Stop of the person's, as the Agents tab's rows say them.
    const step = deskItem({ id: 't', ts: 1, type: 'tool', name: 'Agent', kind: 'agent', title: 'Explore', status: 'done', detail: {}, model: 'claude-opus-5-5', stoppedBy: 'you', delegateAttempt: { account: 'acc-1' } } as unknown as TimelineItem);
    expect(step).toMatchObject({ model: 'claude-opus-5-5', stoppedBy: 'you' });
    // A message the bridge holds at a limit says so, as on the desktop (it never reads as sent).
    expect(deskItem({ id: 'u', ts: 1, type: 'user', text: 'go on', state: 'queued', heldAtLimit: true, issuedUuid: 'x' } as unknown as TimelineItem)).toEqual({ id: 'u', ts: 1, type: 'user', text: 'go on', state: 'queued', heldAtLimit: true });
    expect(JSON.stringify(step)).not.toContain('acc-1');
  });

  it('a session patch keeps only fields a browser may read, a clear as null', () => {
    expect(deskSessionPatch({ title: 'New', accountId: 'acc-2', unread: undefined, cwd: 'D:/a/b' } as Partial<SessionMeta>))
      .toEqual({ title: 'New', unread: null, accountId: expect.stringMatching(/^a[0-9a-f]{12}$/), cwd: expect.stringMatching(/^web:[0-9a-f]{12}\/b$/) });
  });

  it('events: only watched chats, projected; nothing of settings, sign-in, updates, toasts or the shell', () => {
    const typeOf = () => 'user' as const;
    const item = { id: 'u', ts: 1, type: 'user', text: 'hi', phoneSender: { deviceId: 'd', generation: 0 } } as unknown as TimelineItem;
    expect(deskEvent({ type: 'item.added', sessionId: 'other', item }, ['s1'], typeOf)).toBeNull();
    expect(deskEvent({ type: 'item.added', sessionId: 's1', item }, ['s1'], typeOf)).toEqual({ type: 'item.added', sessionId: 's1', item: { id: 'u', ts: 1, type: 'user', text: 'hi' } });
    expect(deskEvent({ type: 'item.patch', sessionId: 's1', id: 'u', patch: { phoneSender: { deviceId: 'x', generation: 1 } } } as BridgeEvent, ['s1'], typeOf)).toBeNull();
    expect(deskEvent({ type: 'item.patch', sessionId: 's1', id: 'u', patch: { state: 'sent', issuedUuid: 'x' } } as unknown as BridgeEvent, ['s1'], typeOf))
      .toEqual({ type: 'item.patch', sessionId: 's1', id: 'u', patch: { state: 'sent' } });
    for (const e of [
      { type: 'settings.updated', settings: {} }, { type: 'auth.progress', provider: 'claude', state: 'url', url: 'https://x' },
      { type: 'toast', level: 'info', text: 'D:/work saved' }, { type: 'update.state', state: {} }, { type: 'custom.updated', state: {} },
      { type: 'web.updated', state: {} }, { type: 'term.data', termId: 't', data: 'x', stream: 'out' }, { type: 'projects.updated', projects: [] },
    ] as BridgeEvent[]) expect(deskEvent(e, ['s1'], typeOf), e.type).toBeNull();
    // An agent and its limits: figures and sign-in state only, accounts by opaque ids.
    const agent = deskEvent({ type: 'provider.updated', provider: { id: 'claude', name: 'Claude Code', installed: true, auth: { loggedIn: true, email: 'person@example.com', plan: 'Max' },
      accounts: [{ id: 'default', provider: 'claude', label: 'Me', isDefault: true, auth: { loggedIn: true, email: 'person@example.com' } }, { id: 'acc-9', provider: 'claude', label: 'Work', isDefault: false, auth: { loggedIn: true }, dir: 'C:/x' }] } } as unknown as BridgeEvent, [], typeOf);
    // A label that is a plain word is the account's name there too (the sidebar's rule); never an email, an id or a folder.
    expect(JSON.stringify(agent)).not.toMatch(/example\.com|acc-9|C:\/x/);
    expect((agent as unknown as { provider: { accounts: { label: string }[] } }).provider.accounts.map((a) => a.label)).toEqual(['Me', 'Work']);
    const mailed = deskEvent({ type: 'provider.updated', provider: { id: 'claude', name: 'Claude Code', installed: true, auth: { loggedIn: true },
      accounts: [{ id: 'default', provider: 'claude', label: 'person@example.com', isDefault: true, auth: { loggedIn: true } }, { id: 'acc-9', provider: 'claude', label: ' second@example.com ', isDefault: false, auth: { loggedIn: true } }] } } as unknown as BridgeEvent, [], typeOf);
    expect((mailed as unknown as { provider: { accounts: { label: string }[] } }).provider.accounts.map((a) => a.label)).toEqual(['Default', 'Account 2']);
    const lim = deskEvent({ type: 'limits.updated', provider: 'claude', accountId: 'acc-9', limits: [{ id: 'w', label: 'Week', percent: 3 }] } as BridgeEvent, [], typeOf) as { accountId: string };
    expect(lim.accountId).toBe((agent as { provider: { accounts: { id: string }[] } }).provider.accounts[1].id);
  });
});

// ── over the real sealed channel ──

const homes: string[] = [], apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose();
  for (const home of homes.splice(0)) { restoreWebAcl(home); rmSync(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }); }
});

/** An App with web access on a loopback home network, a Demo chat that ran once, and a pairing helper. */
async function deskRig() {
  const home = mkdtempSync(path.join(process.env.TEMP!, 'web-desk-'));
  homes.push(home);
  const app = new App({ home, userHome: home, quiet: true, providers: [ctx => new DemoProvider(ctx, { speed: 0 })] });
  apps.push(app);
  const assets = path.join(home, 'bundle');
  mkdirSync(assets, { recursive: true });
  writeFileSync(path.join(assets, 'index.html'), 'Sable web fixture');
  const networks = [{ id: 'home/adapter/10.0.0.7', name: 'Home', address: '10.0.0.7' }];
  app.store.state.settings.webNetwork = networks[0].id;
  registerGit(app);
  registerSeen(app);
  registerUsage(app, { home });
  registerPhone(app, { port: 0, host: '127.0.0.1', web: { assets, loopback: true, port: 0, connectGapMs: 0, interfaces: () => 'wifi=10.0.0.7', networks: () => networks } });
  const work = path.join(beside(home, 'x'), 'relay-api');
  mkdirSync(work, { recursive: true });
  const { session } = await app.call('session.create', { provider: 'demo', cwd: work, mode: 'default' } as never) as { session: { id: string } };
  await app.call('session.send', { sessionId: session.id, text: 'hi' } as never);
  for (let i = 0; i < 100 && /running|starting/.test(app.runtime(session.id).meta.status); i++) await new Promise(r => setTimeout(r, 50));

  await app.call('app.setSettings', { patch: { webRemote: true } });
  const s = await app.call('web.state', {});
  expect(s.listening).toBe(true);
  const { X509Certificate } = await import('node:crypto');
  const { default: WebSocket } = await import('ws');
  const ca = new X509Certificate(readFileSync(path.join(home, 'web/ca.cer')));
  const host = s.hostname + ':' + s.port;
  const socket = () => new WebSocket('wss://127.0.0.1:' + s.port + '/sable-web', { ...{ servername: s.hostname }, ca: ca.toString(), headers: { Host: host, Origin: 'https://' + host } });
  const pair = async () => {
    const link = new URL((await app.call('web.offer', {})).pairing!.link);
    const q = new URLSearchParams(link.hash.slice(1));
    const c = wireClient(s.port!, null, socket());
    expect(await handshake(c, 'pair', q.get('f')!, pskOfKey(q.get('p')!))).toEqual({});
    c.send({ pair: { key: q.get('p')!, name: 'Test iPad' } });
    await c.next(f => !!f.waiting);
    await app.call('web.approve', { requestId: (await app.call('web.state', {})).request!.id, allow: true });
    await c.next(f => !!f.paired);
    await c.next(f => !!f.welcome);
    return c;
  };
  // A chat that exists before the browser connects and is never opened there.
  const unopened = (await app.call('session.create', { provider: 'demo', cwd: work, mode: 'default' } as never) as { session: { id: string } }).session;
  return { app, home, work, session, unopened, pair };
}

it('a web link that asks for the desk is served by the desk table, and a phone-style link is not', async () => {
  const { app, home, work, session, unopened, pair } = await deskRig();
  const c = await pair();

  const hello = await c.call('app.hello', { ui: 'desk' });
  expect(hello.ok).toBe(true);
  expect((hello.result as AppState).providers.find(p => p.id === 'demo')?.accounts?.[0]).toMatchObject({ id: 'default', label: 'Main' });
  const h = hello.result as ReturnType<typeof deskHello>;
  expect(h.remote).toBeDefined();
  expect(JSON.stringify(h)).not.toContain(home.replace(/\\/g, '/').split('/').pop()!);
  expect(JSON.stringify(h)).not.toContain(work.replace(/\\/g, '\\\\'));
  expect(h.sessions.find(x => x.id === session.id)?.cwd).toMatch(/^web:[0-9a-f]{12}\/relay-api$/);
  // Refused with one answer the window understands, also methods the phone's list has.
  for (const m of ['term.run', 'app.setSettings', 'phone.tail', 'phone.fileLink', 'phone.takeDone', 'phone.image', 'fs.list', 'web.state', 'nope.nope'])
    expect(await c.call(m, {}), m).toMatchObject({ ok: false, error: DESK_REFUSED });
  const page = await c.call('session.snapshot', { sessionId: session.id, page: 'end' });
  expect(page.ok).toBe(true);
  const snap = page.result as { items: TimelineItem[]; session: SessionMeta };
  expect(snap.items.some(i => i.type === 'user' && i.text === 'hi')).toBe(true);
  expect(snap.session.cwd).toMatch(/^web:/);
  expect(JSON.stringify(snap)).not.toMatch(/phoneSender|issuedUuid|accountId/);
  const step = snap.items.find(i => i.type === 'text')!;
  expect((await c.call('session.item', { sessionId: session.id, itemId: step.id })).ok).toBe(true);
  // A chat this link never opened gives no step.
  expect(await c.call('session.item', { sessionId: unopened.id, itemId: step.id })).toMatchObject({ ok: false, error: 'Open the chat first.' });
  // A chat made while the link is connected is followed from its start (the window never asks for its page).
  const made = await app.call('session.create', { provider: 'demo', cwd: work, mode: 'default' } as never) as { session: { id: string } };
  const first = c.next(f => (f.event as BridgeEvent | undefined)?.type === 'item.added' && (f.event as { sessionId: string }).sessionId === made.session.id, 15_000);
  await app.call('session.send', { sessionId: made.session.id, text: 'hello there' } as never);
  expect(((await first).event as { item: TimelineItem }).item.type).toBe('user');
  // Live events of the opened chat reach the link, projected.
  const seen = c.next(f => (f.event as BridgeEvent | undefined)?.type === 'item.added' && (f.event as { sessionId: string }).sessionId === session.id, 15_000);
  await app.call('session.send', { sessionId: session.id, text: 'again' } as never);
  const ev = (await seen).event as { item: TimelineItem };
  expect(JSON.stringify(ev)).not.toMatch(/phoneSender|issuedUuid|accountId/);

  c.ws.close();

  // The dialect is the link's first call only: a link that starts with a phone call stays on WEB_METHODS.
  const c2 = await pair();
  expect((await c2.call('phone.sessions', {})).ok).toBe(true);
  const late = await c2.call('app.hello', { ui: 'desk' });
  expect(late.ok).toBe(true);
  expect((late.result as { remote?: unknown }).remote).toBeUndefined();
  expect(await c2.call('session.item', { sessionId: session.id, itemId: step.id })).toMatchObject({ ok: false, error: expect.stringMatching(/^Not available from the browser/) });
  c2.ws.close();
});

it('a desk link sends, answers what it was shown, stops, edits its queue and starts chats in known folders only', async () => {
  const { app, work, pair } = await deskRig();
  const c = await pair();
  const h = (await c.call('app.hello', { ui: 'desk' })).result as ReturnType<typeof deskHello>;
  const folder = h.projects.find(p => p.name === 'relay-api')!;
  expect(folder.path).toMatch(/^web:/);

  // A new chat: only in a folder the desktop knows, named by the opaque id; never a path from the browser.
  for (const cwd of ['web:000000000000/relay-api', work, 'C:/Windows'])
    expect(await c.call('session.create', { provider: 'demo', cwd, mode: 'default' }), cwd).toMatchObject({ ok: false, error: 'Start a chat in one of the folders this computer shows.' });
  const made = await c.call('session.create', { provider: 'demo', cwd: folder.path, mode: 'default', accountId: 'someone-else' });
  expect(made.error).toBeUndefined();
  const chat = (made.result as { session: SessionMeta }).session;
  expect(chat.cwd).toBe(folder.path);
  expect(app.runtime(chat.id).meta.cwd).toBe(work);
  expect(app.runtime(chat.id).meta.accountId).toBeUndefined();

  // The Changes tab, read-only: only the folder of a chat this link opened, by its opaque name.
  const status = await c.call('git.status', { cwd: folder.path });
  expect(status.error).toBeUndefined();
  expect(await c.call('git.status', { cwd: work })).toMatchObject({ ok: false, error: 'Open a chat in that folder first.' });
  expect(await c.call('git.diff', { cwd: folder.path, path: '../../secret.txt' })).toMatchObject({ ok: false });
  // Review marks: only for that chat in its own folder, by the folder's opaque name.
  expect((await c.call('seen.mark', { sessionId: chat.id, cwd: folder.path, files: [] })).error).toBeUndefined();
  expect(await c.call('seen.mark', { sessionId: chat.id, cwd: work, files: [] })).toMatchObject({ ok: false, error: 'Open a chat in that folder first.' });
  const context = await c.call('session.context', { sessionId: chat.id });
  expect(context.error).toBeUndefined();
  const found = await c.call('search.messages', { query: 'hi', limit: 10000 });
  expect(found.error).toBeUndefined();
  const limits = await c.call('usage.limits', {});
  expect(limits.error).toBeUndefined();

  // A slash command never; words go with this browser as their sender.
  expect(await c.call('session.send', { sessionId: chat.id, text: '/compact' })).toMatchObject({ ok: false, error: 'Run slash commands on the desktop.' });
  const asked = c.next(f => (f.event as BridgeEvent | undefined)?.type === 'permission.added', 20_000);
  expect((await c.call('session.send', { sessionId: chat.id, text: 'refactor the session module', submitId: 'one' })).ok).toBe(true);
  const card = app.runtime(chat.id).snapshot().items.find(i => i.type === 'user' && i.text === 'refactor the session module') as TimelineItem & { phoneSender?: { kind?: string } };
  expect(card?.phoneSender?.kind).toBe('web');
  // The same submission again is the same message (the id is this device's own).
  expect((await c.call('session.submission', { sessionId: chat.id, submitId: 'one' })).ok).toBe(true);

  // What waits comes as the desktop's own request, with only one-time answers and nothing that names its revision.
  const request = ((await asked).event as { request: { id: string; options: { id: string; tone: string }[]; scope?: unknown; revision?: unknown } }).request;
  expect(request.revision).toBeUndefined();
  expect(request.options.every(o => o.tone === 'allow' || o.tone === 'deny')).toBe(true);
  // Opening the chat again brings what waits with its page, in the same bounded view.
  const reopened = (await c.call('session.snapshot', { sessionId: chat.id, page: 'end' })).result as { permissions: { id: string; revision?: unknown }[] };
  expect(reopened.permissions.map(p => p.id)).toEqual([request.id]);
  expect(reopened.permissions[0].revision).toBeUndefined();

  // While it waits: a message queued from the browser, its words edited in place (never a slash command), removed.
  const rt = app.runtime(chat.id);
  const queued = await c.call('session.send', { sessionId: chat.id, text: 'later please', steer: false });
  expect(queued).toMatchObject({ ok: true, result: { queued: true } });
  const row = rt.queue.find(x => x.text === 'later please')!;
  expect(row).toBeDefined();
  expect(await c.call('queue.update', { sessionId: chat.id, id: row.id, text: '/clear' })).toMatchObject({ ok: false, error: 'Run slash commands on the desktop.' });
  expect(await c.call('queue.update', { sessionId: chat.id, id: row.id, text: 'later, with care', expected: { text: 'later please' } })).toMatchObject({ ok: true });
  expect(rt.queue.find(x => x.id === row.id)?.text).toBe('later, with care');
  expect(await c.call('queue.remove', { sessionId: chat.id, id: row.id })).toMatchObject({ ok: true });
  expect(rt.queue.find(x => x.id === row.id)).toBeUndefined();

  // Never a request it was not sent, never an answer it was not offered.
  expect(await c.call('permission.respond', { sessionId: chat.id, requestId: 'not-there', optionId: 'allow' })).toMatchObject({ ok: false });
  const real = app.runtime(chat.id).prompts().permissions.find(p => p.id === request.id)!;
  const lasting = real.options.find(o => o.tone === 'always');
  if (lasting) expect(await c.call('permission.respond', { sessionId: chat.id, requestId: request.id, optionId: lasting.id })).toMatchObject({ ok: false });
  const allow = request.options.find(o => o.tone === 'allow')!;
  expect(await c.call('permission.respond', { sessionId: chat.id, requestId: request.id, optionId: allow.id })).toMatchObject({ ok: true });

  // Never to a mode that never asks (the desktop's switch is off), and Stop.
  expect(await c.call('session.setMode', { sessionId: chat.id, mode: 'bypassPermissions' })).toMatchObject({ ok: false, error: 'Switch to a mode that never asks on the desktop.' });
  expect(await c.call('session.setMode', { sessionId: chat.id, mode: 'nope' })).toMatchObject({ ok: false });
  expect(await c.call('session.interrupt', { sessionId: chat.id })).toMatchObject({ ok: true });
  for (let i = 0; i < 100 && /running|starting/.test(app.runtime(chat.id).meta.status); i++) await new Promise(r => setTimeout(r, 50));

  // A model of the chat's own; a name; pin.
  expect(await c.call('session.setModel', { sessionId: chat.id, model: 'not-a-model' })).toMatchObject({ ok: false, error: 'Choose one of this chat’s models.' });
  const model = app.runtime(chat.id).caps?.models[0]?.id;
  if (model) expect((await c.call('session.setModel', { sessionId: chat.id, model })).ok).toBe(true);
  expect((await c.call('session.rename', { sessionId: chat.id, title: 'From the tablet' })).ok).toBe(true);
  expect(app.runtime(chat.id).meta.title).toBe('From the tablet');
  expect((await c.call('session.update', { sessionId: chat.id, patch: { pinned: true, cwd: 'C:/x', accountId: 'a' } })).ok).toBe(true);
  expect(app.runtime(chat.id).meta.pinned).toBe(true);
  expect(app.runtime(chat.id).meta.cwd).toBe(work);

  // Stop a long turn from the browser.
  await c.call('session.send', { sessionId: chat.id, text: 'marathon' });
  for (let i = 0; i < 50 && !/running/.test(app.runtime(chat.id).meta.status); i++) await new Promise(r => setTimeout(r, 50));
  expect(app.runtime(chat.id).meta.status).toBe('running');
  expect(await c.call('session.interrupt', { sessionId: chat.id })).toMatchObject({ ok: true });
  for (let i = 0; i < 100 && /running|starting/.test(app.runtime(chat.id).meta.status); i++) await new Promise(r => setTimeout(r, 50));
  expect(app.runtime(chat.id).meta.status).not.toMatch(/running|starting/);
  c.ws.close();
});

// Brief N3 (the tablet used for an evening): what a browser may also do in a chat it opened. Each acts only on
// such a chat, takes nothing from the browser but ids, and is refused where the browser may not steer.
it('a desk link forks, resumes a held queue, stops work, copies the chat as Markdown: only in a chat it opened, never where it may not steer', async () => {
  const { app, home, work, unopened, pair } = await deskRig();
  const c = await pair();
  const h = (await c.call('app.hello', { ui: 'desk' })).result as ReturnType<typeof deskHello>;
  const folder = h.projects.find(p => p.name === 'relay-api')!;
  const chat = ((await c.call('session.create', { provider: 'demo', cwd: folder.path, mode: 'default' })).result as { session: SessionMeta }).session;
  const idle = async (id: string) => { for (let i = 0; i < 200 && /running|starting/.test(app.runtime(id).meta.status); i++) await new Promise(r => setTimeout(r, 50)); };
  expect((await c.call('session.send', { sessionId: chat.id, text: 'hi' })).ok).toBe(true);
  await idle(chat.id);

  // A chat this link never opened: nothing of it, whatever the method.
  for (const [m, p] of [['session.fork', { itemId: 'x' }], ['session.markdown', {}], ['queue.resume', {}], ['session.stopAgents', {}], ['session.stopAgent', { itemId: 'x' }],
    ['session.setUltracode', { on: true }], ['turn.check', { turnId: 'x' }], ['turn.checkStop', { itemId: 'x' }], ['seen.mark', { cwd: folder.path }]] as const)
    expect(await c.call(m, { sessionId: unopened.id, ...p }), m).toMatchObject({ ok: false, error: 'Open the chat first.' });

  // The chat as Markdown: its words, the folder by its name, no path of the computer.
  const md = await c.call('session.markdown', { sessionId: chat.id });
  expect(md.error).toBeUndefined();
  const text = (md.result as { markdown: string; fileName: string }).markdown;
  expect(text).toContain('hi');
  expect(text).toContain('relay-api');
  expect(text).not.toContain(home.replace(/\\/g, '/').split('/').pop()!);
  expect(text.replace(/\\/g, '/')).not.toContain(work.replace(/\\/g, '/'));
  expect((md.result as { fileName: string }).fileName).toMatch(/\.md$/);

  // A fork: a new chat in the same folder, which the browser knows by the same opaque name and follows from its start.
  const user = app.runtime(chat.id).snapshot().items.find(i => i.type === 'user')!;
  expect(await c.call('session.fork', { sessionId: chat.id, itemId: 'not-there' })).toMatchObject({ ok: false });
  const before = new Set(app.sessions.keys());
  const forked = await c.call('session.fork', { sessionId: chat.id, itemId: user.id, cwd: 'C:/Windows', accountId: 'someone-else', mode: 'bypassPermissions' });
  expect(forked.error).toBeUndefined();
  const made = (forked.result as { session: SessionMeta }).session;
  expect(before.has(made.id)).toBe(false);
  expect(made.cwd).toBe(folder.path);
  expect(app.runtime(made.id).meta).toMatchObject({ cwd: work, mode: 'default' });
  expect(JSON.stringify(forked.result)).not.toMatch(/phoneSender|issuedUuid|accountId/);
  expect((await c.call('session.item', { sessionId: made.id, itemId: 'x' })).error).not.toBe('Open the chat first.');

  // A queue a failed turn left behind waits for the person: Resume from the browser lets it go on.
  const asked = c.next(f => (f.event as BridgeEvent | undefined)?.type === 'permission.added', 20_000);
  await c.call('session.send', { sessionId: chat.id, text: 'refactor the session module' });
  await asked;
  expect(await c.call('session.send', { sessionId: chat.id, text: 'and then say hi', steer: false })).toMatchObject({ ok: true, result: { queued: true } });
  // Stop everything that works there (nothing but the turn itself does): answered, not refused.
  expect((await c.call('session.stopAgents', { sessionId: chat.id })).error).toBeUndefined();
  const rt = app.runtime(chat.id);
  // (Held as after a failure: a turn the person stops lets its queue go on by itself.)
  (rt as unknown as { update: (p: Partial<SessionMeta>) => void }).update({ queuePaused: 'failed' });
  expect(await c.call('session.interrupt', { sessionId: chat.id })).toMatchObject({ ok: true });
  await idle(chat.id);
  expect(rt.queue.map(q => q.text)).toEqual(['and then say hi']);
  expect(rt.meta.queuePaused).toBeTruthy();
  expect(await c.call('queue.resume', { sessionId: chat.id })).toMatchObject({ ok: true });
  // (What the queue then does is the bridge's own rule, as for the desktop's Resume: tests/queue-*.test.ts.)
  expect(rt.meta.queuePaused).toBeFalsy();

  // Ultracode is a boolean, whatever is sent.
  expect((await c.call('session.setUltracode', { sessionId: chat.id, on: 'yes' })).error).toBeUndefined();
  expect(rt.meta.ultracode).toBeFalsy();

  // A chat that never asks is read-only from a browser: none of these acts on it.
  const wild = (await app.call('session.create', { provider: 'demo', cwd: work, mode: 'bypassPermissions' } as never) as { session: { id: string } }).session;
  await app.call('session.send', { sessionId: wild.id, text: 'hi' } as never);
  await idle(wild.id);
  expect((await c.call('session.snapshot', { sessionId: wild.id, page: 'end' })).ok).toBe(true);
  const first = app.runtime(wild.id).snapshot().items.find(i => i.type === 'user')!;
  const count = app.sessions.size;
  for (const [m, p] of [['session.fork', { itemId: first.id }], ['queue.resume', {}], ['session.stopAgents', {}], ['session.setUltracode', { on: true }], ['turn.check', { turnId: first.id }]] as const)
    expect(await c.call(m, { sessionId: wild.id, ...p }), m).toMatchObject({ ok: false, error: expect.stringMatching(/runs without asking/) });
  expect(app.sessions.size).toBe(count);
  // Reading it stays: the Markdown is what the link already reads.
  expect((await c.call('session.markdown', { sessionId: wild.id })).error).toBeUndefined();
  c.ws.close();
});
