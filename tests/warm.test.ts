import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionMeta, TimelineItem } from '../shared/protocol';
import { App } from '../server/app';
import { SessionFiles } from '../server/core/session-file';
import { pickWarm, WARM } from '../server/core/warm';
import { DemoProvider } from '../server/providers/demo';

const meta = (id: string, extra: Partial<SessionMeta> = {}): SessionMeta => ({ id, title: 'Synthetic', provider: 'demo', model: 'm', status: 'idle', cwd: 'C:/w',
  titleSource: 'user', mode: 'default', createdAt: 1, updatedAt: 2, usage: { inputTokens: 0, outputTokens: 0, turns: 0 }, ...extra });

describe('choosing the chats to read ahead', () => {
  it('takes the pinned first, then the newest, never an archived or small one, within count and bytes', () => {
    const big = (b: number) => b > 0;
    const chats = [
      { id: 'old', updatedAt: 1, bytes: 100 }, { id: 'new', updatedAt: 9, bytes: 100 }, { id: 'pin', pinned: true, updatedAt: 0, bytes: 100 },
      { id: 'arch', archived: true, updatedAt: 99, bytes: 100 }, { id: 'small', updatedAt: 50, bytes: 0 }, { id: 'huge', updatedAt: 8, bytes: 10_000 },
    ];
    expect(pickWarm(chats, big, { ...WARM, count: 3, bytes: 1000 })).toEqual(['pin', 'new', 'old']);
    expect(pickWarm(chats, big, { ...WARM, count: 2, bytes: 100_000 })).toEqual(['pin', 'new']);
    expect(pickWarm(chats, big, { ...WARM, count: 9, bytes: 250 })).toEqual(['pin', 'new']);
  });
});

const homes: string[] = [];
const saved = { ...WARM };
afterEach(() => {
  Object.assign(WARM, saved);
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true });
});

async function bigHome(sessions: SessionMeta[]) {
  const dir = mkdtempSync(path.join(tmpdir(), 'sable-warm-'));
  homes.push(dir);
  mkdirSync(path.join(dir, 'sessions'));
  const picture = 'data:image/png;base64,' + 'A'.repeat(60_000);
  const items: TimelineItem[] = [];
  for (let t = 0; t < 30; t++) {
    items.push({ type: 'user', id: `u${t}`, ts: t, text: `Part ${t}` } as TimelineItem);
    for (let s = 0; s < 10; s++) items.push({ type: 'tool', id: `s${t}-${s}`, kind: 'read', name: 'Read', title: 'Shot', status: 'done', ts: t, detail: {}, result: { text: 'Read image', images: [picture] } } as TimelineItem);
    items.push({ type: 'turn', id: `e${t}`, ts: t, durationMs: 1 } as TimelineItem);
  }
  const files = new SessionFiles(id => path.join(dir, 'sessions', id + '.json'));
  await files.save('big', () => ({ items, todos: [], dirty: 'all' }));
  writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ sessions }));
  return dir;
}
const until = async (check: () => Promise<boolean>, ms = 15_000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { if (await check()) return true; await new Promise(r => setTimeout(r, 25)); }
  return false;
};

describe('reading ahead after start-up', () => {
  it('reads a big chat once the app is at rest, and its first open is then already read', async () => {
    Object.assign(WARM, { firstMs: 20, everyMs: 20, quietMs: 0 });
    const dir = await bigHome([meta('big', { updatedAt: 5 })]);
    const app = new App({ home: dir, providers: [ctx => new DemoProvider(ctx)], quiet: true });
    try {
      expect(await until(async () => (await app.call('diag.opens', {})).warmed.chats === 1)).toBe(true);
      const warmed = (await app.call('diag.opens', {})).warmed;
      expect(warmed.bytes).toBeGreaterThan(16 << 20);
      await app.call('session.snapshot', { sessionId: 'big', page: 'end' });
      expect((await app.call('diag.opens', {})).opens[0]).toMatchObject({ why: 'loaded', readMs: 0 });
    } finally { await app.dispose(); }
  });

  it('a peek (the pointer resting on a row) starts the whole read by itself', async () => {
    Object.assign(WARM, { firstMs: 600_000 });
    const dir = await bigHome([meta('big', { updatedAt: 5 })]);
    const app = new App({ home: dir, providers: [ctx => new DemoProvider(ctx)], quiet: true });
    try {
      const first = await app.call('session.snapshot', { sessionId: 'big', page: 'end', peek: true });
      expect(first.page?.kind).toBe('provisional');
      expect(await until(async () => (await app.call('diag.opens', {})).opens[0].readMs >= 0)).toBe(true);
      expect((await app.call('diag.opens', {})).warmed.chats).toBe(0);
    } finally { await app.dispose(); }
  });

  it('starts nothing while the person opens chats, and nothing for an archived chat', async () => {
    Object.assign(WARM, { firstMs: 20, everyMs: 20, quietMs: 60_000 });
    const dir = await bigHome([meta('big', { updatedAt: 5 })]);
    const app = new App({ home: dir, providers: [ctx => new DemoProvider(ctx)], quiet: true });
    try {
      await app.call('session.snapshot', { sessionId: 'missing-chat', page: 'end' }).catch(() => {});
      await new Promise(r => setTimeout(r, 400));
      expect((await app.call('diag.opens', {})).warmed.chats).toBe(0);
    } finally { await app.dispose(); }
    Object.assign(WARM, { quietMs: 0 });
    const archived = await bigHome([meta('big', { updatedAt: 5, archived: true })]);
    const other = new App({ home: archived, providers: [ctx => new DemoProvider(ctx)], quiet: true });
    try {
      await new Promise(r => setTimeout(r, 400));
      expect((await other.call('diag.opens', {})).warmed.chats).toBe(0);
    } finally { await other.dispose(); }
  });
});
