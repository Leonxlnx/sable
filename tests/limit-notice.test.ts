import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { LimitNotice } from '../src/features/accounts/LimitNotice';
import type { NoticeItem } from '../shared/protocol';

const state = vi.hoisted(() => ({
  ui: { activeSessionId: 'chat' }, sessions: { chat: { provider: 'claude', status: 'idle' } },
  providers: { claude: { accounts: [{ id: 'other', label: 'Studio', auth: { loggedIn: true } }, { id: 'third', label: 'Work', auth: { loggedIn: true } }] } } as Record<string, unknown>,
  limits: {} as Record<string, unknown>, limitReports: {} as Record<string, unknown>, settings: {}, data: {} as Record<string, unknown>,
}));
vi.mock('../src/state/store', () => ({ useStore: (select: (s: typeof state) => unknown) => select(state), accountKey: (p: string, a?: string) => `${p}:${a ?? 'default'}` }));
vi.mock('../src/state/hooks', () => ({ accountName: (a: {label: string}) => a.label, useLimitLevel: () => 'cap', useLimitsReport: () => undefined }));
vi.mock('../src/lib/useNow', () => ({ useNow: Date.now }));
vi.mock('../src/features/usage/LimitReset', () => ({ useResets: () => undefined, useResetOffers: () => undefined }));
vi.mock('../src/features/usage/ResetInAgent', () => ({ useResetInAgent: () => undefined }));
vi.mock('../src/state/actions', () => ({}));
vi.mock('../src/features/composer/SpareStrip', () => ({ SpareClock: () => null }));

const render = (limit: NoticeItem['limit']) => renderToStaticMarkup(createElement(LimitNotice, {
  item: { id: 'refusal', ts: 1, type: 'notice', text: 'Limit', variant: 'error', limit },
}));
it('offers the selected account even with a full unrelated model week', () => {
  expect(render({ provider: 'claude', next: 'other', window: 'Weekly · Fable' })).toContain('Continue with Studio');
});
it('explains an empty selection only after the server decides', () => {
  expect(render({ window: 'Weekly · Fable' })).not.toContain('No other account has room');
  expect(render({ provider: 'claude', window: 'Weekly · Fable' })).toContain('No other account has room');
});

it('names the first account on its key and keeps the others for the menu beside it', () => {
  const html = render({ provider: 'claude', next: 'other', others: ['third'], window: '5-hour limit' });
  expect(html).toContain('Continue with Studio');
  expect(html).toContain('aria-label="Other ways to continue"');
});
it('offers another model on the same account when only the chat model own week is full', () => {
  const week = (id: string, label: string, percent: number) => ({ id, label, percent, windowMins: 10_080, resetsAt: Date.now() + 86_400_000 });
  state.limits['demo:held'] = [{ id: 'five_hour', label: '5-hour limit', percent: 30, windowMins: 300, resetsAt: Date.now() + 3_600_000 }, week('seven_day', 'Weekly · all models', 50), week('seven_day_large', 'Weekly · Demo Large', 100)];
  state.providers.demo = { accounts: [{ id: 'held', label: 'Max 3', auth: { loggedIn: true } }] };
  state.sessions = { chat: { provider: 'demo', status: 'idle', model: 'demo-large', accountId: 'held' } } as typeof state.sessions;
  state.data.chat = { caps: { models: [{ id: 'demo-large', name: 'Demo Large' }, { id: 'demo-mini', name: 'Demo Mini' }] } };
  const html = render({ provider: 'demo', accountId: 'held', window: 'Weekly · Demo Large', resetsAt: Date.now() + 86_400_000 });
  expect(html).toContain('Continue with Demo Mini');
  // No other account has room: the reset stays offered beside it.
  expect(html).toContain('Continue at reset');
});
