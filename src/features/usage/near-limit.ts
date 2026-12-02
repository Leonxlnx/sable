import { DEFAULT_ACCOUNT, type AccountInfo, type ProviderId, type RateLimit } from '@shared/protocol';
import { windowModel } from '@shared/limit-windows';
import { PROVIDER_NAME } from '@/art/Logo';
import { accountName, limitLevel, type LimitLevel } from '@/state/hooks';
import { accountKey, useStore } from '@/state/store';
import { windowPhrase } from './LimitReset';
import { usedPercent } from './words';

/**
 * In-app warnings as an account nears its plan limits: one toast when a window reaches 80%, a
 * stronger one when it is used up. Once per crossing: nothing repeats while the window stays
 * there, and a window that cools below 70% (or resets) can warn again. Claude Code and Codex alike.
 *
 * With several accounts of one agent, Sable spends them down on purpose (`shared/use-first.ts`: the
 * one whose unused week ends soonest first, then the next at a limit), so one account nearing its
 * limit is not news while another signed-in account of that agent still has room. An account warns
 * only when none does.
 *
 * What was already true before this launch is not news: the levels the window starts with (the
 * bridge's cached figures that come with `app.hello`) and any reading made before the watch began
 * (a report's `readAt`) are taken as told, silently. Only a crossing seen during this run warns.
 */

const STAY_BELOW = 70;

type Tone = Exclude<LimitLevel, undefined>;
const rank = (t: LimitLevel) => (t === 'cap' ? 2 : t === 'near' ? 1 : 0);

/** The last tone announced per account (`accountKey`) since it was last quiet. */
const announced = new Map<string, Tone>();

/** When the watch began: a reading older than this was made before this launch. */
let startedAt = 0;

/** The live windows, tightest first (a reset that has passed no longer counts, as in `limitLevel`). */
function liveWindows(limits: RateLimit[] | undefined, now: number): RateLimit[] {
  return (limits ?? []).filter((l) => !(l.resetsAt && l.resetsAt <= now)).sort((a, b) => b.percent - a.percent);
}

function announce(provider: ProviderId, info: { name?: string; accounts?: AccountInfo[] } | undefined, account: AccountInfo | undefined, window: RateLimit, tone: Tone) {
  const who = (info?.accounts?.length ?? 0) > 1 ? accountName(account) : undefined;
  const subject = `${info?.name ?? PROVIDER_NAME[provider]}${who ? ` (${who})` : ''}`;
  const text =
    tone === 'cap' ? `${subject} has used up ${windowPhrase(window)}` : `${subject} has used ${usedPercent(window, Date.now())}% of ${windowPhrase(window)}`;
  useStore.getState().toast(text, tone === 'cap' ? 'error' : 'warn');
}

/** `quiet`: take every level as told without a toast (what the window starts with). */
function check(quiet = false) {
  const s = useStore.getState();
  const now = Date.now();
  for (const provider of Object.keys(s.providers) as ProviderId[]) {
    const info = s.providers[provider];
    const accounts: (AccountInfo | undefined)[] = info?.accounts?.length ? info.accounts : [undefined];
    // The same read `useLimitLevel` uses: an empty answer does not erase what the bridge remembers.
    const limitsOf = (account: AccountInfo | undefined) => {
      const key = accountKey(provider, account?.id ?? DEFAULT_ACCOUNT);
      const known = s.limitReports[key]?.limits;
      return known?.length ? known : s.limits[key];
    };
    // Accounts that still have room: signed in, their limits read, none of the windows of every model
    // near. One model's own week full leaves the account open to the others: it still takes work (N7:
    // a sub-agent's full Demo Deep week made the chat's own account count as full, so a second
    // account's cap was announced beside the limit card that offered that very account).
    const shared = (limits: RateLimit[] | undefined) => limits?.filter((l) => !windowModel(l));
    const roomy = accounts.filter((a) => (a ? a.auth.loggedIn : !!info?.auth.loggedIn) && liveWindows(shared(limitsOf(a)), now).length > 0 && !limitLevel(shared(limitsOf(a)), now));
    for (const account of accounts) {
      const key = accountKey(provider, account?.id ?? DEFAULT_ACCOUNT);
      const limits = limitsOf(account);
      const windows = liveWindows(limits, now);
      const before = announced.get(key);
      const level = limitLevel(limits, now);

      if (!level) {
        if (before && (before === 'cap' || (windows[0]?.percent ?? 0) < STAY_BELOW)) announced.delete(key);
        continue;
      }
      // Already said this, or something worse: nothing new to tell.
      if (before && rank(before) >= rank(level)) continue;
      // Another account of this agent takes over: said only once none has room (nothing is marked as told).
      if (roomy.some((a) => a !== account)) continue;
      announced.set(key, level);
      const read = s.limitReports[key]?.readAt;
      if (quiet || (read !== undefined && read < startedAt)) continue;
      const top = windows[0];
      if (top) announce(provider, info, account, top, level);
    }
  }
}

/** Starts the warnings (once, from the app shell). Returns the function that stops them. */
export function watchLimitWarnings(): () => void {
  startedAt = Date.now();
  // Started after hello (a reload of the module): what is there now was known before.
  check(useStore.getState().ready);
  const unsubscribe = useStore.subscribe((s, prev) => {
    // Hello's own figures are the start, not a crossing.
    if (s.ready && !prev.ready) check(true);
    else if (s.limits !== prev.limits || s.limitReports !== prev.limitReports || s.providers !== prev.providers) check();
  });
  return () => {
    unsubscribe();
    announced.clear();
  };
}
