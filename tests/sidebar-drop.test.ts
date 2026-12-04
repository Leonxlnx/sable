/**
 * The owner (4 Dec): "sidebar chats und folders rearrange und dann loslassen passiert nix für 5s und
 * dann aufeinmal verschoben". A drop is the person's own arrangement, but the list held its order
 * while the pointer was over it (`holdGroups`, for orders that change by themselves) and read the
 * store a task late: the folder went back to its old place on release and moved only when the
 * pointer left the list. The drop now lands in its frame (`personArranged`, flushSync) and the held
 * list takes the new arrangement (`arrangedHold`), while every folder's chats keep the order the
 * person sees; the bridge's answer, the same order, moves nothing again.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FolderGroup, Project, SessionMeta } from '@shared/protocol';
import { arrangedHold, buildGroups, holdGroups } from '@/features/sidebar/groups';

const s = (id: string, cwd: string, over: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, provider: 'claude', cwd, title: id, titleSource: 'auto', model: 'm', mode: 'default', status: 'idle', createdAt: 0, updatedAt: 0, usage: {}, ...over }) as SessionMeta;
const map = (...list: SessionMeta[]) => Object.fromEntries(list.map((x) => [x.id, x]));
const p = (dir: string, order: number, over: Partial<Project> = {}): Project => ({ path: dir, name: dir.split('/').pop()!, order, ...over }) as Project;
const ids = (list: SessionMeta[]) => list.map((x) => x.id);
const names = (g: ReturnType<typeof buildGroups>) => g.top.map((e) => (e.kind === 'folder' ? e.folder.name : e.key));

const A = 'D:/code/alpha';
const B = 'D:/code/beta';
const C = 'D:/code/gamma';

describe('the person\'s own drop lands at once, also while the list holds its order', () => {
  it('a folder dropped in a new place stands there, its chats in the order the person saw', () => {
    const chats = [s('a1', A, { updatedAt: 3 }), s('a2', A, { updatedAt: 2 }), s('b1', B, { updatedAt: 1 }), s('c1', C, { updatedAt: 1 })];
    const shown = buildGroups(map(...chats), [p(A, 0), p(B, 1), p(C, 2)]);
    expect(names(shown)).toEqual(['alpha', 'beta', 'gamma']);
    // Meanwhile a turn in a2 ended (it would go to the top of alpha): held, the person still sees a1, a2.
    const ticked = chats.map((c) => (c.id === 'a2' ? { ...c, updatedAt: 9 } : c));
    // The person drops alpha last: the store holds the new manual order.
    const dropped = buildGroups(map(...ticked), [p(A, 2), p(B, 0), p(C, 1)]);
    expect(names(dropped)).toEqual(['beta', 'gamma', 'alpha']);
    // Before: the hold kept the old order, so the drop went back to its place until the pointer left.
    expect(names(holdGroups(shown, dropped))).toEqual(['alpha', 'beta', 'gamma']);
    // Now: the drop stands, and alpha's chats keep the order on screen.
    const now = arrangedHold(shown, dropped);
    expect(names(now)).toEqual(['beta', 'gamma', 'alpha']);
    const alpha = now.top.find((e) => e.key.includes('alpha'));
    expect(alpha?.kind === 'folder' && ids(alpha.folder.sessions)).toEqual(['a1', 'a2']);
    // The bridge's answer, the same order (renumbered), changes nothing while held.
    const answered = buildGroups(map(...ticked), [p(A, 7), p(B, 3), p(C, 5)]);
    expect(names(holdGroups(now, answered))).toEqual(['beta', 'gamma', 'alpha']);
  });

  it('a folder taken out of a project stands where it was let go, not first', () => {
    const sets: FolderGroup[] = [{ id: 'g1', name: 'Work', order: 0 } as FolderGroup];
    const chats = [s('a1', A), s('b1', B), s('c1', C)];
    const shown = buildGroups(map(...chats), [p(A, 0, { group: 'g1' }), p(B, 1, { group: 'g1' }), p(C, 1)], 'manual', sets);
    expect(names(shown)).toEqual(['group:g1', 'gamma']);
    // beta out of the project, after it.
    const out = buildGroups(map(...chats), [p(A, 0, { group: 'g1' }), p(B, 1), p(C, 2)], 'manual', sets);
    expect(names(out)).toEqual(['group:g1', 'beta', 'gamma']);
    // Held, a folder new to the top came first.
    expect(names(holdGroups(shown, out))).toEqual(['beta', 'group:g1', 'gamma']);
    expect(names(arrangedHold(shown, out))).toEqual(['group:g1', 'beta', 'gamma']);
  });

  it('the list takes the arrangement from the store in the frame of the drop, past its lag and its hold', () => {
    const src = readFileSync(path.join(__dirname, '../src/features/sidebar/Sidebar.tsx'), 'utf8').replace(/\r\n/g, '\n');
    expect(src).toContain('const take = () => flushSync(() => setOwn({ groups: selectGroups(useStore.getState()), over: liveRef.current }));');
    expect(src).toContain('if (mine) return holding ? arrangedHold(shownRef.current, mine) : mine;');
    // Every way the person arranges the list says so: a drop at the top, into a project, inside one, out of one.
    const arranged = src.slice(src.indexOf('// ── the manual order ──'));
    expect(arranged.match(/personArranged\(\);/g)?.length).toBeGreaterThanOrEqual(4);
    // The setting a drop switches to (manual) is the store's at once, so a list sorted by activity shows the drop too.
    const actions = readFileSync(path.join(__dirname, '../src/state/actions.ts'), 'utf8').replace(/\r\n/g, '\n');
    expect(actions).toContain("useStore.setState({ projects, groups, chatsOrder, ...(manual ? { settings: { ...s.settings, folderOrder: 'manual' as const } } : {}) });");
  });
});
