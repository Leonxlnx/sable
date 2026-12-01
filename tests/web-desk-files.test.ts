import { restoreWebAcl } from './web-acl-fixture';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../server/app';
import { DemoProvider } from '../server/providers/demo';
import { registerPhone } from '../server/services/phone';
import { DESK_REFUSED, deskAllows } from '../server/services/web-desk';
import type { ToolItem } from '../shared/protocol';
import { pskOfKey } from '../mobile/src/lib/secure';
import { beside, handshake, wireClient } from './phone-wire';

// Brief M: the desk link's Files tab (a chat's shared files, over the sealed channel only) and Edit on a
// queued message (the desktop window's take with the phone's two-phase guarantees).
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });
const clearance = vi.hoisted(() => ({ ships: true }));
vi.mock('../shared/protocol', async original => ({ ...await original<typeof import('../shared/protocol')>(), get WEB_SHIPS() { return clearance.ships; } }));

const homes: string[] = [], apps: App[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose();
  for (const home of homes.splice(0)) { restoreWebAcl(home); rmSync(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }); }
});

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

async function rig() {
  const home = mkdtempSync(path.join(process.env.TEMP!, 'web-desk-files-'));
  homes.push(home);
  const app = new App({ home, userHome: home, quiet: true, providers: [ctx => new DemoProvider(ctx, { speed: 0 })] });
  apps.push(app);
  const assets = path.join(home, 'bundle');
  mkdirSync(assets, { recursive: true });
  writeFileSync(path.join(assets, 'index.html'), 'Sable web fixture');
  const networks = [{ id: 'home/adapter/10.0.0.7', name: 'Home', address: '10.0.0.7' }];
  app.store.state.settings.webNetwork = networks[0].id;
  registerPhone(app, { port: 0, host: '127.0.0.1', web: { assets, loopback: true, port: 0, connectGapMs: 0, interfaces: () => 'wifi=10.0.0.7', networks: () => networks } });
  const work = path.join(beside(home, 'x'), 'relay-api');
  mkdirSync(work, { recursive: true });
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
  return { app, work, pair };
}

/** A share step the person allowed (so its file goes out whether or not it is proven to lie in the folder), finished and hashed. */
async function share(app: App, sessionId: string, itemId: string, files: string[]) {
  const rt = app.sessions.get(sessionId)! as unknown as {
    add: (i: ToolItem) => unknown; patch: (id: string, p: Partial<ToolItem>) => unknown; requestPermission: (r: unknown) => Promise<unknown>;
    prompts: () => { permissions: { id: string; itemId?: string }[] }; answerPermission: (id: string, a: unknown, o: unknown) => void; handing: (id: string) => Promise<void> | undefined;
  };
  const list = files.map(p => ({ path: p, name: path.basename(p) }));
  rt.add({ id: itemId, ts: Date.now(), type: 'tool', name: 'SendUserFile', kind: 'share', title: 'Shared', status: 'pending', detail: { files: list } } as ToolItem);
  const asked = rt.requestPermission({ itemId, toolName: 'SendUserFile', kind: 'share', title: 'Share', detail: { files: list }, options: [{ id: 'allow', label: 'Allow once', tone: 'allow' }, { id: 'deny', label: 'Deny', tone: 'deny' }] });
  const p = rt.prompts().permissions.find(x => x.itemId === itemId)!;
  rt.answerPermission(p.id, { optionId: 'allow' }, { person: true });
  await asked;
  rt.patch(itemId, { status: 'done' });
  await rt.handing(itemId);
}

it('the table lets a desk link reach only the file methods of the phone, nothing else of it', () => {
  for (const m of ['phone.fileStart', 'phone.fileChunk', 'phone.fileEnd']) expect(deskAllows(m), m).toBe(true);
  for (const m of ['phone.fileLink', 'phone.tail', 'phone.item', 'phone.image', 'phone.thumb', 'phone.takeDone', 'phone.mkdir', 'phone.changes', 'phone.migrate', 'toString', '__proto__', 'constructor'])
    expect(deskAllows(m), m).toBe(false);
});

it('a desk link downloads exactly the shared file, checked against the share, and nothing that was not shared', async () => {
  const { app, work, pair } = await rig();
  const id = (await app.call('session.create', { provider: 'demo', cwd: work, mode: 'default' } as never) as { session: { id: string } }).session.id;
  const body = Buffer.alloc(300_000);
  for (let i = 0; i < body.length; i++) body[i] = (i * 31 + 7) & 0xff;
  const file = path.join(work, 'report.bin');
  writeFileSync(file, body);
  const other = path.join(work, 'secret.txt');
  writeFileSync(other, 'not shared');
  await share(app, id, 's1', [file]);
  // A share still waiting hands nothing over.
  (app.sessions.get(id) as unknown as { add: (i: ToolItem) => unknown }).add({ id: 's2', ts: Date.now(), type: 'tool', name: 'SendUserFile', kind: 'share', title: 'Shared', status: 'pending', detail: { files: [{ path: other, name: 'secret.txt' }] } } as ToolItem);

  const c = await pair();
  const hello = await c.call('app.hello', { ui: 'desk' });
  expect((hello.result as { remote: { files: unknown; takeBack: unknown } }).remote).toMatchObject({ files: 'shared', takeBack: true });
  expect((await c.call('session.snapshot', { sessionId: id, page: 'end' })).ok).toBe(true);

  const start = await c.call('phone.fileStart', { sessionId: id, itemId: 's1', index: 0 }, 15_000) as { ok: boolean; error?: string; result: { transfer: string; name: string; size: number; sha256: string; chunk: number } };
  expect(start.error).toBeUndefined();
  expect(start.result).toMatchObject({ name: 'report.bin', size: body.length, sha256: sha(body) });
  // Nothing of the computer comes with it: no path, no address to fetch it by.
  expect(JSON.stringify(start.result)).not.toMatch(/relay-api|[\\/]|https?:/i);
  const parts: Buffer[] = [];
  for (let at = 0; at < start.result.size;) {
    const r = await c.call('phone.fileChunk', { transfer: start.result.transfer, offset: at, length: start.result.chunk }, 15_000) as { ok: boolean; error?: string; result: { data: string } };
    expect(r.error).toBeUndefined();
    const part = Buffer.from(r.result.data, 'base64');
    parts.push(part);
    at += part.length;
  }
  expect(sha(Buffer.concat(parts))).toBe(sha(body));
  expect(await c.call('phone.fileEnd', { transfer: start.result.transfer })).toMatchObject({ ok: true });

  // Only a finished share's own file: not another index, not a waiting share, not a step that is no share.
  expect(await c.call('phone.fileStart', { sessionId: id, itemId: 's1', index: 1 })).toMatchObject({ ok: false, error: 'That file is not in this chat.' });
  expect(await c.call('phone.fileStart', { sessionId: id, itemId: 's2', index: 0 })).toMatchObject({ ok: false, error: 'That file was not shared.' });
  expect(await c.call('phone.fileStart', { sessionId: id, itemId: 'nope', index: 0 })).toMatchObject({ ok: false, error: 'That file is not in this chat.' });
  // A transfer of another link's making is not this one's to read.
  expect(await c.call('phone.fileChunk', { transfer: 'made-up', offset: 0 })).toMatchObject({ ok: false });
  // The file changed after the share: nothing leaves.
  writeFileSync(file, Buffer.concat([body.subarray(0, 10), Buffer.from('x'), body.subarray(11)]));
  expect(await c.call('phone.fileStart', { sessionId: id, itemId: 's1', index: 0 }, 15_000)).toMatchObject({ ok: false, error: 'That file changed after it was shared.' });
  // The phone's other ways to a file stay closed to a desk link.
  for (const m of ['phone.fileLink', 'phone.thumb', 'phone.image', 'fs.read', 'file.thumb'])
    expect(await c.call(m, { sessionId: id, itemId: 's1', index: 0, path: other }), m).toMatchObject({ ok: false, error: DESK_REFUSED });
  c.ws.close();
});

it('Edit on a queued message: reserved while the reply goes, out of the queue only once the window kept the words', async () => {
  const { app, work, pair } = await rig();
  const id = (await app.call('session.create', { provider: 'demo', cwd: work, mode: 'default' } as never) as { session: { id: string } }).session.id;
  const c = await pair();
  await c.call('app.hello', { ui: 'desk' });
  expect((await c.call('session.snapshot', { sessionId: id, page: 'end' })).ok).toBe(true);
  // A turn that waits on a permission, so what is sent next queues.
  const asked = c.next(f => (f.event as { type?: string } | undefined)?.type === 'permission.added', 20_000);
  expect((await c.call('session.send', { sessionId: id, text: 'refactor the session module' })).ok).toBe(true);
  await asked;
  const rt = app.runtime(id);
  expect(await c.call('session.send', { sessionId: id, text: 'later please', steer: false })).toMatchObject({ ok: true, result: { queued: true } });
  const row = rt.queue.find(q => q.text === 'later please')!;
  expect(row).toBeDefined();

  // Without an operation id (an older page) nothing is taken.
  expect(await c.call('queue.take', { sessionId: id, id: row.id })).toMatchObject({ ok: false });
  // A row changed since the window showed it: the current words, nothing taken.
  expect(await c.call('queue.take', { sessionId: id, id: row.id, operationId: 'op-0', expected: { text: 'something else' } })).toMatchObject({ ok: true, result: { current: { id: row.id, text: 'later please' } } });
  expect(rt.isReserved(row.id)).toBe(false);

  // The take: the words come back, the row stays (reserved: neither sent nor edited meanwhile).
  const took = await c.call('queue.take', { sessionId: id, id: row.id, operationId: 'op-1', expected: { text: 'later please' } }) as { ok: boolean; result: { message?: Record<string, unknown> } };
  expect(took.result.message).toMatchObject({ id: row.id, text: 'later please' });
  expect(JSON.stringify(took.result.message)).not.toMatch(/phoneSender|submitPrint|issued/);
  expect(rt.queue.some(q => q.id === row.id)).toBe(true);
  expect(rt.isReserved(row.id)).toBe(true);
  expect(await c.call('queue.update', { sessionId: id, id: row.id, text: 'changed meanwhile' })).toMatchObject({ result: { ok: false } });
  // Asked again for the same operation (a lost reply, a reload's recovery): the same words.
  expect(await c.call('queue.take', { sessionId: id, id: row.id, operationId: 'op-1', receiptOnly: true })).toMatchObject({ ok: true, result: { message: { id: row.id, text: 'later please' } } });
  // Another operation on the reserved row takes nothing.
  expect(await c.call('queue.take', { sessionId: id, id: row.id, operationId: 'op-2' })).toMatchObject({ ok: true, result: {} });
  // The window kept the words: now it leaves the queue, once.
  expect(await c.call('queue.take', { sessionId: id, id: row.id, operationId: 'op-1', releaseReceipt: true })).toMatchObject({ ok: true, result: { taken: true } });
  expect(rt.queue.some(q => q.id === row.id)).toBe(false);
  expect(await c.call('queue.take', { sessionId: id, id: row.id, operationId: 'op-1', releaseReceipt: true })).toMatchObject({ ok: true, result: { taken: true } });

  // A message with attachments goes back to the desktop for its Edit, untouched.
  expect(await c.call('session.send', { sessionId: id, text: 'with a picture', steer: false, attachments: [{ id: 'a1', name: 'p.png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }] })).toMatchObject({ ok: true });
  const pic = rt.queue.find(q => q.text === 'with a picture')!;
  expect(pic.attachments?.length).toBe(1);
  {
    expect(await c.call('queue.take', { sessionId: id, id: pic.id, operationId: 'op-3' })).toMatchObject({ ok: false, error: 'This message has attachments. Take it back on the desktop.' });
    expect(rt.isReserved(pic.id)).toBe(false);
    expect(rt.queue.some(q => q.id === pic.id)).toBe(true);
  }

  // A take whose release never came (the page went): the row is never lost, it stays reserved in the queue until the hold ends.
  expect(await c.call('session.send', { sessionId: id, text: 'third', steer: false })).toMatchObject({ ok: true });
  const third = rt.queue.find(q => q.text === 'third')!;
  expect((await c.call('queue.take', { sessionId: id, id: third.id, operationId: 'op-4' }) as { result: { message?: unknown } }).result.message).toBeDefined();
  c.ws.close();
  await wait(50);
  expect(rt.queue.some(q => q.id === third.id)).toBe(true);
});
