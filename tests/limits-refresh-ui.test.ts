import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { AccountInfo, LimitsReport, ProviderInfo } from '@shared/protocol';
import { accountKey, applyEvent, useStore, type Store } from '../src/state/store';
import { ConnectCard } from '../src/features/connect/Connect';
import { AccountSwitcher } from '../src/features/accounts/Switcher';
import { readStaleFullLimits } from '../src/state/actions';
import { READING_FRESH_MS, READING_STALE_MS, staleReading } from '../src/features/usage/stale';

const menu = vi.hoisted(() => ({
  select: undefined as (() => void) | undefined,
  open: undefined as ((open: boolean) => void) | undefined,
  call: vi.fn(async (_method: string, _params: unknown) => []),
}));
vi.mock('@/lib/bridge', () => ({ bridge: { call: menu.call, on: vi.fn(), onStatus: vi.fn() } }));
vi.mock('@/lib/useNow', () => ({ useNow: () => Date.now() }));
vi.mock('@/features/usage', () => ({ LimitsGlance: () => null }));
vi.mock('@/state/store', async original => {
  const store = await original<typeof import('../src/state/store')>();
  return { ...store, useStore: Object.assign((select: (s: Store) => unknown) => select(store.useStore.getState()), store.useStore) };
});
vi.mock('@/ui', async original => {
  const pass = ({ children }: { children: ReactNode }) => children;
  return { ...await original<object>(), Menu: pass, MenuContent: pass, MenuTrigger: () => null, MenuSep: () => null,
    MenuItem: ({ children, onSelect }: { children: string; onSelect: () => void }) => {
      if (children === 'Refresh') menu.select = onSelect;
      return null;
    } };
});
vi.mock('radix-ui', async original => {
  const radix = await original<typeof import('radix-ui')>();
  return { ...radix, DropdownMenu: { ...radix.DropdownMenu, Root: ({ onOpenChange }: { onOpenChange: (open: boolean) => void }) => {
    menu.open = onOpenChange;
    return null;
  } } };
});

const account = (id: string, auth: AccountInfo['auth'] = { loggedIn: true }): AccountInfo =>
  ({ id, auth, provider: 'claude', label: id, isDefault: id === 'default' });
const setAccounts = (accounts: AccountInfo[]) => {
  const info: ProviderInfo = { id: 'claude', name: 'Claude Code', auth: { loggedIn: true }, installed: true, accounts };
  useStore.setState({ providers: { claude: info } });
};
afterEach(() => { menu.call.mockClear(); vi.useRealTimers(); });

it('the account-card Refresh sends force to the bridge for that account', () => {
  setAccounts([account('studio')]);
  renderToStaticMarkup(createElement(ConnectCard, { provider: 'claude' }));
  expect(menu.call).not.toHaveBeenCalled();
  menu.select!();
  expect(menu.call).toHaveBeenCalledWith('provider.limits', { provider: 'claude', accountId: 'studio', force: true });
});

it('shows the last signed-in row during a read and offers Sign in on a confirmed sign-out', () => {
  setAccounts([account('studio', { loggedIn: true, plan: 'Max', email: 'studio@example.invalid' })]);
  const provider = useStore.getState().providers.claude!;
  const card = () => renderToStaticMarkup(createElement(ConnectCard, { provider: 'claude' }));
  applyEvent({ type: 'provider.updated', provider: { ...provider, accounts: [account('studio', { loggedIn: false, checking: true })] } });
  expect(card()).toContain('studio@example.invalid');
  expect(card()).not.toContain('>Sign in<');
  setAccounts([account('studio', { loggedIn: false, checking: true })]);
  expect(card()).toContain('Checking sign-in');
  expect(card()).not.toContain('>Sign in<');
  applyEvent({ type: 'provider.updated', provider: { ...provider, accounts: [account('studio', { loggedIn: false })] } });
  expect(card()).toContain('>Sign in</button>');
});

it('opening the switcher and its pane spaces stale accounts and checks each at most once in ten minutes', async () => {
  vi.useFakeTimers();
  // `room` has room and a young reading: left alone. `old` has room too, but its reading is hours old; `lapsed`
  // was read before its window's reset passed: both no longer say how the account stands and are read again.
  const accounts = [account('default'), account('full'), account('room'), account('new'), account('out', { loggedIn: false }),
    account('key', { loggedIn: true, method: 'api_key' }), account('unmetered'), account('old'), account('lapsed')];
  setAccounts(accounts);
  const now = Date.now();
  const roomy = new Set(['room', 'old', 'lapsed']);
  const reports = accounts.map(({ id }): LimitsReport => ({ provider: 'claude', accountId: id, history: {}, pace: {},
    readAt: now - (id === 'new' ? 60_000 : id === 'old' ? 3 * 3600_000 : 700_000), planLimits: id !== 'unmetered',
    limits: [{ id: 'model_Fable', label: 'Weekly Fable', percent: roomy.has(id) ? 40 : 100, ...(id === 'lapsed' ? { resetsAt: now - 60_000 } : {}) }] }));
  useStore.setState({ limitReports: Object.fromEntries(reports.map(r => [accountKey('claude', r.accountId), r])) });
  renderToStaticMarkup(createElement(AccountSwitcher));
  expect(menu.call).not.toHaveBeenCalled();
  menu.open!(true);
  const read = (accountId: string) => ['provider.limits', { provider: 'claude', accountId, force: true, quiet: true }];
  const pane = () => readStaleFullLimits({ provider: 'claude', accountId: 'full' });
  void pane();
  await vi.advanceTimersByTimeAsync(0);
  expect(menu.call.mock.calls).toEqual([read('default')]);
  await vi.advanceTimersByTimeAsync(4000);
  expect(menu.call.mock.calls[1]).toEqual(read('full'));
  await vi.advanceTimersByTimeAsync(8000);
  expect(menu.call.mock.calls).toEqual([read('default'), read('full'), read('old'), read('lapsed')]);
  menu.open!(false);
  menu.open!(true);
  await pane();
  expect(menu.call).toHaveBeenCalledTimes(4);
  await vi.advanceTimersByTimeAsync(591_999);
  await pane();
  expect(menu.call).toHaveBeenCalledTimes(4);
  await vi.advanceTimersByTimeAsync(1);
  await pane();
  expect(menu.call).toHaveBeenCalledTimes(5);
});

it('a reading is stale when it holds work back, a window reset since, or it is hours old', () => {
  const now = 1_800_000_000_000;
  const week = (resetsAt?: number) => [{ id: 'seven_day', label: 'Week', percent: 40, ...(resetsAt ? { resetsAt } : {}) }];
  expect(staleReading(undefined, week(), true, now)).toBe(false);
  expect(staleReading(now - READING_FRESH_MS, week(), true, now)).toBe(false);
  expect(staleReading(now - READING_FRESH_MS - 1, week(), true, now)).toBe(true);
  expect(staleReading(now - READING_FRESH_MS - 1, week(), false, now)).toBe(false);
  expect(staleReading(now - READING_STALE_MS, week(), false, now)).toBe(false);
  expect(staleReading(now - READING_STALE_MS - 1, week(), false, now)).toBe(true);
  // A reset ahead changes nothing; one that passed after the reading does; one the reading already followed does not.
  expect(staleReading(now - 3_600_000, week(now + 60_000), false, now)).toBe(false);
  expect(staleReading(now - 3_600_000, week(now - 60_000), false, now)).toBe(true);
  expect(staleReading(now - 3_600_000, week(now - 2 * 3_600_000), false, now)).toBe(false);
});

it('opening the switcher reads the signed-in accounts never read, first and one at a time, once per opening', async () => {
  vi.useFakeTimers();
  // Past the spacing the test before left behind (the queue is the module's own).
  vi.setSystemTime(Date.now() + 3_600_000);
  // `seen` has a young reading; `blank` and `blank2` were never read; `out` and `key` are never read either but cannot be.
  const accounts = [account('seen'), account('blank'), account('out', { loggedIn: false }), account('key', { loggedIn: true, method: 'api_key' }), account('blank2')];
  setAccounts(accounts);
  const now = Date.now();
  useStore.setState({ limitReports: { [accountKey('claude', 'seen')]: { provider: 'claude', accountId: 'seen', history: {}, pace: {}, readAt: now - 60_000, planLimits: true, limits: [{ id: 'five_hour', label: '5-hour limit', percent: 10 }] } } });
  renderToStaticMarkup(createElement(AccountSwitcher));
  const read = (accountId: string) => ['provider.limits', { provider: 'claude', accountId, force: true, quiet: true }];
  menu.open!(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(menu.call.mock.calls).toEqual([read('blank')]);
  await vi.advanceTimersByTimeAsync(4000);
  expect(menu.call.mock.calls).toEqual([read('blank'), read('blank2')]);
  // The bridge left them unanswered (dormant): opening again a moment later asks nothing.
  menu.open!(false);
  menu.open!(true);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(menu.call).toHaveBeenCalledTimes(2);
  // A view that only refreshes stale readings never reads the unread ones.
  await vi.advanceTimersByTimeAsync(READING_FRESH_MS);
  await readStaleFullLimits();
  expect(menu.call).toHaveBeenCalledTimes(2);
});
