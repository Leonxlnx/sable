import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { TimelineItem, UserItem } from '@shared/protocol';
import { UserMessage } from '@/features/timeline/User';

// The person's card with its waiting line, rendered in Node: the real component over a store that
// holds one running turn. No window, no clock of its own (the conversation's tick is fixed).
const NOW = 1_800_000_130_000;
const state = vi.hoisted(() => ({
  sessions: { chat: { status: 'running', provider: 'claude' } } as Record<string, { status: string; provider: string }>,
  data: { chat: { items: {} as Record<string, TimelineItem>, roots: [] as string[], caps: undefined } },
}));
vi.mock('@/state/store', () => ({
  useStore: Object.assign((select: (s: typeof state) => unknown) => select(state), { getState: () => state, subscribe: vi.fn() }),
}));
vi.mock('@/state/actions', () => ({ rewindTo: vi.fn() }));
vi.mock('@/features/timeline/ctx', () => ({ useTimeline: () => ({ sessionId: 'chat', stuck: { current: true } }) }));
vi.mock('@/features/timeline/util', async (original) => ({ ...(await original<object>()), useTick: () => NOW }));
vi.mock('@/features/timeline/Again', () => ({ MessageAgain: () => null }));
vi.mock('@/features/composer/flight', () => ({ landInTimeline: () => false }));
vi.mock('@/features/composer/settle', () => ({ afterSend: () => () => {}, sendInAir: () => false }));
vi.mock('@/components/CopyButton', () => ({ CopyButton: () => null }));
vi.mock('@/ui', async (original) => ({
  ...(await original<object>()),
  // The tooltip's words beside its control, so the markup says what the action costs.
  Tip: ({ label, children }: { label: ReactNode; children: ReactNode }) => createElement('span', { 'data-tip': String(label) }, children),
}));

const steer = (over: Partial<UserItem> = {}): UserItem => ({ type: 'user', id: 'steer', ts: NOW - 20_000, text: 'answer me', steered: true, state: 'queued', ...over });

function show(item: UserItem, rest: TimelineItem[] = []) {
  const all = [...rest, item];
  state.data.chat.items = Object.fromEntries(all.map((i) => [i.id, i]));
  state.data.chat.roots = all.filter((i) => !i.parentId).map((i) => i.id);
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  return renderToStaticMarkup(createElement(UserMessage, { item }));
}

const ask: TimelineItem = { type: 'user', id: 'ask', ts: NOW - 300_000, text: 'do the work', state: 'sent' };
const agent: TimelineItem = { type: 'tool', id: 'agent', ts: NOW - 130_000, name: 'Agent', kind: 'agent', title: 'Read the code', detail: {}, status: 'running' };

beforeEach(() => {
  state.sessions.chat = { status: 'running', provider: 'claude' };
  vi.restoreAllMocks();
});

it('says that a waiting message is steered and what it goes in after: nothing to press, no clock', () => {
  const html = show(steer({ steerWait: { stepId: 'agent', autoAt: NOW + 23_500 } }), [ask, agent]);
  expect(html).toContain('data-steered="true"');
  expect(html).toContain('aria-label="Steered, goes in after Read the code"');
  expect(html).toMatch(/steer-wait-word">Steered</);
  expect(html).toMatch(/steer-wait-label truncate">after Read the code</);
  for (const words of ['Send now', 'Sends in', 'Sending', 'steer-now', 'steer-wait-clock', '0:24', '2m 10s']) expect(html).not.toContain(words);
  // The line is the card's row's last child: under the card, inside the row that glides.
  expect(html.indexOf('class="steer-wait"')).toBeGreaterThan(html.indexOf('class="user-card"'));
});

it('never shows the bridge’s reason: the message still goes by itself', () => {
  const html = show(steer({ steerWait: { stepId: 'agent', reason: 'Automatic interruption limit reached.' } }), [ask, agent]);
  expect(html).not.toContain('Automatic interruption limit reached.');
  expect(html).toMatch(/steer-wait-label truncate">after Read the code</);
});

it('with no step known it goes in at the next step', () => {
  const html = show(steer({ steerWait: {} }), [ask]);
  expect(html).toContain('aria-label="Steered, goes in at the next step"');
});

it('reads the same for an agent the bridge does not interrupt for', () => {
  state.sessions.chat = { status: 'running', provider: 'codex' };
  const html = show(steer(), [ask, agent]);
  expect(html).toMatch(/steer-wait-label truncate">after Read the code</);
  expect(html).not.toContain('Send now');
});

it('shows no line once the agent took the message, under a queued message, or under a sub-agent’s', () => {
  expect(show(steer({ state: 'sent', steerWait: null }), [ask, agent])).not.toContain('steer-wait');
  expect(show(steer({ steered: false }), [ask, agent])).not.toContain('steer-wait');
  expect(show(steer({ parentId: 'agent', steerWait: {} }), [ask, agent])).not.toContain('steer-wait');
});
