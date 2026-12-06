import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { AccountInfo, ProviderInfo, RateLimit } from '@shared/protocol';
import { accountKey, useStore, type Store } from '../src/state/store';
import { accountFigure } from '../src/features/usage/columns';
import { useModelInUse, useWindows } from '../src/features/accounts/Figures';
import { SessionAccount } from '../src/features/accounts/SessionAccount';

/**
 * 0.3.3 review #5: the session header's account menu read the chat's raw model field. A chat whose model field is
 * empty while the agent's default is known (Fable, here) showed the shared week (35%) in that menu while the footer
 * and the switcher, which resolve the default (`useModelInUse`), showed Fable's week (85%) for the same account.
 * The menu is rendered here as it opens (Radix's menu parts pass their children through).
 */
vi.mock('@/lib/bridge', () => ({ bridge: { call: vi.fn(async () => undefined), on: vi.fn(), onStatus: vi.fn() } }));
vi.mock('@/lib/useNow', () => ({ useNow: () => Date.now() }));
vi.mock('@/state/store', async (original) => {
  const store = await original<typeof import('../src/state/store')>();
  return { ...store, useStore: Object.assign((select: (s: Store) => unknown) => select(store.useStore.getState()), store.useStore) };
});
vi.mock('@/ui', async (original) => {
  const pass = ({ children }: { children?: ReactNode }) => children ?? null;
  return { ...(await original<object>()), Tip: pass, Spinner: () => null };
});
vi.mock('radix-ui', async (original) => {
  const radix = await original<typeof import('radix-ui')>();
  const pass = ({ children }: { children?: ReactNode }) => children ?? null;
  const row = ({ children }: { children?: ReactNode }) => createElement('div', { className: 'row' }, children);
  return { ...radix, DropdownMenu: { Root: pass, Trigger: pass, Portal: pass, Content: pass, Item: row, Label: pass, Separator: () => null } };
});

const account = (id: string): AccountInfo => ({ id, auth: { loggedIn: true, plan: 'Max' }, provider: 'claude', label: id === 'default' ? 'Home' : 'Studio', isDefault: id === 'default' });
const H = 3_600_000;

beforeEach(() => {
  const now = Date.now();
  const limits: RateLimit[] = [
    { id: 'five_hour', label: '5-hour limit', percent: 10, resetsAt: now + 2 * H },
    { id: 'seven_day', label: 'Weekly limit', percent: 35, resetsAt: now + 50 * H },
    { id: 'model_Fable', label: 'Weekly · Fable', percent: 85, resetsAt: now + 50 * H },
  ];
  const info: ProviderInfo = { id: 'claude', name: 'Claude Code', auth: { loggedIn: true }, installed: true, accounts: [account('default'), account('studio')] };
  const s = useStore.getState();
  useStore.setState({
    providers: { claude: info },
    sessions: { chat: { id: 'chat', provider: 'claude', model: '', accountId: 'studio', status: 'idle' } as never },
    settings: { ...s.settings, defaultModels: { claude: 'claude-fable-5' } },
    limits: { [accountKey('claude', 'studio')]: limits, [accountKey('claude', 'default')]: limits },
    ui: { ...s.ui, activeSessionId: 'chat' },
  });
});

it('the session menu’s row reads the figure the footer reads for a chat whose model field is empty', () => {
  function Footer() {
    return `${accountFigure(useWindows('claude', 'studio'), useModelInUse('claude'), Date.now())?.pct}%`;
  }
  const footer = renderToStaticMarkup(createElement(Footer));
  expect(footer).toBe('85%');
  const header = renderToStaticMarkup(createElement(SessionAccount, { sessionId: 'chat' }));
  // Both accounts' rows (same windows here) read Fable's week, as the footer does; never the shared week's 35%.
  const figures = [...header.matchAll(/acs-pct num"[^>]*>(\d+)%/g)].map((m) => m[1]);
  expect(figures).toEqual(['85', '85']);
  // And the header's own word: Fable's week holds back the model in use, so it is near its limit.
  expect(header).toContain('Near limit');
});

it('a chat with its own model keeps it, whatever the default', () => {
  const s = useStore.getState();
  useStore.setState({ sessions: { chat: { ...s.sessions.chat!, model: 'claude-opus-5' } } });
  const header = renderToStaticMarkup(createElement(SessionAccount, { sessionId: 'chat' }));
  const figures = [...header.matchAll(/acs-pct num"[^>]*>(\d+)%/g)].map((m) => m[1]);
  expect(figures).toEqual(['35', '35']);
  expect(header).not.toContain('Near limit');
});
