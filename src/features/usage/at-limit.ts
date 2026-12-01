import type { AppSettings } from '@shared/protocol';

/**
 * What Sable does when a chat meets a plan limit, with the settings as they are, in one or two plain
 * sentences: the line under the Settings › Usage table. One rule per setting, in the order the
 * bridge applies them (`server/core/limit-policy.ts`): credits where allowed, then the next account,
 * then the card that asks; a big chat's context on a move (`moveContext`).
 */
export function atLimitLine(
  settings: Pick<AppSettings, 'continueAtLimit' | 'continueAtReset' | 'accountsBy' | 'moveContext'>,
  opts: { creditsOn?: readonly string[]; severalAccounts?: boolean } = {},
): string {
  const parts: string[] = [];
  const credits = opts.creditsOn ?? [];
  if (credits.length) parts.push(`At a limit ${credits.length === 1 ? credits[0] : 'the accounts with credits allowed'} ${credits.length === 1 ? 'goes on with credits' : 'go on with credits'} first.`);
  const lead = credits.length ? 'Otherwise' : 'At a limit';
  if (settings.continueAtLimit && opts.severalAccounts !== false) {
    const order = settings.accountsBy === 'manual' ? 'in your order' : 'the one whose week ends soonest first';
    parts.push(`${lead} the chat moves by itself to the next account with room for its model, ${order}.`);
  } else if (settings.continueAtReset) {
    parts.push(`${lead} the chat waits for the reset and then carries on by itself.`);
  } else {
    parts.push(`${lead} the chat stops and its card offers another account, another model or the reset.`);
  }
  if (opts.severalAccounts !== false)
    parts.push(settings.moveContext === 'whole' ? 'A big chat brings its whole conversation when it moves.' : 'A big chat that cannot compact first goes on from a summary when it moves.');
  return parts.join(' ');
}
