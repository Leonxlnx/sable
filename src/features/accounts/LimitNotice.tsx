import { memo, useRef, useState } from 'react';
import { DropdownMenu as RM } from 'radix-ui';
import { DEFAULT_ACCOUNT, type AccountInfo, type NoticeItem } from '@shared/protocol';
import { PROVIDER_NAME } from '@/art/Logo';
import { Icon } from '@/icons';
import { useNow } from '@/lib/useNow';
import { modelName, modelNameById } from '@/lib/models';
import { continueAtReset, continueRefused, spendLimitReset, switchSessionAccount } from '@/state/actions';
import { useAccountWindows } from '@/features/usage/Limits';
import { bigChat, heldModelChoices } from './limit-choices';
import { SpareClock } from '@/features/composer/SpareStrip';
import { offersText, useResetOffers, useResets } from '@/features/usage/LimitReset';
import { ResetInAgentAction, resetRunLine, useResetInAgent } from '@/features/usage/ResetInAgent';
import { accountName } from '@/state/hooks';
import { useStore } from '@/state/store';
import { mayCall } from '@/lib/remote';
import { Spinner } from '@/ui';
import { resetsLine } from '@/features/usage/words';
import { limitTitle } from '@/features/usage/scope';

/** "5-hour limit" stays as it is; a model's week reads "Fable weekly limit", the whole plan's "weekly limit". */
function windowName(window?: string) {
  const title = limitTitle(window);
  return /^weekly/i.test(title) || /^(5-hour|plan)/i.test(title) ? title.replace(/^(\S)/, (c) => c.toLowerCase()) : title;
}

/** When a window resets, as every limit says it (`usage/words.ts`): "Resets in 3h 20m", "Resets Tue 14:00". */
export function resetLine(resetsAt: number | undefined, now: number): string | undefined {
  return resetsLine(resetsAt, now);
}

/**
 * A turn the account's plan limit refused: which account, when the window resets, and, when
 * another signed-in account of the agent has room, one button to carry on with it (the same
 * conversation, the same message). Mounted by the timeline's Notice for notices with `limit`.
 */
export const LimitNotice = memo(function LimitNotice({ item, sessionId }: { item: NoticeItem; sessionId?: string }) {
  const fallbackSession = useStore((s) => s.ui.activeSessionId);
  const sid = sessionId ?? fallbackSession;
  // Until the bridge has said which account refused it (it does as it decides), it is the chat's own.
  const ownProvider = useStore((s) => (sid && !item.limit?.provider ? s.sessions[sid]?.provider : undefined));
  const ownAccount = useStore((s) => (sid && !item.limit?.provider ? s.sessions[sid]?.accountId : undefined));
  const limit = ownProvider ? { ...item.limit!, provider: ownProvider, accountId: ownAccount } : item.limit!;
  const now = useNow();
  const provider = limit.provider;
  const accounts = useStore((s) => (provider ? s.providers[provider]?.accounts : undefined));
  const busy = useStore((s) => (sid ? s.sessions[sid]?.status === 'running' || s.sessions[sid]?.status === 'starting' : false));
  const [moving, setMoving] = useState(false);

  const self = accounts?.find((a) => a.id === (limit.accountId ?? DEFAULT_ACCOUNT));
  const next = accounts?.find((a) => a.id === limit.next);
  // Moving there by itself (continue at a limit): no button for what happens anyway.
  const offer = !limit.moving ? next : undefined;
  const auto = limit.moving && !limit.continuedWith && next ? next : undefined;
  const went = limit.continuedWith ? accounts?.find((a) => a.id === limit.continuedWith) : undefined;

  const who = accounts && accounts.length > 1 && self ? accountName(self) : provider ? PROVIDER_NAME[provider] : 'This account';
  const reset = resetLine(limit.resetsAt, now);

  // Spare: with no other account to go on with, the chat can wait for this window's reset and carry on then.
  const waiting = useStore((s) => (sid ? !!s.sessions[sid]?.spare : false));
  const [pinning, setPinning] = useState(false);
  // A paired browser decides nothing about a limit (the desk table refuses a limit card's continuations,
  // resets and Spare; it allows only a plain move, from the account menus): its card says what happened
  // and where the decision is made, and offers no act that could only be refused.
  const decides = mayCall('session.switchAccount') && mayCall('spare.atReset');
  const canWait = decides && !offer && !auto && !limit.continuedWith && !!sid && !waiting && !!limit.resetsAt;
  const waitButton = canWait && (
    <button
      type="button"
      className="btn btn-sm lim-go"
      disabled={pinning || busy}
      onClick={() => {
        setPinning(true);
        void continueAtReset(sid!, item.id).finally(() => setPinning(false));
      }}
    >
      {pinning ? <Spinner size={12} /> : <SpareClock size={14} />}
      {limit.resetsAt! > now ? 'Continue at reset' : 'Continue now'}
    </button>
  );

  // A reset the agent granted this account: one action, asked first, never spent without the click.
  const resets = useResets(provider ?? 'demo', limit.accountId ?? DEFAULT_ACCOUNT);
  const [ask, setAsk] = useState<'idle' | 'ask' | 'busy' | 'done'>('idle');
  const [resetNote, setResetNote] = useState<string>();
  const attempt = useRef('');
  const canReset = !!provider && !limit.continuedWith && (!!resets || ask !== 'idle');
  const n = resets?.available ?? 0;
  const question = `Use 1 of ${n} ${n === 1 ? 'reset' : 'resets'} on the ${windowName(limit.window)} of ${self?.label || (self ? accountName(self) : 'Main')}?`;
  const spend = async () => {
    if (!provider) return;
    setAsk('busy');
    attempt.current ||= globalThis.crypto?.randomUUID?.() ?? String(Date.now());
    try {
      const { outcome } = await spendLimitReset(provider, limit.accountId && limit.accountId !== DEFAULT_ACCOUNT ? limit.accountId : undefined, attempt.current);
      attempt.current = '';
      setResetNote(outcome === 'reset' ? undefined : outcome === 'noCredit' ? 'No resets left' : outcome === 'nothingToReset' ? 'Nothing to reset right now' : 'That reset was already used');
      setAsk(outcome === 'reset' ? 'done' : 'idle');
      // The reset was spent for this chat: its refused turn carries on, on the same account, as the
      // other ways on do. Not when the chat has moved off that account meanwhile.
      const cardAccount = limit.accountId ?? DEFAULT_ACCOUNT;
      if (outcome === 'reset' && sid && (useStore.getState().sessions[sid]?.accountId ?? DEFAULT_ACCOUNT) === cardAccount) void continueRefused(sid, cardAccount, item.id, {});
    } catch (err) {
      setResetNote(err instanceof Error && err.message ? err.message : 'The reset did not go through');
      setAsk('ask');
    }
  };

  // A reset in the agent's own dialog (Claude Code): the person confirms in its window; Sable reads the
  // limits again when it closes. Primary when the agent reported offers; a quiet action otherwise,
  // since the account may have one Sable cannot see. Not offered once the account reads clear.
  const accountId = limit.accountId ?? DEFAULT_ACCOUNT;
  const inAgent = useResetInAgent(provider, accountId);
  const agentOffers = useResetOffers(provider ?? 'demo', accountId);
  const [agentError, setAgentError] = useState<string>();
  const viaAgent = !!inAgent && !!provider && !limit.continuedWith && !resets && (inAgent.atLimit || !inAgent.known || !!inAgent.run);
  const agentRun = viaAgent ? inAgent.run?.state : undefined;
  const agentLine = viaAgent ? agentError || (agentRun === 'cleared' ? undefined : resetRunLine(inAgent)) : undefined;
  const agentBusy = agentRun === 'open' || agentRun === 'reading';
  // What the account's resets are, when the agent said ("1 full reset, until 10 Dec").
  const offersLine = viaAgent && agentOffers ? offersText(agentOffers, now) : undefined;
  // Every way on that works now: the accounts that take the refused model (the bridge's order, `next`
  // first), then, for a full model week, the agent's other models on this account.
  const otherAccounts = offer ? (limit.others ?? []).map((id) => accounts?.find((a) => a.id === id)).filter((a): a is AccountInfo => !!a?.auth.loggedIn) : [];
  const { limits: accountLimits } = useAccountWindows(provider ?? 'demo', accountId);
  const chatModel = useStore((s) => (sid ? s.sessions[sid]?.model : undefined));
  const models = useStore((s) => (sid ? s.data[sid]?.caps?.models : undefined));
  const modelChoices = !limit.moving && !limit.continuedWith && provider && item.limit?.provider ? heldModelChoices(accountLimits, limit.window, models, chatModel, now) : [];
  const choices: Choice[] = [
    ...(offer ? [{ kind: 'account' as const, id: offer.id, name: accountName(offer) }] : []),
    ...otherAccounts.map((a) => ({ kind: 'account' as const, id: a.id, name: accountName(a) })),
    ...modelChoices.map((m) => ({ kind: 'model' as const, id: m.id, name: modelName(m, models) ?? m.name })),
  ];
  // A big chat whose account can run nothing goes on from a summary by default (`moveContext`); the
  // menu offers the other way for the first account once.
  const big = useStore((s) => (sid ? bigChat(s.sessions[sid]?.usage?.contextTokens, s.sessions[sid]?.usage?.contextWindow) : false));
  const wholeByDefault = useStore((s) => s.settings.moveContext === 'whole');
  const other: Choice | undefined = big && offer && modelChoices.length === 0 ? { kind: 'account', id: offer.id, name: accountName(offer), context: wholeByDefault ? 'summary' : 'whole' } : undefined;
  const go = (c: Choice) => {
    if (!sid) return;
    setMoving(true);
    const run =
      c.kind === 'model' ? continueRefused(sid, accountId, item.id, { model: c.id }) : c.context ? continueRefused(sid, c.id, item.id, { context: c.context }) : switchSessionAccount(sid, c.id, true, item.id);
    void run.finally(() => setMoving(false));
  };
  const moveButton = decides && sid && choices.length > 0 && <ContinueWith choices={choices} other={other} disabled={moving || busy} moving={moving} onPick={go} />;
  const agentAction = viaAgent && inAgent.via === 'console' && (
    <ResetInAgentAction provider={provider} accountId={accountId} state={inAgent} buttonClass={agentOffers && !agentBusy ? 'btn-primary' : 'lim-reset'} onError={setAgentError} disabled={busy} />
  );

  if (canReset && ask !== 'idle' && ask !== 'done')
    return (
      <div className="lim" role="status">
        <Icon name="hourglass" size={16} className="lim-icon" />
        <div className="lim-body">
          <div className="lim-text">{question}</div>
          {resetNote && <div className="lim-detail">{resetNote}</div>}
        </div>
        <span className="lim-ask">
          <button type="button" className="btn btn-sm" disabled={ask === 'busy'} onClick={() => (setAsk('idle'), setResetNote(undefined))}>
            Cancel
          </button>
          <button type="button" className="btn btn-sm btn-primary" disabled={ask === 'busy'} autoFocus onClick={() => void spend()}>
            {ask === 'busy' ? <Spinner size={12} /> : null}
            Use reset
          </button>
        </span>
      </div>
    );

  return (
    <div className="lim" role="status" data-done={limit.continuedWith || ask === 'done' || agentRun === 'cleared' ? '' : undefined}>
      <Icon name="hourglass" size={16} className="lim-icon" />
      <div className="lim-body">
        <div className="lim-text">
          {limitTitle(limit.window)} reached on {who}
        </div>
        {(resetNote || agentLine || reset || item.detail) && <div className="lim-detail">{resetNote ?? agentLine ?? (reset && offersLine ? `${reset} · ${offersLine}` : reset) ?? item.detail}</div>}
        {decides && item.limit?.provider && !limit.next && !limit.continuedWith && !limit.moving && <div className="lim-detail">No other account has room</div>}
        {!decides && !limit.continuedWith && !limit.moving && !limit.atReset && !waiting && <div className="lim-detail">Choose how to go on at the desktop</div>}
        {viaAgent && inAgent.via === 'terminal' && !agentRun && <div className="lim-detail">Run {inAgent.command} in a terminal to use a reset</div>}
      </div>
      {ask === 'done' ? (
        <span className="lim-went">
          <Icon name="check" size={13} />
          Limit reset
        </span>
      ) : auto ? (
        <span className="lim-went">
          <Spinner size={12} />
          Continuing with {accountName(auto)}
        </span>
      ) : canReset && n > 0 ? (
        <span className="lim-ask">
          <button type="button" className="btn btn-sm lim-reset" disabled={busy} onClick={() => (setResetNote(undefined), setAsk('ask'))}>
            Use a reset
          </button>
          {moveButton}
          {waitButton}
        </span>
      ) : agentRun === 'cleared' ? (
        <span className="lim-went">
          <Icon name="check" size={13} />
          Limits cleared
        </span>
      ) : agentAction ? (
        <span className="lim-ask">
          {agentOffers && agentAction}
          {!agentBusy && moveButton}
          {!agentBusy && waitButton}
          {!agentOffers && agentAction}
        </span>
      ) : limit.continuedWith ? (
        <span className="lim-went">
          <Icon name="check" size={13} />
          {limit.atReset ? 'Continued at reset' : limit.continuedModel ? `Continued with ${modelNameById(limit.continuedModel, models) ?? limit.continuedModel}` : `Continued with ${went ? accountName(went) : 'another account'}`}
        </span>
      ) : moveButton || waitButton ? (
        <span className="lim-ask">
          {moveButton}
          {waitButton}
        </span>
      ) : null}
    </div>
  );
});

/** One way on from a limit: another account (a move), or another model on the same account. */
interface Choice {
  kind: 'account' | 'model';
  id: string;
  name: string;
  /** A move with the context said: the whole conversation, or from a summary (else as the setting says). */
  context?: 'summary' | 'whole';
}

/**
 * The card's main act, "Continue with <first>", and the other ways on in a menu beside it: the
 * other accounts that take the refused model (in the order to use them), then the other models.
 */
function ContinueWith({ choices, other, disabled, moving, onPick }: { choices: Choice[]; other?: Choice; disabled: boolean; moving: boolean; onPick: (c: Choice) => void }) {
  const [first, ...rest] = choices;
  const accounts = rest.filter((c) => c.kind === 'account');
  const models = rest.filter((c) => c.kind === 'model');
  return (
    <span className="lim-split">
      <button type="button" className="btn btn-sm lim-go" disabled={disabled} onClick={() => onPick(first)}>
        {moving ? <Spinner size={12} /> : <Icon name="arrow-right" size={14} />}
        Continue with {first.name}
      </button>
      {(rest.length > 0 || other) && (
        <RM.Root modal={false}>
          <RM.Trigger asChild>
            <button type="button" className="btn btn-sm lim-more" disabled={disabled} aria-label="Other ways to continue">
              <Icon name="caret-down" size={12} />
            </button>
          </RM.Trigger>
          <RM.Portal>
            <RM.Content className="pop lim-menu" data-spot side="bottom" align="end" sideOffset={8} collisionPadding={10} loop>
              {accounts.length > 0 && first.kind === 'account' && <RM.Label className="menu-label">Other accounts</RM.Label>}
              {accounts.map((c) => (
                <RM.Item key={c.id} className="menu-item" onSelect={() => onPick(c)}>
                  <span className="grow truncate">{c.name}</span>
                </RM.Item>
              ))}
              {other && (
                <>
                  {accounts.length > 0 && <RM.Separator className="menu-sep" />}
                  <RM.Item className="menu-item" onSelect={() => onPick(other)}>
                    <span className="grow truncate">{other.context === 'whole' ? 'Bring the whole conversation' : 'Continue from a summary'}</span>
                  </RM.Item>
                </>
              )}
              {models.length > 0 && (
                <>
                  {accounts.length > 0 && <RM.Separator className="menu-sep" />}
                  <RM.Label className="menu-label">{first.kind === 'model' ? 'Other models' : 'Other models on this account'}</RM.Label>
                  {models.map((c) => (
                    <RM.Item key={c.id} className="menu-item" onSelect={() => onPick(c)}>
                      <span className="grow truncate">{c.name}</span>
                    </RM.Item>
                  ))}
                </>
              )}
            </RM.Content>
          </RM.Portal>
        </RM.Root>
      )}
    </span>
  );
}
