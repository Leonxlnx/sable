import { useState } from 'react';
import { DropdownMenu as RM } from 'radix-ui';
import { DEFAULT_ACCOUNT, type AccountInfo, type RateLimit, type SessionMeta } from '@shared/protocol';
import { resetsText, windowState } from '@/features/usage/words';
import { limitTitle, useSessionLimits } from '@/features/usage/scope';
import { Icon } from '@/icons';
import { openSettings, setSwitchDue, switchSessionAccount } from '@/state/actions';
import { mayCall } from '@/lib/remote';
import { accountName } from '@/state/hooks';
import { useStore } from '@/state/store';
import { Spinner, Tip } from '@/ui';
import { AccountUsed, planOf } from './ManyAccounts';
import { planBeside } from '@/features/connect/plan';
import { chatBusy, dueCrumb, pickAct, rowAct } from './move-pick';
import { useModelInUse } from './Figures';

/**
 * The account a session runs under, quietly in the session's header, only when its agent has more
 * than one. It opens the other accounts: picking one continues this conversation there.
 *
 * Its mark follows the windows that hold back this chat's model (every model's windows and its
 * own): another model's window at its cap (a sub-agent on Fable hit Fable's week) is a quiet ring,
 * named in the menu with its reset, never red for the whole account.
 */
export function SessionAccount({ sessionId }: { sessionId: string }) {
  const provider = useStore((s) => s.sessions[sessionId]?.provider);
  const accountId = useStore((s) => s.sessions[sessionId]?.accountId ?? DEFAULT_ACCOUNT);
  const accounts = useStore((s) => (provider ? s.providers[provider]?.accounts : undefined));
  const [picked, setMoving] = useState<string | null>(null);
  // The bridge says the chat moves for as long as it does (a compaction first can take minutes, long
  // after the pick was answered); the pick itself shows until that word comes.
  const movingNow = useStore((s) => !!s.sessions[sessionId]?.moving);
  const moving = picked ?? (movingNow ? accountId : null);
  // The chat's model as the footer and the switcher resolve it (its own, else the agent's default): one figure for
  // the account in both places, also for a chat whose model field is empty (0.3.3 review #5).
  const lim = useSessionLimits(sessionId, useModelInUse(provider, sessionId));
  // A move picked "After this turn", or held for its account's room (the bridge's `switchDue`): said
  // here until it is made or dropped.
  const switchDue = useStore((s) => (s.sessions[sessionId]?.switchDue?.kind === 'account' ? s.sessions[sessionId]!.switchDue : undefined));
  if (!provider || !accounts || accounts.length < 2) return null;
  const current = accounts.find((a) => a.id === accountId);
  const name = accountName(current);

  const level = lim?.level === 'cap' ? 'red' : lim?.level === 'near' ? 'amber' : lim?.otherCap ? 'other' : undefined;
  const rows = lim ? [...lim.own, ...lim.other] : [];
  const goesOn = !!lim?.model && lim.level !== 'cap' && lim.other.some((l) => l.percent >= 100);
  const said = rows.map((l) => `${limitTitle(l.label)} ${windowState(l, lim!.now)}`).join(', ');
  // The tooltip says what the crumb is (never only its own label again): the account and its plan.
  const plan = current?.auth.loggedIn ? planBeside(name, planOf(current)) : undefined;
  const who = `Account: ${name}${plan ? ` · ${plan}` : ''}`;
  const due = dueCrumb(switchDue ? { switchDue } : undefined, accounts, accountId, accountName);
  const tip = `${said ? `${who}. ${said}${goesOn ? `. ${lim!.model} is not limited` : ''}` : who}${due ? `. ${due.says}` : ''}`;
  // A word or nothing: a limit of this chat's own model says so in a word beside its dot; another
  // model's window at its cap (not this chat's) is the tooltip's and the menu's, no mark in the bar.
  const word = level === 'red' ? 'Limit reached' : level === 'amber' ? 'Near limit' : undefined;
  const menu = { sessionId, provider, accountId, accounts, lim, rows, goesOn, name, moving, setMoving, due: due && switchDue?.kind === 'account' ? switchDue : undefined };

  return (
    <RM.Root modal={false}>
      <Tip label={tip}>
        <RM.Trigger asChild>
          <button type="button" className="sa-trigger" aria-label={`${tip}. Continue with another account`}>
            <Icon name="user" size={13} />
            <span className="truncate">{name}</span>
            {due && <span className="sa-due truncate">{due.word}</span>}
            {word && (
              <span className="sa-word">
                <span className="limit-dot" data-level={level} aria-hidden />
                {word}
              </span>
            )}
            {moving && <Spinner size={11} />}
          </button>
        </RM.Trigger>
      </Tip>
      <RM.Portal>
        <RM.Content className="pop sa-pop" data-spot side="bottom" align="start" sideOffset={6} collisionPadding={10} style={{ width: 300 }} loop>
          <SessionAccountMenu {...menu} />
        </RM.Content>
      </RM.Portal>
    </RM.Root>
  );
}

type MenuProps = {
  sessionId: string;
  provider: NonNullable<ReturnType<typeof useSessionLimits>>['provider'] & string;
  accountId: string;
  accounts: AccountInfo[];
  lim: ReturnType<typeof useSessionLimits>;
  rows: RateLimit[];
  goesOn: boolean;
  name: string;
  moving: string | null;
  setMoving: (id: string | null) => void;
  /** The move that waits (after this turn, or for its account's room). */
  due: Extract<NonNullable<SessionMeta['switchDue']>, { kind: 'account' }> | undefined;
};

/**
 * The menu's rows, built only while it is open: the trigger re-renders with the session (a turn
 * starting or ending), and its closed menu should cost nothing then. Whether a turn runs is read
 * here for the same reason.
 */
function SessionAccountMenu({ sessionId, provider, accountId, accounts, lim, rows, goesOn, name, moving, setMoving, due }: MenuProps) {
  // While the agent works (also by sub-agents in the background) a pick waits for the turn's end, as
  // in the footer's switcher ("After this turn"); a browser the desktop does not let move a chat only reads.
  const busy = useStore((s) => chatBusy(s.sessions[sessionId]));
  const may = mayCall('session.switchAccount');
  const chat = { id: sessionId, provider, accountId, busy, ...(due ? { pending: due.accountId, ...(due.held ? { held: due.held } : {}) } : {}), ...(may ? {} : { readOnly: true }) };
  const pick = (to: string) => {
    const act = pickAct(useStore.getState().sessions[sessionId], to, accountId);
    if (act === 'later') return void setSwitchDue(sessionId, { kind: 'account', accountId: to });
    if (act !== 'now') return;
    setMoving(to);
    // (A move to an account whose window is full is held by the bridge: the crumb then says when it goes.)
    void switchSessionAccount(sessionId, to).finally(() => setMoving(null));
  };
  return (
    <>
          {rows.length > 0 && (
            <>
              <div className="sa-limits" role="group" aria-label={`Limits of ${name}`}>
                {rows.map((l) => {
                  const mine = lim!.own.includes(l);
                  const tone = mine ? (l.percent >= 100 ? 'red' : 'amber') : 'other';
                  const reset = resetsText(l.resetsAt, lim!.now);
                  return (
                    <div key={l.id} className="sa-limit">
                      <span className="limit-dot" data-level={tone} aria-hidden />
                      <span className="sa-limit-text">
                        {limitTitle(l.label)} {windowState(l, lim!.now)}
                      </span>
                      {reset && <span className="sa-limit-reset num">{reset}</span>}
                    </div>
                  );
                })}
                {goesOn && (
                  <div className="sa-limit-note">
                    {lim!.model} is not limited. This chat goes on under {name}.
                  </div>
                )}
              </div>
              <RM.Separator className="menu-sep" />
            </>
          )}
          <RM.Label className="menu-label">Continue with</RM.Label>
          {accounts.map((a) => {
            const here = a.id === accountId;
            // (A sign-in not known yet says nothing: it is not signed out.)
            const plan = a.auth.loggedIn ? planBeside(accountName(a), planOf(a)) : a.auth.checking ? '' : 'Signed out';
            // What a pick does, as the switcher says it: "After this turn", or when a held move goes ("At 02:30").
            const act = a.auth.loggedIn ? rowAct(chat, provider, a.id) : undefined;
            const pending = act?.pending;
            return (
              <RM.Item
                key={a.id}
                className="menu-item acs-row"
                disabled={here || !may || !a.auth.loggedIn || !!moving}
                data-current={here || undefined}
                data-pending={pending || undefined}
                onSelect={() => pick(a.id)}
              >
                <span className="acs-name truncate">{accountName(a)}</span>
                <span className="acs-plan">{pending ? act!.words : plan}</span>
                {a.auth.loggedIn ? <AccountUsed provider={provider} accountId={a.id} model={lim ? { id: lim.modelId, name: lim.model } : undefined} /> : <span className="acs-used" aria-hidden />}
                <span className="acs-end">{here && <Icon name="check" size={14} className="acs-check" />}</span>
              </RM.Item>
            );
          })}
          {due && mayCall('session.setSwitchDue') && (
            <>
              <RM.Separator className="menu-sep" />
              <RM.Item className="menu-item" onSelect={() => void setSwitchDue(sessionId, null)}>
                <Icon name="x" size={16} />
                <span className="grow">Cancel the move</span>
              </RM.Item>
            </>
          )}
          {/* Signing in, adding and removing accounts stay on the desktop (a paired browser has no Settings › Accounts). */}
          {mayCall('account.add') && (
            <>
              <RM.Separator className="menu-sep" />
              <RM.Item className="menu-item" onSelect={() => openSettings('accounts')}>
                <Icon name="settings" size={16} />
                <span className="grow">Manage accounts</span>
              </RM.Item>
            </>
          )}
    </>
  );
}
