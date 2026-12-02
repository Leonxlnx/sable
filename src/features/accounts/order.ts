import { useMemo, useRef } from 'react';
import type { AccountCap, AccountInfo, ProviderId, RateLimit } from '@shared/protocol';
import { useFirst, type UseFirstRank } from '@shared/use-first';
import { isApiKey } from '@/features/usage/format';
import { planSize } from '@/features/usage/plans';
import { useNow } from '@/lib/useNow';
import { accountKey, useStore } from '@/state/store';

/**
 * An agent's accounts in the order to use them (`shared/use-first.ts`): the one whose unused week
 * ends soonest first, so the least expires unused. The same order the bridge moves a chat by at a
 * limit (`AppSettings.accountsBy`, 'useFirst' unless the person keeps their own order).
 */
export interface OrderInput {
  account: AccountInfo;
  limits?: RateLimit[];
  /** Billed per token (an API key): no week to use up. */
  unmetered?: boolean;
}

export function useFirstRanks(provider: ProviderId, inputs: OrderInput[], caps: Partial<Record<string, AccountCap>> | undefined, now: number): UseFirstRank[] {
  return useFirst(
    inputs.map((i) => ({
      id: i.account.id,
      signedIn: i.account.auth.loggedIn,
      planLimits: i.unmetered ? false : undefined,
      limits: i.limits,
      cap: caps?.[`${provider}:${i.account.id}`],
      weight: planSize(provider, i.account.auth)?.weight,
    })),
    now,
  );
}

/** How long until a time, in the fewest characters a row has room for: "45m", "27h", "3d". */
export function shortUntil(at: number | undefined, now: number): string {
  if (!at || at <= now) return '';
  const mins = (at - now) / 60_000;
  if (mins < 60) return `${Math.max(1, Math.round(mins))}m`;
  if (mins < 48 * 60) return `${Math.round(mins / 60)}h`;
  return `${Math.round(mins / 1440)}d`;
}

/** What a row's end-of-week figure means, for its tooltip and for screen readers. */
export function rankWords(r: UseFirstRank | undefined, now: number): string {
  if (!r) return '';
  const ends = shortUntil(r.expiresAt, now);
  if (r.state === 'now') return ends ? `Week ends in ${ends}; what is unused then is gone` : '';
  if (r.state === 'held') return r.until ? `Held for ${shortUntil(r.until, now)}` : 'Held by a full window';
  if (r.state === 'spent') return ends ? `Used up; back in ${ends}` : 'Used up';
  return '';
}

/**
 * A list keeps the order it opened with. The switcher reads an account when its row is pointed at
 * and a stale one a few seconds after the last, and by use first every answer moved rows: the row
 * under the pointer traded places with its neighbour, and the click meant for one account landed
 * on another. Rows already shown stay where they stood, new ones come after them in their own
 * order, and the next time the list opens it takes the order of the day. Pure.
 */
export function heldOrder<T>(held: readonly string[] | undefined, list: readonly T[], idOf: (row: T) => string): T[] {
  if (!held?.length) return [...list];
  const place = new Map(held.map((id, i) => [id, i]));
  const known = list.filter((r) => place.has(idOf(r))).sort((a, b) => place.get(idOf(a))! - place.get(idOf(b))!);
  return [...known, ...list.filter((r) => !place.has(idOf(r)))];
}

/**
 * `heldOrder` for a mounted list: the order of its first render, later rows appended. `on` false
 * (the person's own order, which they change by hand) holds nothing and forgets what was held.
 */
export function useHeldOrder<T>(list: readonly T[], idOf: (row: T) => string, on = true): readonly T[] {
  const held = useRef<string[] | undefined>(undefined);
  if (!on) {
    held.current = undefined;
    return list;
  }
  const out = heldOrder(held.current, list, idOf);
  held.current = out.map(idOf);
  return out;
}

const idOfAccount = (a: AccountInfo) => a.id;

/**
 * An agent's accounts as every list shows them: by what to use first (`AppSettings.accountsBy`,
 * unless the person keeps their own order: then as given), with each account's rank for the
 * end-of-week figure. One rule for the short list and the long one. By use first the order is the
 * one the list opened with (`heldOrder`); the ranks and figures follow every reading.
 */
export function useAccountOrder(provider: ProviderId, accounts: AccountInfo[]): { list: AccountInfo[]; rank: Map<string, UseFirstRank> } {
  const reports = useStore((s) => s.limitReports);
  const live = useStore((s) => s.limits);
  const byUseFirst = useStore((s) => s.settings.accountsBy !== 'manual');
  const caps = useStore((s) => s.settings.accountCaps);
  const now = useNow();
  const ordered = useMemo(() => {
    const inputs = accounts.map((account) => {
      const key = accountKey(provider, account.id);
      const known = reports[key]?.limits;
      return { account, limits: known?.length ? known : live[key], unmetered: reports[key]?.planLimits === false || isApiKey(account.auth) };
    });
    const ranks = useFirstRanks(provider, inputs, caps, now);
    const rank = new Map(ranks.map((r) => [r.id, r]));
    if (!byUseFirst) return { list: accounts, rank };
    const place = new Map(ranks.map((r, i) => [r.id, i]));
    return { list: [...accounts].sort((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0)), rank };
  }, [provider, accounts, reports, live, byUseFirst, caps, now]);
  const list = useHeldOrder(ordered.list, idOfAccount, byUseFirst);
  return list === ordered.list ? ordered : { list: list as AccountInfo[], rank: ordered.rank };
}
