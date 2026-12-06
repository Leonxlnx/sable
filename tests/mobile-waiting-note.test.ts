/**
 * The phone's waiting notification follows the chat's prompts (review of 0.3.0, mobile 5): when one of
 * two waiting prompts is answered on the desktop, the chat still waits, and its notification is said
 * again, silently, from the prompt that remains. A chat deleted on the desktop takes its notification
 * and its waiting bookkeeping with it (mobile 8). The watcher itself lives in mobile/src/App.tsx.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PermissionRequest, QuestionRequest } from '@shared/protocol';

const { goneChats, promptsKey, waitingNote, WaitingNotes } = await import('../mobile/src/lib/notes');

const perm = (id: string, sessionId: string, title: string) => ({ id, sessionId, toolName: 'Bash', title, options: [] }) as unknown as PermissionRequest;
const NONE: QuestionRequest[] = [];

describe('a waiting notification follows the prompts that wait', () => {
  it('a chat whose prompt set changed while it still waits is said again from what remains', () => {
    const w = new WaitingNotes();
    const both = { permissions: [perm('p1', 'a', 'Run the build'), perm('p2', 'a', 'Delete the cache')], questions: NONE };
    w.posted('a', both);
    expect(waitingNote('a', both).text).toBe('Run the build (2 waiting)');
    const waiting = { a: { status: 'awaiting' as const } };
    // Nothing changed: nothing is said again.
    expect(w.changed(waiting, both)).toEqual([]);
    // The first is answered on the desktop: the chat still waits, on the second.
    const second = { permissions: [both.permissions[1]], questions: NONE };
    expect(w.changed(waiting, second)).toEqual(['a']);
    expect(waitingNote('a', second).text).toBe('Delete the cache');
    expect(w.changed(waiting, second)).toEqual([]);
    // Another chat's prompts change nothing here.
    expect(w.changed(waiting, { permissions: [...second.permissions, perm('p3', 'b', 'Other')], questions: NONE })).toEqual([]);
  });

  it('none left while the status still says waiting: its end clears it, nothing says "Waiting for you"', () => {
    const w = new WaitingNotes();
    const one = { permissions: [perm('p1', 'a', 'Run the build')], questions: NONE };
    w.posted('a', one);
    expect(w.changed({ a: { status: 'awaiting' } }, { permissions: [], questions: NONE })).toEqual([]);
    // No longer waiting: forgotten.
    expect(w.changed({ a: { status: 'running' } }, one)).toEqual([]);
    expect(w.has('a')).toBe(false);
  });

  it('keys a chat by its own prompts only', () => {
    const p = { permissions: [perm('p1', 'a', 'x'), perm('p2', 'b', 'y')], questions: NONE };
    expect(promptsKey('a', p)).toBe('p1');
    expect(promptsKey('c', p)).toBe('');
  });
});

describe('a chat deleted on the desktop', () => {
  it('is gone from the list: its notification and bookkeeping go', () => {
    expect(goneChats({ a: 1, b: 1, c: 1 }, { a: 1, c: 1 })).toEqual(['b']);
    expect(goneChats({ a: 1 }, { a: 1, d: 1 })).toEqual([]);
    const app = readFileSync('mobile/src/App.tsx', 'utf8');
    expect(app).toMatch(/for \(const id of goneChats\(previous, sessions\)\) \{\s*clearNotification\(id\);\s*limitSaid\.delete\(id\);\s*waiting\.forget\(id\);/);
    // The watcher says a waiting chat again when its prompts change, silently.
    expect(app).toMatch(/for \(const id of waiting\.changed\(sessions, pending\)\) \{[\s\S]{0,400}?sayWaiting\(id, true\);/);
    // Never for the chat on screen (its notification was taken away), nor once it was read.
    expect(app).toMatch(/if \(inForeground\(\) && id === top\) \{\s*waiting\.forget\(id\);/);
    expect(app).toMatch(/if \(prior\.unread && !s\.unread\) \{\s*clearNotification\(s\.id\);\s*waiting\.forget\(s\.id\);/);
  });
});
