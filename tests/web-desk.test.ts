import { restoreWebAcl } from './web-acl-fixture';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';
import { registerPhone } from '../server/services/phone';
import { DESK_REFUSED, WEB_DESK, deskEvent, deskHello, deskItem, deskSessionPatch, remoteCaps } from '../server/services/web-desk';
import type { AppState, BridgeEvent, SessionMeta, TimelineItem } from '../shared/protocol';
import { pskOfKey } from '../mobile/src/lib/secure';
import { handshake, wireClient } from './phone-wire';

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
    expect(allowed).toEqual(['app.hello', 'provider.caps', 'session.item', 'session.snapshot']);
    for (const m of ['app.setSettings', 'term.run', 'fs.read', 'auth.login', 'account.add', 'web.offer', 'phone.pair', 'update.install', 'custom.open', 'session.switchAccount', 'git.commit', 'pulls.create', 'device.tap', 'browser.respond'])
      expect(WEB_DESK[m as keyof typeof WEB_DESK].allow, m).toBe(false);
  });

  it('offers a feature only once every method it needs is allowed', () => {
    expect(remoteCaps()).toMatchObject({ send: false, newChat: false, mode: false, changes: false, agents: true, files: false });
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
      providers: [{ id: 'claude', name: 'Claude Code', installed: true, auth: { loggedIn: true, email: 'person@example.com' }, accounts: [{ id: 'acc-1', label: 'Work', dir: 'C:/x' }] }],
      projects: [{ path: 'D:/work/private-client/relay-api', name: 'relay-api', lastOpened: 3 }],
      sessions: [session], settings: { sendWithEnter: true, chatsFolder: 'D:/chats', accountOrder: { claude: ['acc-1'] }, webSteerDanger: true, defaultModels: {}, defaultEfforts: {}, defaultModes: {} },
      prompts: { permissions: [{ id: 'p', sessionId: 's1', toolName: 'Bash', input: { command: 'cat D:/work/x' } }], questions: [] },
      update: { state: 'ready' }, webAccess: true,
    } as unknown as AppState;
    const hello = deskHello(state);
    const text = JSON.stringify(hello);
    for (const secret of ['D:/work', 'private-client', 'C:/Users', 'person@example.com', 'Work', 'acc-1', 'native-1', 'claude.ai/code', 'D:/chats', 'cat D:'])
      expect(text, secret).not.toContain(secret);
    expect(hello.projects[0].name).toBe('relay-api');
    expect(hello.projects[0].path).toMatch(/^web:[0-9a-f]{12}\/relay-api$/);
    expect(hello.sessions[0].cwd).toBe(hello.projects[0].path);
    expect(hello.settings.sendWithEnter).toBe(true);
    expect(hello.settings.webSteerDanger).toBeFalsy();
    expect(hello.remote.files).toBe(false);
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

  it('a session patch keeps only fields a browser may read, a clear as null', () => {
    expect(deskSessionPatch({ title: 'New', accountId: 'acc-2', unread: undefined, cwd: 'D:/a/b' } as Partial<SessionMeta>))
      .toEqual({ title: 'New', unread: null, cwd: expect.stringMatching(/^web:[0-9a-f]{12}\/b$/) });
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
      { type: 'provider.updated', provider: {} }, { type: 'limits.updated', provider: 'claude', limits: [] },
    ] as BridgeEvent[]) expect(deskEvent(e, ['s1'], typeOf), e.type).toBeNull();
  });
});

// ── over the real sealed channel ──

const homes: string[] = [], apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose();
  for (const home of homes.splice(0)) { restoreWebAcl(home); rmSync(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }); }
});

it('a web link that asks for the desk is served by the desk table, and a phone-style link is not', async () => {
  const home = mkdtempSync(path.join(process.env.TEMP!, 'web-desk-'));
  homes.push(home);
  const app = new App({ home, userHome: home, quiet: true, providers: [ctx => new DemoProvider(ctx, { speed: 0 })] });
  apps.push(app);
  const assets = path.join(home, 'bundle');
  mkdirSync(assets, { recursive: true });
  writeFileSync(path.join(assets, 'index.html'), 'Sable web fixture');
  const networks = [{ id: 'home/adapter/10.0.0.7', name: 'Home', address: '10.0.0.7' }];
  app.store.state.settings.webNetwork = networks[0].id;
  registerPhone(app, { port: 0, host: '127.0.0.1', web: { assets, loopback: true, port: 0, connectGapMs: 0, interfaces: () => 'wifi=10.0.0.7', networks: () => networks } });
  const work = path.join(home, 'work', 'relay-api');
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
  const c = await pair();

  const hello = await c.call('app.hello', { ui: 'desk' });
  expect(hello.ok).toBe(true);
  const h = hello.result as ReturnType<typeof deskHello>;
  expect(h.remote).toBeDefined();
  expect(JSON.stringify(h)).not.toContain(home.replace(/\\/g, '/').split('/').pop()!);
  expect(JSON.stringify(h)).not.toContain(work.replace(/\\/g, '\\\\'));
  expect(h.sessions.find(x => x.id === session.id)?.cwd).toMatch(/^web:[0-9a-f]{12}\/relay-api$/);
  // Refused with one answer the window understands, also methods the phone's list has.
  for (const m of ['term.run', 'app.setSettings', 'phone.tail', 'session.send', 'fs.list', 'web.state', 'nope.nope'])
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
  const other = await app.call('session.create', { provider: 'demo', cwd: work, mode: 'default' } as never) as { session: { id: string } };
  expect(await c.call('session.item', { sessionId: other.session.id, itemId: step.id })).toMatchObject({ ok: false, error: 'Open the chat first.' });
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
