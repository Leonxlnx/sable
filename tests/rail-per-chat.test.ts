/**
 * The side panel belongs to the chat: open in one chat, it is not open in another; each chat keeps
 * its own tab; home keeps its own; a chat that never opened it starts closed. A bounded memory of
 * 200 chats, least recently used out, kept with the UI state (state/rail-memory.ts, `setUi`).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { CLOSED, HOME_RAIL, RAIL_KEEP, railNext, railOf, railRecall, railRemember, railRestore, type RailMemory } from '@/state/rail-memory';
import { useStore } from '@/state/store';

describe('rail memory (pure)', () => {
  it('a chat never seen is closed on the Changes tab', () => {
    expect(railRecall([], 'a')).toEqual(CLOSED);
    expect(railRecall(undefined, 'a')).toEqual(CLOSED);
  });

  it('remembers per chat, newest last, and keeps at most 200', () => {
    let mem: RailMemory = [];
    for (let i = 0; i < RAIL_KEEP + 5; i++) mem = railRemember(mem, `s${i}`, { open: i % 2 === 0, tab: 'browser' });
    expect(mem.length).toBe(RAIL_KEEP);
    // The five oldest went.
    expect(railRecall(mem, 's0')).toEqual(CLOSED);
    expect(railRecall(mem, 's4')).toEqual(CLOSED);
    expect(railRecall(mem, 's6')).toEqual({ open: true, tab: 'browser' });
    // A use makes a chat the newest again: it outlives the others.
    mem = railRemember(mem, 's6', { open: true, tab: 'terminal' });
    expect(mem[mem.length - 1][0]).toBe('s6');
    for (let i = 0; i < RAIL_KEEP - 1; i++) mem = railRemember(mem, `t${i}`, CLOSED);
    expect(railRecall(mem, 's6')).toEqual({ open: true, tab: 'terminal' });
  });

  it('a change of chat brings that chat its own panel unless the change names one', () => {
    const mem = railRemember([], 'b', { open: true, tab: 'browser' });
    const toB = railNext({ key: 'a', open: false, tab: 'changes', mem }, { key: 'b' });
    expect(toB).toMatchObject({ open: true, tab: 'browser' });
    const toC = railNext({ key: 'b', open: true, tab: 'browser', mem: toB.mem }, { key: 'c' });
    expect(toC).toMatchObject({ open: false, tab: 'changes' });
    const toCOnTerminal = railNext({ key: 'b', open: true, tab: 'browser', mem: toB.mem }, { key: 'c', open: true, tab: 'terminal' });
    expect(toCOnTerminal).toMatchObject({ open: true, tab: 'terminal' });
  });

  it('a stored memory is cleaned, never trusted', () => {
    expect(railRestore('x')).toEqual([]);
    expect(railRestore([['a', { open: true, tab: 'nope' }], ['', { open: true }], [3, {}], ['b', { open: 'yes', tab: 'files' }]])).toEqual([
      ['a', { open: true, tab: 'changes' }],
      ['b', { open: false, tab: 'files' }],
    ]);
  });
});

describe('the store keeps the panel per chat', () => {
  beforeEach(() => {
    useStore.getState().setUi({ activeSessionId: null, railOpen: false, railTab: 'changes', railMemory: [] });
  });

  const ui = () => useStore.getState().ui;

  it('opening the panel in chat A leaves it closed in chat B, and A finds it again', () => {
    const { setUi } = useStore.getState();
    setUi({ activeSessionId: 'A' });
    setUi({ railOpen: true, railTab: 'browser' });
    setUi({ activeSessionId: 'B' });
    expect(ui().railOpen).toBe(false);
    expect(ui().railTab).toBe('changes');
    setUi({ railTab: 'terminal' });
    setUi({ activeSessionId: 'A' });
    expect(ui()).toMatchObject({ railOpen: true, railTab: 'browser' });
    setUi({ activeSessionId: 'B' });
    expect(ui()).toMatchObject({ railOpen: false, railTab: 'terminal' });
  });

  it('home keeps its own, and opening a chat on a tab opens that chat on it', () => {
    const { setUi } = useStore.getState();
    setUi({ activeSessionId: 'A', railOpen: true, railTab: 'files' });
    setUi({ activeSessionId: null });
    expect(ui().railOpen).toBe(false);
    expect(railRecall(ui().railMemory, HOME_RAIL)).toEqual(CLOSED);
    setUi({ activeSessionId: 'C', railOpen: true, railTab: 'context' });
    expect(ui()).toMatchObject({ railOpen: true, railTab: 'context' });
    expect(railOf(ui(), 'A')).toEqual({ open: true, tab: 'files' });
  });

  it('the shell reads the panel of the chat it shows, not of the one asked for', () => {
    const { setUi } = useStore.getState();
    setUi({ activeSessionId: 'A', railOpen: true, railTab: 'browser' });
    setUi({ activeSessionId: 'B' });
    // The view of A is still on screen for a frame under the veil: its panel stays A's.
    expect(railOf(ui(), 'A').open).toBe(true);
    expect(railOf(ui(), 'B').open).toBe(false);
  });

  it('a page asked for is stamped with the chat in view, and kept for that chat', () => {
    const { setUi } = useStore.getState();
    setUi({ activeSessionId: 'A', browserUrl: 'http://localhost:3000/' });
    expect(ui().browserFor).toBe('A');
    setUi({ browserUrl: 'http://localhost:3001/', browserFor: 'Z' });
    expect(ui().browserFor).toBe('Z');
    setUi({ browserUrl: undefined, browserFor: undefined });
  });
});
