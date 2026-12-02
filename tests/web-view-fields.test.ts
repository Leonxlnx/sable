import { describe, expect, it } from 'vitest';
import { webEvent, webItem, webQueue, webSession, webTail } from '../server/services/web-view';
import { deskNames } from '../server/services/web-desk';
import type { BridgeEvent, PhoneItem, QueuedMessage, SessionMeta } from '../shared/protocol';

// The phone interface in a browser (web access at phone width): what `services/web-view.ts` sends is a
// reviewed list. Every object below carries the fields a browser may get AND fields it may not (marked
// SECRET); the test walks what came out and fails on any key path that is not on the list, so a field
// added to the projection without a review here fails, as does one that leaks through a spread.

const SECRET = 'SECRET-D:/work/private/C:/Users/someone/person@example.com';

/** Every key path in a value, `a.b.c`; array elements as `[]`. */
function paths(v: unknown, at = ''): string[] {
  if (Array.isArray(v)) return v.flatMap((x) => paths(x, at + '[]'));
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => (x === undefined ? [] : [at + (at ? '.' : '') + k, ...paths(x, at + (at ? '.' : '') + k)]));
  return [];
}
/** Key paths not on the list: a path is fine when it is listed, lies inside a listed one, or holds one. */
const leaves = (v: unknown, allowed: readonly string[]) =>
  paths(v).filter((p) => !allowed.some((a) => p === a || p.startsWith(a + '.') || p.startsWith(a + '[]') || a.startsWith(p + '.')));

const SESSION = ['id', 'provider', 'title', 'titleSource', 'model', 'mode', 'status', 'createdAt', 'updatedAt', 'pinned', 'archived', 'unread', 'background', 'custom',
  'commands', 'tracked', 'trackedTitle', 'trackedSince', 'live', 'queuePaused', 'limitWait.id', 'limitWait.window', 'cwd', 'usage.inputTokens', 'usage.outputTokens', 'usage.turns'];
const ROW = ['id', 'ts', 'parentId', 'type', 'cut', 'kids', 'more'];
const USER = [...ROW, 'text', 'state', 'steered', 'attachments', 'steerWait.stepId', 'steerWait.autoAt', 'steerWait.reason'];
const TOOL = [...ROW, 'name', 'kind', 'status', 'title', 'detail', 'result.text', 'result.stderr', 'result.diff', 'result.isError',
  'result.agent.tokens', 'result.agent.steps', 'result.agent.durationMs', 'result.agent.background', 'result.agent.limit.window', 'result.agent.limit.resetsAt',
  'output', 'pics', 'tracked', 'model', 'endedAt', 'stoppedBy', 'delegateReport', 'delegateWait',
  'task.id', 'task.kind', 'task.state', 'task.since', 'task.endedAt', 'task.serving', 'task.why'];
const QUEUE = ['[].id', '[].text', '[].createdAt', '[].attachments', '[].byHand', '[].steerWait.stepId', '[].steerWait.autoAt', '[].steerWait.reason'];

const session = {
  id: 's1', provider: 'claude', title: 'T', titleSource: 'user', model: 'opus', mode: 'default', status: 'idle', createdAt: 1, updatedAt: 2,
  queuePaused: 'failed', limitWait: { id: 'n1', window: 'five_hour' }, cwd: SECRET, accountId: SECRET, providerSessionId: SECRET, lastError: SECRET, remote: { url: SECRET }, moveNote: SECRET,
  serving: { address: SECRET }, usage: { inputTokens: 1, outputTokens: 2, turns: 3, costUsd: 9 }, returnAt: { accountId: SECRET },
} as unknown as SessionMeta;

describe('the phone interface in a browser gets only reviewed fields', () => {
  it('a chat: the held queue\'s reason as a word, nothing that names a place, an account or a native id', () => {
    const out = webSession(session);
    expect(leaves(out, SESSION)).toEqual([]);
    expect(out.queuePaused).toBe('failed');
    expect(out.limitWait).toEqual({ id: 'n1', window: 'five_hour' });
    expect(JSON.stringify(out)).not.toContain('SECRET');
    // A patch the same way, a cleared field as null.
    const patch = webEvent({ type: 'session.updated', id: 's1', patch: { queuePaused: undefined, accountId: SECRET, cwd: SECRET } } as unknown as BridgeEvent, []) as { patch: Record<string, unknown> };
    expect(patch.patch).toEqual({ queuePaused: null });
  });

  it('a message: its wait (step, time, Sable\'s reason, cut short), never its sender or delivery', () => {
    const user = webItem({ id: 'u', ts: 1, type: 'user', text: 'hi', state: 'queued', steered: true,
      steerWait: { stepId: 't1', autoAt: 99, reason: 'Waiting for the interrupted turn to end.' + 'x'.repeat(400), extra: SECRET },
      phoneSender: { deviceId: SECRET, generation: 1 }, issuedUuid: SECRET, providerId: SECRET, issuedTo: { cwd: SECRET }, submitPrint: SECRET } as unknown as PhoneItem);
    expect(leaves(user, USER)).toEqual([]);
    expect(JSON.stringify(user)).not.toContain('SECRET');
    expect((user as { steerWait: { reason: string } }).steerWait.reason.length).toBe(240);
  });

  it('a step: the sub-agent\'s model and figures, a command\'s mark without its process, address or log', () => {
    const tool = webItem({ id: 't', ts: 1, type: 'tool', name: 'Agent', kind: 'agent', status: 'running', title: 'Explore', detail: {},
      model: 'claude-opus-5-5', endedAt: 5, stoppedBy: 'you', delegateReport: 'pending', delegateWait: 'budget', waitedMs: 3, workflow: { name: SECRET },
      result: { text: 'ok', agent: { taskId: SECRET, tokens: 10, steps: 2, durationMs: 30, background: 'running', limit: { window: 'week', resetsAt: 7 } }, images: [SECRET], file: { path: SECRET } },
      task: { id: 'k', kind: 'command', state: 'running', since: 1, serving: 'localhost:3311/' + SECRET, pid: 77, log: SECRET, lossTold: true },
      input: { command: SECRET }, handed: [{ path: SECRET }], delegateAttempt: { account: SECRET }, delegateDeliveryId: SECRET, check: { agent: 'codex' } } as unknown as PhoneItem);
    expect(leaves(tool, TOOL)).toEqual([]);
    expect(JSON.stringify(tool)).not.toContain('SECRET');
    expect(tool).toMatchObject({ model: 'claude-opus-5-5', result: { agent: { steps: 2, background: 'running' } }, task: { serving: true } });
  });

  it('attachments by name, kind, type and size; an account that is an email reads "another account" in Sable\'s sentences', () => {
    const table = [
      { in: { id: 'a', kind: 'file', name: 'D:\\work\\private\\notes.md', path: SECRET, size: 3, mime: 'text/markdown' }, out: { id: 'a', kind: 'file', name: 'notes.md', size: 3, mime: 'text/markdown' } },
      { in: { id: 'b', kind: 'image', name: 'shot.png', dataUrl: 'data:image/png;base64,' + SECRET, text: SECRET }, out: { id: 'b', kind: 'image', name: 'shot.png' } },
    ];
    for (const t of table) {
      expect((webItem({ id: 'u', ts: 1, type: 'user', text: 'hi', attachments: [t.in] } as unknown as PhoneItem) as { attachments: unknown[] }).attachments).toEqual([t.out]);
      expect(webQueue([{ id: 'q', text: 'later', createdAt: 1, attachments: [t.in] } as unknown as QueuedMessage])[0].attachments).toEqual([t.out]);
    }
    const names = deskNames(['Ultra1', 'person@example.com']);
    const said: [string, string][] = [['Moved to person@example.com', 'Moved to another account'], ['Back on Ultra1', 'Back on Ultra1']];
    for (const [text, sent] of said) {
      expect(webItem({ id: 'n', ts: 1, type: 'notice', variant: 'info', text, detail: text } as unknown as PhoneItem, names)).toMatchObject({ text: sent, detail: sent });
      expect(webItem({ id: 't', ts: 1, type: 'turn', error: text } as unknown as PhoneItem, names)).toMatchObject({ error: sent });
      expect(webQueue([{ id: 'q', text: 'later', createdAt: 1, steerWait: { reason: text } } as unknown as QueuedMessage], names)[0]).toMatchObject({ steerWait: { reason: sent } });
      expect(webTail({ session, items: [{ id: 'n', ts: 1, type: 'notice', variant: 'info', text }], permissions: [], questions: [], queue: [], todos: [] } as never, names).items[0]).toMatchObject({ text: sent });
    }
  });

  it('a queue: kept-by-hand and the reason a row waits, nothing of its delivery', () => {
    const rows = webQueue([{ id: 'q', text: 'later', createdAt: 1, byHand: true, steerWait: { reason: 'Delivery is on hold.' }, phoneSender: { deviceId: SECRET },
      issuedUuid: SECRET, issuedTo: { cwd: SECRET }, issuedPayload: { text: SECRET }, submitPrint: SECRET, submitId: SECRET, resend: true, until: { check: SECRET } } as unknown as QueuedMessage]);
    expect(leaves(rows, QUEUE)).toEqual([]);
    expect(JSON.stringify(rows)).not.toContain('SECRET');
    expect(rows[0]).toMatchObject({ byHand: true, steerWait: { reason: 'Delivery is on hold.' } });
  });
});
