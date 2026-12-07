import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { mayCall } from '@/lib/remote';
import { DropdownMenu as RM } from 'radix-ui';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { DEFAULT_ACCOUNT, type AccountInfo, type ProviderId, type ProviderInfo, type RateLimit } from '@shared/protocol';
import { ProviderMark, PROVIDER_NAME } from '@/art/Logo';
import { LimitsGlance } from '@/features/usage';
import { isApiKey, orderWindows, windowLevel, windowLine } from '@/features/usage/format';
import { useAccountWindows } from '@/features/usage/Limits';
import { useNow } from '@/lib/useNow';
import { Tip } from '@/ui';
import { Icon } from '@/icons';
import { login, openSettings, readStaleFullLimits, refreshLimits, setDefaultAccount } from '@/state/actions';
import { accountName, useFocusAccount } from '@/state/hooks';
import { accountKey, useStore } from '@/state/store';
import { ManyAccounts, MANY_ACCOUNTS, MarkCell, planOf, AccountStatus } from './ManyAccounts';
import { useAccountOrder } from './order';
import { Figures, FiguresHead, figuresWords, useModelInUse, useWindows } from './Figures';
import { chatBusy, heldMove, pendingMove, pickForChat, rowAct, type ChatPick } from './move-pick';
import { planBeside } from '@/features/connect/plan';
import { resetsText, usedText } from '@/features/usage/words';
import { accountFigure, tipRows } from '@/features/usage/columns';
import { accountAgents, accountInUse, accountMark, accountsOf, markWords, openAddAccount, planWord } from './model';
import { signedOut } from '@/lib/sign-in';

/** How long a menu takes to unfold (`--d-open` in ui.css). */
export const OPEN_MS = 130;

/**
 * As the menu opens, the account in use takes the focus, pointer or keys alike, so the highlight
 * lands on it once and its limits show beside the menu at once. It is the menu's first focus: Radix's
 * own (the menu itself, then its first row when the keys opened it) is skipped, or the highlight
 * would show on the first row for two frames and travel on. The list is scrolled to the row before
 * it takes focus, at the start of the next frame (a focus move forces a style pass, and the menu's
 * styles were just invalidated). DropdownMenu.Content hands this to its focus scope; its types
 * leave it out.
 */
const FOCUS_IN_USE = {
  onOpenAutoFocus: (e: Event) => {
    e.preventDefault();
    const pop = e.currentTarget as HTMLElement;
    requestAnimationFrame(() => {
      const at = document.activeElement;
      if (!pop.isConnected || pop.dataset.state === 'closed' || (at && at !== pop && pop.contains(at))) return;
      const row = pop.querySelector<HTMLElement>('.acs-row[data-in-use]') ?? pop.querySelector<HTMLElement>('.acs-row');
      // In a long list the account in use may sit below the fold of the list's own scroller.
      const scroller = row?.closest<HTMLElement>('.acs-list');
      if (row && scroller) scroller.scrollTop = Math.max(0, row.offsetTop - (scroller.clientHeight - row.offsetHeight) / 2);
      (row ?? pop).focus({ preventScroll: true });
    });
  },
} as object;

/**
 * The sidebar footer's account switcher. The row is one line that fits the narrowest sidebar: the
 * agent's mark, one name (the account's label when the agent has several, its plan otherwise) and
 * the account's one figure as a short meter and figure (`accountFigure`, usage/columns.ts: the more
 * used of the two windows its row in the menu shows, for the model in use). The tooltip says that
 * account in full and only that account: its plan, every window with its figure and reset (the
 * figure's window leads in full ink) and a window's one line; the agent's total over all its accounts belongs to
 * the long list's group head, never to one account. It opens every
 * agent's accounts as rows with the plan and how full each is, the account in use checked (the open
 * chat's own; `accountMark` in model.ts). Pointing at a row (or
 * moving to it with the keys) shows that account's limits beside the menu. Picking one makes it the
 * account new sessions use.
 */
export function AccountSwitcher() {
  const providers = useStore((s) => s.providers);
  const { provider: active, accountId } = useFocusAccount();
  const [open, setOpen] = useState(false);
  const [peek, setPeek] = useState<{ provider: ProviderId; accountId: string } | null>(null);
  const reduce = useReducedMotion();
  const contentRef = useRef<HTMLDivElement>(null);
  /** When the menu was opened: the pane beside it comes out once the menu has unfolded. */
  const openedAt = useRef(0);

  // OpenCode is listed once its plan limits are known: one read when it is installed and not read yet.
  const openCodeReady = !!providers.opencode?.installed;
  const openCodeRead = useStore((s) => s.limitReports[accountKey('opencode', DEFAULT_ACCOUNT)]?.readAt !== undefined);
  useEffect(() => {
    if (openCodeReady && !openCodeRead) void refreshLimits('opencode');
  }, [openCodeReady, openCodeRead]);

  const reports = useStore((s) => s.limitReports);
  const agents = accountAgents(providers, (id) => reports[accountKey(id, DEFAULT_ACCOUNT)]?.planLimits === true);
  const signedIn = agents.filter((id) => accountsOf(providers[id]).some((a) => a.auth.loggedIn));
  const focus: ProviderId = signedIn.includes(active) || agents.includes(active) ? active : (signedIn[0] ?? agents[0] ?? active);
  const list = accountsOf(providers[focus]);
  // The account in use: the open chat's own (on home, the one the next chat starts on). The row names it and the menu checks it.
  const current = accountInUse(list, focus === active ? accountId : undefined);
  const plan = planWord(current);
  const several = list.length > 1;
  const many = agents.reduce((n, id) => n + accountsOf(providers[id]).length, 0) >= MANY_ACCOUNTS;
  // One set of columns down the short list: once any agent has several accounts, every row keeps
  // the column of the week's end (empty for an agent's only account), so the figures line up.
  const ends = agents.some((id) => accountsOf(providers[id]).length > 1);
  // The menu unfolds by a clip, which would cut the pane beside it: that pane comes out of the
  // menu's edge when the unfold is done (at once when the menu is already open).
  const peekDelay = reduce ? 0 : Math.max(0, OPEN_MS - (performance.now() - openedAt.current)) / 1000;

  // In a chat, a pick of another account of its agent moves the chat (now, or after its turn).
  const chatId = useStore((s) => s.ui.activeSessionId);
  const chatProvider = useStore((s) => (chatId ? s.sessions[chatId]?.provider : undefined));
  const chatAccount = useStore((s) => (chatId ? (s.sessions[chatId]?.accountId ?? DEFAULT_ACCOUNT) : undefined));
  const chatIsBusy = useStore((s) => (chatId ? chatBusy(s.sessions[chatId]) : false));
  const pending = useStore((s) => (chatId ? pendingMove(s.sessions[chatId]) : undefined));
  const held = useStore((s) => (chatId ? heldMove(s.sessions[chatId]) : undefined));
  // Where a pick cannot move the chat (a paired browser), a move the desktop already holds for the turn's
  // end is still said on its row ("After this turn"); no other row offers anything.
  const chat: ChatPick | undefined = chatId && chatProvider && chatAccount && (mayCall('session.switchAccount') || pending) ? { id: chatId, provider: chatProvider, accountId: chatAccount, busy: chatIsBusy, pending, ...(held ? { held } : {}), ...(mayCall('session.switchAccount') ? {} : { readOnly: true }) } : undefined;

  const on = !!current?.auth.loggedIn;
  const name = triggerName(focus, current, several);
  // The ring is drawn, not read: its figure goes into the control's name.
  const windows = useAccountWindows(focus, current?.id ?? DEFAULT_ACCOUNT).limits;
  const now = useNow();
  const model = useModelInUse(focus);
  const used = on ? accountFigure(windows, model, now) : undefined;
  const described = [
    PROVIDER_NAME[focus],
    several && current ? accountName(current) : undefined,
    on ? (plan ? `${plan} plan` : undefined) : current?.auth.checking ? undefined : 'not signed in',
    used ? `${used.limit.label} ${usedText(used.pct)}` : undefined,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <RM.Root
      open={open}
      onOpenChange={(o) => {
        if (o) {
          openedAt.current = performance.now();
          // Stale readings, and the accounts never read (their columns show only dashes), one at a time.
          void readStaleFullLimits(undefined, { unread: true });
        }
        setOpen(o);
        if (!o) setPeek(null);
      }}
      modal={false}
    >
      {/* The row is one name and one mark; who it is in full (plan, every window, its reset) is the tooltip's and the menu's. */}
      <Tip label={<TriggerTip provider={focus} account={current} several={several} plan={plan} model={model} />} side="top">
        <RM.Trigger asChild>
          <button type="button" className="acs-trigger" aria-label={`${described}. Accounts`}>
            <span className="acs-trigger-mark" aria-hidden>
              <ProviderMark provider={focus} size={12} />
            </span>
            <span className="acs-trigger-name truncate" data-out={(!on && !current?.auth.checking) || undefined}>
              {name}
            </span>
            {on && current && <LimitMeter provider={focus} accountId={current.id} model={model} />}
          </button>
        </RM.Trigger>
      </Tip>
      <RM.Portal>
        <RM.Content
          ref={contentRef}
          className="pop acs-pop"
          data-spot
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={10}
          style={{ width: 336 }}
          loop
          {...FOCUS_IN_USE}
        >
          {/* The columns' names over the short list's rows; the long list has them over its own rows, under the filter. */}
          {!many && <FiguresHead />}
          {many && (
            <ManyAccounts
              agents={agents}
              providers={providers}
              inUse={{ provider: focus, accountId: current?.id }}
              chat={chat}
              onPeek={setPeek}
              onPick={(id, a) => {
                if (signedOut(a.auth)) return signInFrom(id, a);
                if (!a.auth.loggedIn) return;
                pick(id, a, chat);
                setOpen(false);
              }}
            />
          )}
          {!many && agents.map((id, i) => (
            <RM.Group key={id} className="acs-group">
              {i > 0 && <RM.Separator className="menu-sep" />}
              <Rows
                provider={id}
                info={providers[id]}
                inUse={id === focus ? current?.id : undefined}
                ends={ends}
                chat={chat}
                onPeek={(accountId) => setPeek({ provider: id, accountId })}
                onSelect={(a) => {
                  if (signedOut(a.auth)) return signInFrom(id, a);
                  // Its sign-in is not known yet: nothing to choose, and nothing to sign in to.
                  if (!a.auth.loggedIn) return;
                  pick(id, a, chat);
                }}
              />
            </RM.Group>
          ))}
          {/* Accounts are added and managed on the desktop (src/lib/remote.ts). */}
          {mayCall('account.add') && <RM.Separator className="menu-sep" />}
          {mayCall('account.add') && <RM.Item className="menu-item" onFocus={() => setPeek(null)} onSelect={() => openAddAccount(agents.length > 1 ? undefined : focus)}>
            <span className="acs-check-col" aria-hidden>
              <Icon name="plus" size={15} />
            </span>
            <span className="grow">Add account</span>
          </RM.Item>}
          {mayCall('account.add') && <RM.Item className="menu-item" onFocus={() => setPeek(null)} onSelect={() => openSettings('accounts')}>
            <span className="acs-check-col" aria-hidden>
              <Icon name="settings" size={15} />
            </span>
            <span className="grow">Manage accounts</span>
          </RM.Item>}

          <AnimatePresence>
            {peek && (
              <motion.div
                key="peek"
                className="acs-peek glass-rim"
                data-many={many || undefined}
                initial={reduce ? { opacity: 0 } : { opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.08 } }}
                transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1], delay: peekDelay }}
              >
                <Peek key={`${peek.provider}:${peek.accountId}`} provider={peek.provider} accountId={peek.accountId} onOpenUsage={() => setOpen(false)} />
              </motion.div>
            )}
          </AnimatePresence>
        </RM.Content>
      </RM.Portal>
    </RM.Root>
  );
}

/**
 * A pick: in a chat, another account of the chat's agent moves the chat (at once, or after its
 * turn); on home, or another agent's account, it is where new chats start.
 */
/**
 * "Sign in" on a row that is not signed in: the account's own sign-in starts at once, and Settings ›
 * Accounts opens on it, where the row shows its progress (the link, a code to paste) and the answer.
 */
function signInFrom(provider: ProviderId, a: AccountInfo) {
  void login(provider, a.id);
  openSettings('accounts');
}

function pick(provider: ProviderId, a: AccountInfo, chat: ChatPick | undefined) {
  if (chat && chat.provider === provider && mayCall('session.switchAccount')) {
    pickForChat(chat.id, a.id, chat.accountId);
    return;
  }
  if (mayCall('app.setSettings')) void setDefaultAccount(provider, a.id);
  useStore.getState().setUi({ homeProvider: provider });
}

/** One agent's accounts in the short list, in the order every list uses (`useAccountOrder`). */
function Rows({ provider, info, inUse, chat, onPeek, onSelect }: { provider: ProviderId; info: ProviderInfo | undefined; inUse: string | undefined; ends?: boolean; chat: ChatPick | undefined; onPeek: (accountId: string) => void; onSelect: (a: AccountInfo) => void }) {
  const accounts = useMemo(() => accountsOf(info), [info]);
  const { list } = useAccountOrder(provider, accounts);
  const now = useNow();
  const model = useModelInUse(provider);
  return (
    <>
      {list.map((a) => (
        <Row key={a.id} provider={provider} account={a} single={list.length === 1} inUse={a.id === inUse} act={a.auth.loggedIn ? rowAct(chat, provider, a.id) : undefined} model={model} now={now} onPeek={() => onPeek(a.id)} onSelect={() => onSelect(a)} />
      ))}
    </>
  );
}

function Row({ provider, account, single, inUse, act, model, now, onPeek, onSelect }: { provider: ProviderId; account: AccountInfo; single: boolean; inUse: boolean; act?: { words: string; pending: boolean }; model: { id?: string; name?: string } | undefined; now: number; onPeek: () => void; onSelect: () => void }) {
  // An agent's only account goes by the agent's name, and there is no choice to check.
  const label = single ? PROVIDER_NAME[provider] : accountName(account);
  const plan = planBeside(label, planOf(account));
  const mark = accountMark(account, inUse ? account.id : undefined);
  const limits = useWindows(provider, account.id);
  const unmetered = useStore((s) => s.limitReports[accountKey(provider, account.id)]?.planLimits === false) || isApiKey(account.auth);
  const figures = account.auth.loggedIn ? `, ${unmetered ? 'no plan limits' : figuresWords(limits, model, now)}` : '';
  return (
    <RM.Item
      className="menu-item acs-row"
      data-current={mark === 'here' || undefined}
      data-in-use={inUse || undefined}
      data-out={signedOut(account.auth) || undefined}
      data-act={act ? '' : undefined}
      data-pending={act?.pending || undefined}
      onFocus={onPeek}
      onSelect={onSelect}
      aria-label={`${PROVIDER_NAME[provider]}, ${label}${plan ? `, ${plan}` : ''}${signedOut(account.auth) ? ', not signed in' : figures}${markWords(mark)}${act ? `, ${act.words.toLowerCase()}` : ''}`}
    >
      <ProviderMark provider={provider} size={14} className="acs-mark" />
      <span className="acs-name truncate">{label}</span>
      {account.auth.loggedIn ? (
        <span className="acs-tail">
          <Figures provider={provider} accountId={account.id} model={model} now={now} unmetered={unmetered} />
          {act && <span className="acs-act">{act.words}</span>}
        </span>
      ) : (
        <AccountStatus checking={account.auth.checking} />
      )}
      {/* The check's column, so the figures line up whichever row has it. */}
      <span className="acs-end">{!single && <MarkCell mark={mark} />}</span>
    </RM.Item>
  );
}


/** The pointed-at account's limits, beside the menu. Kept mounted per account so it reads once. */
function Peek({ provider, accountId, onOpenUsage }: { provider: ProviderId; accountId: string; onOpenUsage: () => void }) {
  useEffect(() => { void readStaleFullLimits({ provider, accountId }); }, [provider, accountId]);
  return (
    <div className="acs-peek-in">
      {/* (Settings › Usage is the desktop's: a paired browser has the windows here and no link, src/lib/remote.ts.) */}
      <LimitsGlance provider={provider} accountId={accountId} onOpenUsage={mayCall('usage.report') ? onOpenUsage : undefined} />
    </div>
  );
}

/**
 * The row's one name: an agent with several accounts names the one in focus by its label ("Ultra2"),
 * an agent with one by its plan ("Max"), or by the agent when the plan is not known.
 */
function triggerName(provider: ProviderId, account: AccountInfo | undefined, several: boolean): string {
  if (!account) return PROVIDER_NAME[provider];
  if (several) return accountName(account);
  if (signedOut(account.auth)) return 'Sign in';
  if (!account.auth.loggedIn) return PROVIDER_NAME[provider];
  return planWord(account) ?? planOf(account) ?? PROVIDER_NAME[provider];
}

/**
 * How much of the account's most used window is used, as the one usage meter (shorter) and its
 * figure ("59%"): the account's one figure (`accountFigure`), the more used of its row's two windows.
 * Amber from 80% used, red when used up, on the meter alone. Nothing until the account has figures.
 */
function LimitMeter({ provider, accountId, model }: { provider: ProviderId; accountId: string; model: { id?: string; name?: string } | undefined }) {
  const { limits } = useAccountWindows(provider, accountId);
  const now = useNow();
  const figure = accountFigure(limits, model, now);
  if (!figure) return null;
  const used = figure.pct;
  const level = windowLevel(figure.limit, now);
  return (
    <span className="acs-foot-used" aria-hidden>
      <span className="meter acs-meter" data-level={level}>
        <span className="meter-fill" style={{ '--p': Math.max(used, used > 0 ? 3 : 0) / 100 } as CSSProperties} />
      </span>
      <span className="acs-pct num">{used}%</span>
    </span>
  );
}

/**
 * The trigger's tooltip: who it is (agent, account, plan), then every window of that account with
 * how much of it is used and when it resets, and under a window its one line where it has one
 * (`windowLine`: running out before its reset, or when a used-up window is free again). The window
 * the footer's figure is leads in full ink; another model's week, which holds back nothing in use,
 * is quieter. One account only: no total across the agent's accounts.
 */
function TriggerTip({ provider, account, several, plan, model }: { provider: ProviderId; account: AccountInfo | undefined; several: boolean; plan: string | undefined; model: { id?: string; name?: string } | undefined }) {
  const { report, limits } = useAccountWindows(provider, account?.id ?? DEFAULT_ACCOUNT);
  const now = useNow();
  const on = !!account?.auth.loggedIn;
  const head = [PROVIDER_NAME[provider], account && several ? accountName(account) : undefined, on ? (plan ? `${plan} plan` : undefined) : account?.auth.checking ? undefined : 'Not signed in'].filter(Boolean).join(' · ');
  const rows = on ? tipRows(orderWindows(limits), model, now) : [];
  return (
    <span className="acs-tip">
      <span className="acs-tip-head">{head}</span>
      {rows.map(({ limit: l, pct, lead, counts }) => {
        const line = windowLine(l, report?.pace[l.id], now);
        return (
          <Fragment key={l.id}>
            <span className="acs-tip-row" data-lead={lead || undefined} data-other={!counts || undefined}>
              <span className="acs-tip-label">{l.label}</span>
              <span className="acs-tip-pct num" data-level={windowLevel(l, now)}>
                {usedText(pct)}
              </span>
              <span className="acs-tip-reset num">{resetsText(l.resetsAt, now) ?? ''}</span>
            </span>
            {line && (
              <span className="acs-tip-pace num" data-warn={line.warn || undefined}>
                {line.warn && <span className="ul-pace-mark" aria-hidden />}
                {line.text}
              </span>
            )}
          </Fragment>
        );
      })}
    </span>
  );
}
