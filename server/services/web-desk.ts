import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  DEFAULT_ACCOUNT,
  DEFAULT_SETTINGS,
  type AppSettings,
  type Attachment,
  type AppState,
  type BridgeEvent,
  type Capabilities,
  type NoticeItem,
  type ProviderInfo,
  type QueuedMessage,
  type LimitsReport,
  type RateLimit,
  type RpcMethods,
  type RpcName,
  type SessionMeta,
  type SessionSnapshot,
  type TimelineItem,
  type ToolItem,
  type UserItem,
} from '../../shared/protocol';
import type { App } from '../app';
import { resultForWindow } from '../core/trim';
import { chatMarkdown, markdownFileName } from '../core/chat-markdown';
import { webSession } from './web-view';
import { DESK_REFUSED, type RemoteCaps } from '../../shared/remote';
import { hideLabels, labelWord } from '../../shared/account-word';

/**
 * The desktop's own interface in a paired browser (brief F, scratch/day9/PLAN-web-desk.md): the DESK dialect
 * of the sealed web channel. A web link chooses it with its first `app.hello` (`{ ui: 'desk' }`); a link that
 * does not keeps `WEB_METHODS` and `web-view.ts` unchanged. Nothing here is reachable without web access in
 * the run (`webOn()`): the channel itself is not there.
 *
 * Two rules hold for everything in this file.
 * 1. The table decides. `WEB_DESK` has one entry for EVERY method of the desktop protocol (`RpcName`): a method
 *    added to `RpcMethods` without a decision fails the type check here and `tests/web-desk.test.ts`. Only an
 *    entry with `allow: true` is dispatched, and only through the phone handler's guarded path (phone.ts).
 * 2. Positive projection. What a browser receives is rebuilt field by field (sessions, items, patches,
 *    settings, providers, folders); a field not named here never travels, so a field added to the protocol
 *    later starts withheld.
 */

export type DeskDecision = { allow: true; why: string } | { allow: false; why: string };

const yes = (why: string): DeskDecision => ({ allow: true, why });
const no = (why: string): DeskDecision => ({ allow: false, why });
/** Allowed by the plan, not wired yet: refused until its stage lands with its guard and test. */
const later = (stage: string, why: string): DeskDecision => ({ allow: false, why: `Planned for stage ${stage}: ${why}` });

const SETTINGS = 'Settings, profile and Sable itself stay on the desktop.';
const SIGN_IN = 'Sign-in and accounts stay on the desktop.';
const MACHINE = 'The machine (files, terminal, devices, the Browser tab) stays on the desktop.';
const STRUCTURE = 'Folders and projects are arranged on the desktop.';
const SPENDS = 'Work that forks, rewinds, races or spends is started on the desktop.';
const SHELL = 'The desktop shell, updates, pairing and diagnostics stay on the desktop.';

export const WEB_DESK: Record<RpcName, DeskDecision> = {
  'app.hello': yes('Rebuilt by deskHello: chats through deskSession, folders by name and an opaque id, display settings only, providers without account data, the remote capabilities.'),
  'app.setSettings': no(SETTINGS),
  'app.onScreen': no('Only a desktop window asks for the suggested next message.'),
  'auth.journal': no(SHELL),
  'diag.stalls': no(SHELL),
  'diag.opens': no(SHELL),
  'auth.refresh': no(SIGN_IN),
  'auth.login': no(SIGN_IN),
  'auth.code': no(SIGN_IN),
  'auth.cancel': no(SIGN_IN),
  'auth.logout': no(SIGN_IN),
  'account.add': no(SIGN_IN),
  'account.rename': no(SIGN_IN),
  'account.reorder': no(SIGN_IN),
  'account.remove': no(SIGN_IN),
  'account.addExisting': no(SIGN_IN),
  'account.folders': no(SIGN_IN),
  'session.switchAccount': yes("A plain move of a chat this link opened to another account of its agent that is already signed in: the person's own decision about usage, not a sign-in (webMove: the account by the opaque id of the filtered providers, mapped back; never a limit card's forms, retry, refusalId, adoptPhoneMessage, model or context, which stay on the desktop). A move to an account whose window the chat's model needs is full is held until it has room (SwitchDue.held), as at the desktop."),
  'provider.caps': yes('Models, efforts, modes and speeds of an agent: no account data; the result goes through deskCaps.'),
  'provider.limits': yes("Read-only and quiet: an agent's windows for its default account (no account, no forced read), figures and resets only (deskLimits)."),
  'provider.useReset': no(SIGN_IN),
  'limit.resetInAgent': no(SIGN_IN),
  'limit.resetCancel': no(SIGN_IN),
  'provider.prewarm': no(SHELL),
  'project.add': no(STRUCTURE),
  'project.remove': no(STRUCTURE),
  'project.pin': no(STRUCTURE),
  'project.rename': no(STRUCTURE),
  'project.reorder': no(STRUCTURE),
  'project.arrange': no(STRUCTURE),
  'group.create': no(STRUCTURE),
  'group.rename': no(STRUCTURE),
  'group.remove': no(STRUCTURE),
  'chats.prepare': no(STRUCTURE),
  'session.create': yes("A new chat in a folder the desktop knows (the opaque id of the filtered hello, mapped back on the bridge; no account, no chat folder), phoneCreate's fields, phoneRefusal (never Sable's data folder)."),
  'session.snapshot': yes('A page of a chat (page required) as the window reads it, every item through deskItem; the chat becomes watched on this link.'),
  'session.item': yes('One step whole, of a chat this link opened, through deskItem (transcript content, already granted by phone.item and phone.diff).'),
  'track.stop': no(SPENDS),
  'self.undo': no('The Undo of a change an agent made to Sable stays on the desktop.'),
  'session.stopAgent': yes("As the paired phone's stopAgent: one piece of work of a chat this link opened, named by its step; webSteerRefusal. It only ever stops work."),
  'session.stopAgents': yes('As session.stopAgent, for every piece of that chat still working.'),
  'session.itemPart': no('Oversized rows are read in parts on the desktop.'),
  'session.submission': yes("This device's own submission only: the phone handler prefixes the id with the pairing."),
  'session.send': yes("The phone handler's send: webSteerRefusal before dispatch and at the provider write, requireWebMessage (no slash command), phoneAttachments, a per-device submission id, phoneSender."),
  'session.switchAgent': no(SPENDS),
  'session.setSwitchDue': yes("The move of a chat this link opened after this turn (or held for an account's room) to an account of its agent by its opaque id, or null to cancel it (webDue); never a switch of agent, which stays on the desktop."),
  'session.interrupt': yes('Stop, as the web client today: webSteerRefusal.'),
  'session.steerNow': yes('As phone.steerNow: only a card this browser sent, webSteerRefusal, the sender checked again at delivery.'),
  'session.setModel': yes("A model of the chat's own caps (deskPrepare); applied before the next message, as on the desktop."),
  'session.setEffort': yes("A level word; the bridge keeps it to the model's levels. Changes nothing the agent may do."),
  'session.setMode': yes("The phone's setMode: one of the chat's modes, never one that never asks without webSteerDanger, waiting permissions never answered by it."),
  'session.setFast': no(SPENDS),
  'session.setSpeed': yes("A speed word of the chat's caps; costs quota as the desktop's own speed row does, nothing more."),
  'session.setUltracode': yes("On or off, for a chat this link opened: Claude Code's ultracode makes a turn do more work, so it costs quota as the desktop's own switch and the speed row do; what the agent may do without asking does not change; webSteerRefusal."),
  'session.rename': yes('Cosmetic: a title of at most 200 characters.'),
  'session.update': yes('Pinned, archived and unread only (narrow keeps no other key).'),
  'session.close': no(SPENDS),
  'session.rewind': no(SPENDS),
  'session.fork': yes("A new chat from a point of a chat this link opened: the bridge copies the chat's own folder, agent, account and mode (none of it named by the browser), nothing runs until a message is sent; webSteerRefusal on the source, so a chat that never asks is not forked from a browser; the new chat comes back through deskSnapshot."),
  'session.context': yes('Token counts by kind of a chat this link opened; category names cut short.'),
  'session.mcp': no(MACHINE),
  'session.setOptions': no('Capabilities of a chat (browser control, computer use, remote control) are set on the desktop.'),
  'until.set': no(SPENDS),
  'until.stop': no(SPENDS),
  'until.check': no(SPENDS),
  'turn.check': yes("The other agent reviews one finished turn of a chat this link opened, read-only, as a child of that chat (core/check.ts decides whether there is anything to check); on the person's tap, webSteerRefusal."),
  'turn.checkStop': yes('Stops a check of a chat this link opened; webSteerRefusal.'),
  'lane.forecast': no(SPENDS),
  'lane.land': no(SPENDS),
  'lane.discard': no(SPENDS),
  'lane.create': no(SPENDS),
  'lane.open': no(SPENDS),
  'lane.diff': no(SPENDS),
  'race.start': no(SPENDS),
  'race.keep': no(SPENDS),
  'race.discard': no(SPENDS),
  'spare.send': no(SPENDS),
  'spare.atReset': no(SPENDS),
  'spare.cancel': no(SPENDS),
  'spare.startNow': no(SPENDS),
  'demo.limitResetIn': no(SHELL),
  'demo.capNow': no(SHELL),
  'queue.update': yes("The chat's own queued rows: words through requireWebMessage, only the row's own attachments (narrow), webSteerRefusal."),
  'queue.remove': yes("A row of that chat's queue, webSteerRefusal."),
  'queue.take': yes("The phone's two-phase take (phone.ts deskTake): the row is reserved, never removed, while the reply goes; it leaves the queue only when the window says it kept the words (its releaseReceipt, as phone.takeDone), else it goes back after 45 s. No attachments, webSteerRefusal, this device's own operation ids only."),
  'queue.reorder': yes("The ids of that chat's queue, webSteerRefusal."),
  'queue.sendNow': yes('As a send of that row: webSteerRefusal, phoneSender.'),
  'queue.resume': yes("Lets a held queue of a chat this link opened go on (the paired phone's own act): it sends only what is already queued there; webSteerRefusal."),
  'permission.respond': yes("Only a request this link was sent, at the revision it was sent (webPromptRefusal), one-time answers only (webPermissionOption), never a delegated child's."),
  'question.respond': yes("Questions this link got whole; answers keyed by their exact words (phoneWordAnswers), never a delegated child's."),
  'browser.respond': no(MACHINE),
  'browser.page': no(MACHINE),
  'signIn.list': no(SIGN_IN),
  'signIn.remove': no(SIGN_IN),
  'capture.list': no(MACHINE),
  'capture.image': no(MACHINE),
  'device.list': no(MACHINE),
  'device.use': no(MACHINE),
  'device.start': no(MACHINE),
  'device.stop': no(MACHINE),
  'device.screenshot': no(MACHINE),
  'device.tap': no(MACHINE),
  'device.swipe': no(MACHINE),
  'device.type': no(MACHINE),
  'device.key': no(MACHINE),
  'device.install': no(MACHINE),
  'device.launch': no(MACHINE),
  'device.packages': no(MACHINE),
  'device.logs': no(MACHINE),
  'device.open': no(MACHINE),
  'history.list': no('Native transcripts outside Sable stay on the desktop.'),
  'fs.list': no(MACHINE),
  'fs.read': no(MACHINE),
  'fs.search': no(MACHINE),
  'fs.resolve': no(MACHINE),
  'fs.share': no(MACHINE),
  'fs.open': no(MACHINE),
  'fs.roots': no(MACHINE),
  'file.thumb': no(MACHINE),
  'widget.picture': no(MACHINE),
  'git.status': yes('Only the folder of a chat this link opened, named by its opaque id (never a path from the browser); paths relative to it, as git lists them.'),
  'git.diff': yes('As git.status; one file only when git lists it there (phone-changes.ts rule), else every listed file.'),
  'git.branches': no(STRUCTURE),
  'git.worktrees': no(STRUCTURE),
  'git.commit': no(SPENDS),
  'git.draft': no(SPENDS),
  'seen.state': yes('The seen marks of a chat this link opened, in its own folder; one file only when git lists it.'),
  'seen.mark': yes("Review marks of a chat this link opened, in that chat's own folder (named by its opaque id): bookkeeping under the desktop's data folder, bounded lists, the service's own checks on each path (git-listed files only, never through a link)."),
  'pulls.context': no(SPENDS),
  'pulls.create': no(SPENDS),
  'pulls.status': no('Pull requests run gh on the desktop.'),
  'pulls.failures': no('Pull requests run gh on the desktop.'),
  'config.read': no(MACHINE),
  'web.state': no(SHELL),
  'web.offer': no(SHELL),
  'web.approve': no(SHELL),
  'web.revoke': no(SHELL),
  'web.saveCa': no(SHELL),
  'phone.status': no(SHELL),
  'phone.setEnabled': no(SHELL),
  'phone.pair': no(SHELL),
  'phone.approve': no(SHELL),
  'phone.revoke': no(SHELL),
  'term.run': no(MACHINE),
  'term.kill': no(MACHINE),
  'project.scripts': no(MACHINE),
  'memory.list': no(SETTINGS),
  'profile.read': no(SETTINGS),
  'profile.write': no(SETTINGS),
  'profile.forget': no(SETTINGS),
  'update.check': no(SHELL),
  'update.install': no(SHELL),
  'memory.write': no(SETTINGS),
  'backdrop.add': no(SETTINGS),
  'backdrop.get': no(SETTINGS),
  'backdrop.remove': no(SETTINGS),
  'usage.limits': yes("Limits read-only: per agent and account id, the windows' figures, resets, history and pace; no email, label or folder (deskLimits)."),
  'usage.report': no(SHELL),
  'search.messages': yes("The phone's bounded reader (phone.search), its own scope per device; hits are a chat id, an item id, a role, the words round the match and a time."),
  'session.markdown': yes('A chat this link opened as Markdown (Copy, or a download made in the page): the words and step titles the link already reads, each step through deskItem, the header names the folder by its last segment and edited files relative to it; at most 4 MB.'),
  'session.export': no('A whole chat is exported on the desktop.'),
  'prompts.list': no(SETTINGS),
  'prompts.save': no(SETTINGS),
  'prompts.update': no(SETTINGS),
  'prompts.remove': no(SETTINGS),
  'prompts.reorder': no(SETTINGS),
  'custom.state': no(SETTINGS),
  'custom.open': no(SETTINGS),
  'custom.original': no(SETTINGS),
  'custom.ready': no(SETTINGS),
  'custom.setup': no(SETTINGS),
  'custom.build': no(SETTINGS),
  'custom.use': no(SETTINGS),
  'custom.bring': no(SETTINGS),
  // The Disk cleaner reads this machine's disks and moves its files to the Recycle Bin: the desktop's alone.
  'disk.open': no(MACHINE),
  'disk.state': no(MACHINE),
  'disk.scan': no(MACHINE),
  'disk.cancel': no(MACHINE),
  'disk.move': no(MACHINE),
};

export { DESK_REFUSED };

/**
 * The phone's own methods a desk link may call besides the desktop protocol: the Files tab's downloads of a
 * chat's shared files, by the phone's guarded path (phone.ts `sharedFile`, phone-guard.ts `grantFor`,
 * phone-files.ts). Only the exact file a finished share step handed over, only bytes that still match the
 * SHA-256 the share recorded, only over the sealed channel (no link, no listener, no address that works
 * without it). Every other phone method stays refused to a desk link.
 */
export const DESK_PHONE = {
  'phone.fileStart': yes("Opens one file a finished share step of this chat handed over (ToolItem.handed), checked against the share's recorded SHA-256, over the sealed channel only."),
  'phone.fileChunk': yes('The next bytes of a transfer this device opened, bounded and paced by phone-files.ts.'),
  'phone.fileEnd': yes('Ends a transfer this device opened.'),
} as const satisfies Record<string, DeskDecision>;
export type DeskPhoneName = keyof typeof DESK_PHONE;

export function deskAllows(method: string): boolean {
  const own = Object.prototype.hasOwnProperty;
  if (own.call(DESK_PHONE, method)) return DESK_PHONE[method as DeskPhoneName].allow;
  return own.call(WEB_DESK, method) && WEB_DESK[method as RpcName].allow;
}

/** The capabilities follow the table: a feature is offered only once every method it needs is allowed. */
export function remoteCaps(settings?: Pick<AppSettings, 'webSteerDanger'>): RemoteCaps {
  const all = (...m: RpcName[]) => m.every(x => WEB_DESK[x].allow);
  return {
    newChat: all('session.create'),
    send: all('session.send', 'session.submission'),
    steer: all('session.send', 'session.steerNow'),
    stop: all('session.interrupt'),
    queue: all('queue.update', 'queue.remove', 'queue.reorder', 'queue.sendNow'),
    takeBack: all('queue.take'),
    answer: all('permission.respond', 'question.respond'),
    model: all('session.setModel', 'session.setEffort'),
    mode: all('session.setMode'),
    arrange: all('session.rename', 'session.update'),
    mute: false, // session.update keeps no `muted` from a browser: the desktop's notifications are its own
    search: all('search.messages'),
    changes: all('git.status', 'git.diff', 'seen.state'),
    review: all('seen.mark'),
    commit: all('git.commit'),
    pulls: all('pulls.status'),
    agents: true, // read from the chat's own items
    context: all('session.context'),
    limits: all('provider.limits'),
    files: (Object.keys(DESK_PHONE) as DeskPhoneName[]).every((m) => DESK_PHONE[m].allow) ? 'shared' : false,
    dangerModes: settings?.webSteerDanger === true,
    methods: [...Object.keys(WEB_DESK).filter((m) => WEB_DESK[m as RpcName].allow), ...(Object.keys(DESK_PHONE) as DeskPhoneName[]).filter((m) => DESK_PHONE[m].allow)].sort(),
  };
}

// ── folders: a name and an opaque id, never a path ──

/** A folder as the browser knows it: an id the bridge maps back, and its last segment for a label. */
export function deskFolder(real: string): { path: string; name: string } {
  const name = path.basename(real.replace(/[\\/]+$/, '')) || 'Folder';
  const id = createHash('sha256').update('sable-web-folder\0' + real.toLowerCase()).digest('hex').slice(0, 12);
  return { path: `web:${id}/${name}`, name };
}

// ── sessions ──

export function deskSession(s: SessionMeta): SessionMeta {
  const base = webSession(s);
  return {
    ...base,
    cwd: s.cwd ? deskFolder(s.cwd).path : '',
    effort: s.effort, speed: s.speed, fast: s.fast, ultracode: s.ultracode,
    queuePaused: s.queuePaused, muted: s.muted, review: s.review, reviewMany: s.reviewMany,
    serving: s.serving, servingSince: s.servingSince, chat: s.chat,
    // The sole server's address by its port alone ("localhost:5173"), so the chat's last line reads as on the desktop.
    servingAddress: typeof s.servingAddress === 'string' ? portLabel(s.servingAddress) : undefined,
    // The account the chat runs on, by the opaque id the filtered providers list it under: without it every
    // chat read as the built-in account's (its name in the header and the row, its meter, a limit card's "on X").
    accountId: s.accountId ? deskAccountId(s.accountId) : undefined,
    // "After this turn" (0.2.56), read-only: where the chat goes once it rests. A browser cannot set one.
    switchDue: deskSwitchDue(s.switchDue),
    moving: s.moving,
    usage: { inputTokens: s.usage.inputTokens, outputTokens: s.usage.outputTokens, turns: s.usage.turns,
      ...(typeof s.usage.contextTokens === 'number' ? { contextTokens: s.usage.contextTokens } : {}),
      ...(typeof s.usage.contextWindow === 'number' ? { contextWindow: s.usage.contextWindow } : {}) },
  };
}

function deskSwitchDue(d: SessionMeta['switchDue']): SessionMeta['switchDue'] {
  if (!d) return undefined;
  if (d.kind === 'account') {
    const held = d.held && typeof d.held === 'object'
      ? { ...(typeof d.held.until === 'number' ? { until: d.held.until } : {}), ...(typeof d.held.window === 'string' ? { window: d.held.window.slice(0, 40) } : {}) } : undefined;
    return { kind: 'account', accountId: deskAccountId(String(d.accountId)), ...(held ? { held } : {}) };
  }
  return { kind: 'agent', provider: d.provider, ...(typeof d.model === 'string' ? { model: d.model.slice(0, 120) } : {}), ...(d.effort ? { effort: d.effort } : {}) };
}

/** A session patch: only fields deskSession sends; a cleared one as null (JSON drops undefined). */
export function deskSessionPatch(patch: Partial<SessionMeta>): Record<string, unknown> {
  const full = deskSession({ ...patch, usage: patch.usage ?? { inputTokens: 0, outputTokens: 0, turns: 0 } } as SessionMeta) as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(patch)) {
    if (!(k in full)) continue;
    const v = (patch as Record<string, unknown>)[k];
    out[k] = v === undefined ? null : full[k] ?? null;
  }
  if (typeof patch.cwd === 'string') out.cwd = patch.cwd ? deskFolder(patch.cwd).path : '';
  return out;
}

// ── items ──

const pick = <T extends object>(o: T, keys: readonly (keyof T)[]) => {
  const out: Partial<T> = {};
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k];
  return out;
};

const BASE = ['id', 'ts', 'parentId', 'type', 'more'] as const;
// `heldAtLimit`: the bridge holds the message at a limit (it reads "Queued" under the card, never as sent).
const USER = [...BASE, 'text', 'attachments', 'state', 'steered', 'steerWait', 'remote', 'until', 'authored', 'heldAtLimit'] as const;
const TEXT = [...BASE, 'text', 'streaming', 'endedAt'] as const;
// `model`: who works (the Agents tab's rows, a sub-agent's model by name); `stoppedBy`: a Stop of the person's.
const TOOL = [...BASE, 'name', 'kind', 'title', 'status', 'detail', 'input', 'inputText', 'output', 'result', 'endedAt',
  'waitedMs', 'workflow', 'check', 'delegateReport', 'delegateWait', 'model', 'stoppedBy'] as const;
const NOTICE = [...BASE, 'variant', 'text', 'detail', 'level', 'until', 'agentSwitch', 'early'] as const;
const TURN = [...BASE, 'durationMs', 'costUsd', 'inputTokens', 'outputTokens', 'stopReason', 'error'] as const;

/**
 * A served address as a browser may read it: "localhost:<port>", from a label that ends in a port and
 * nothing else of it (no host name of the machine or the network, no path, no query, no command line).
 */
export function portLabel(label: string): string | undefined {
  const m = /^[^\s/?#@]{1,253}:(\d{1,5})$/.exec(label.trim());
  const port = m ? Number(m[1]) : 0;
  return port > 0 && port < 65536 ? `localhost:${port}` : undefined;
}

/** A background command's mark without its process id or log path; what it serves by its port alone. */
function deskTask(t: NonNullable<ToolItem['task']>) {
  const out = pick(t, ['id', 'kind', 'state', 'since', 'endedAt', 'why'] as (keyof typeof t)[]);
  if (t.serving) out.serving = (typeof t.serving === 'string' && portLabel(t.serving)) || true;
  return out;
}

/** How Sable's own sentences are rewritten for a browser (`deskNames`); absent: as they are. */
export type DeskNames = (text: string) => string;

/**
 * The rewriter for a desk link: an account's label that is an email reads "another account" in every
 * sentence of Sable's a browser is sent (a move's line, a limit card, a failed move, why a message waits);
 * a label that is a plain word stays. One rule with the sidebar's row (shared/account-word.ts).
 */
export function deskNames(labels: readonly (string | undefined)[]): DeskNames {
  return hideLabels(labels);
}

/**
 * A message's attachment as a row carries it: its name (the last segment, should a name ever hold a path),
 * kind, type and size. Never its path on the computer. Its data (a picture, pasted text) travels only with
 * the item asked for whole (`session.item`, the guarded path: a chat this link opened): a row says a
 * picture is there with an empty `dataUrl`, the window's own sign for "ask for it" (core/trim.ts).
 */
export function deskAttachment(a: Attachment, whole = false): Attachment {
  const name = String(a.name ?? '').split(/[\\/]/).pop()!.slice(0, 200) || 'File';
  const picture = typeof a.dataUrl === 'string' && (a.dataUrl === '' || a.dataUrl.startsWith('data:'));
  return {
    id: String(a.id).slice(0, 200), kind: a.kind, name,
    ...(typeof a.mime === 'string' ? { mime: a.mime.slice(0, 120) } : {}),
    ...(typeof a.size === 'number' ? { size: a.size } : {}),
    ...(picture ? { dataUrl: whole ? a.dataUrl : '' } : {}),
    ...(whole && typeof a.text === 'string' ? { text: a.text } : {}),
  };
}
const heldBack = (a: Attachment) => !!a.dataUrl?.startsWith('data:') || typeof a.text === 'string';
const waitWords = <T extends { reason?: string }>(w: T, names?: DeskNames): T => (names && typeof w?.reason === 'string' ? { ...w, reason: names(w.reason) } : w);
/** A tracked job without its process id or log path (its last line as the phone gets it). */
function deskTracked(t: NonNullable<ToolItem['tracked']>) {
  return pick(t, ['by', 'line', 'state', 'since', 'endedAt'] as (keyof typeof t)[]);
}

export function deskItem(i: TimelineItem, names?: DeskNames, whole = false): TimelineItem {
  switch (i.type) {
    case 'user': {
      const u = pick(i as UserItem, USER as unknown as (keyof UserItem)[]) as UserItem;
      if (Array.isArray(i.attachments)) {
        u.attachments = i.attachments.map((a) => deskAttachment(a, whole));
        if (!whole && i.attachments.some(heldBack)) u.more = true;
      }
      if (u.steerWait) u.steerWait = waitWords(u.steerWait, names);
      return u;
    }
    case 'text': case 'thinking': return pick(i, TEXT as unknown as (keyof typeof i)[]) as TimelineItem;
    case 'tool': {
      const t = pick(i, TOOL as unknown as (keyof ToolItem)[]) as ToolItem;
      if (i.task) t.task = deskTask(i.task) as ToolItem['task'];
      if (i.tracked) t.tracked = deskTracked(i.tracked) as ToolItem['tracked'];
      return t;
    }
    case 'notice': {
      const n = pick(i, NOTICE as unknown as (keyof NoticeItem)[]) as NoticeItem;
      // A limit card names its accounts by the opaque ids of the filtered providers (the one it is on, the
      // one the bridge goes on with, the one it went on with), so it reads "on Night", "Continuing with
      // Main", "Continued with Main" as on the desktop; the other accounts on offer stay here (a browser
      // cannot move a chat). A sign-in card without its account.
      if (i.limit) {
        const l = pick(i.limit, ['provider', 'resetsAt', 'window', 'origin', 'continuedModel', 'atReset', 'moving'] as (keyof typeof i.limit)[]) as NonNullable<NoticeItem['limit']>;
        for (const k of ['accountId', 'next', 'continuedWith'] as const) if (typeof i.limit[k] === 'string') l[k] = deskAccountId(i.limit[k]!);
        n.limit = l;
      }
      // A move's line: where to (a label that is an email reads "another account"), whether it runs, what it
      // did to the context. Never the account it left or the conversation it kept there.
      if (i.move) n.move = { to: names ? names(String(i.move.to)) : String(i.move.to), ...(i.move.live ? { live: true } : {}),
        ...(typeof i.move.context === 'string' ? { context: i.move.context.slice(0, 120) } : {}), ...(typeof i.move.tookMs === 'number' ? { tookMs: i.move.tookMs } : {}) };
      if (i.auth) n.auth = pick(i.auth, ['state', 'provider'] as (keyof typeof i.auth)[]) as NoticeItem['auth'];
      if (names) {
        if (typeof n.text === 'string') n.text = names(n.text);
        if (typeof n.detail === 'string') n.detail = names(n.detail);
      }
      return n;
    }
    case 'turn': {
      const t = pick(i, TURN as unknown as (keyof typeof i)[]) as Extract<TimelineItem, { type: 'turn' }>;
      if (names && typeof t.error === 'string') t.error = names(t.error);
      return t;
    }
  }
}

/** An item patch: only keys deskItem would send for that item's type. */
export function deskPatch(type: TimelineItem['type'] | undefined, patch: Record<string, unknown>, names?: DeskNames): Record<string, unknown> | null {
  if (!type) return null;
  const keys: readonly string[] = type === 'user' ? USER : type === 'text' || type === 'thinking' ? TEXT : type === 'tool' ? [...TOOL, 'task', 'tracked'] : type === 'notice' ? [...NOTICE, 'limit', 'auth', 'move'] : TURN;
  const shaped = deskItem({ ...patch, id: 'x', ts: 0, type } as TimelineItem, names) as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(patch)) if (keys.includes(k) && !['id', 'ts', 'type'].includes(k)) out[k] = patch[k] === undefined ? null : shaped[k] ?? null;
  // Attachments whose data was held back: the row says so, as a page's row does.
  if (type === 'user' && shaped.more === true && 'attachments' in out) out.more = true;
  return Object.keys(out).length ? out : null;
}

/** A queued row: its words and time, its attachments by name, kind and size only (their data stays with the bridge, which a queue edit names by id). */
export function deskQueue(rows: readonly QueuedMessage[], names?: DeskNames) {
  return rows.map(q => ({ id: q.id, text: q.text, createdAt: q.createdAt,
    ...(q.attachments ? { attachments: q.attachments.map((a) => { const { dataUrl: _data, ...row } = deskAttachment(a); return row; }) } : {}),
    ...(q.steerWait ? { steerWait: waitWords(q.steerWait, names) } : {}) }));
}

// ── settings and providers ──

/** The settings a browser's window reads: the defaults, with the person's display choices only. */
export function deskSettings(s: AppSettings): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    onboarded: true,
    sendWithEnter: s.sendWithEnter,
    steerAfterMs: s.steerAfterMs,
    defaultProvider: s.defaultProvider,
    defaultModels: { ...s.defaultModels },
    defaultEfforts: { ...s.defaultEfforts },
    defaultModes: { ...s.defaultModes },
    chatTitles: s.chatTitles,
    // never: folders, accounts' order, phone and web settings, the person's stylesheet, uploaded backdrops
    customStyles: false,
    webRemote: false,
  } as AppSettings;
}

/** An account's id as a browser knows it: the built-in one as is, others by an opaque name (deskLimits uses the same). */
export function deskAccountId(id: string): string {
  return id === 'default' ? id : 'a' + createHash('sha256').update('sable-web-account\0' + id).digest('hex').slice(0, 12);
}

/**
 * An agent without its accounts' emails, folders and sign-in detail: each account by an opaque id, its own
 * label when that is a plain word (never an email: then "Default" or "Account 2"; the sidebar's rule,
 * shared/account-word.ts), signed in or not, its plan and its windows (the footer's meter).
 */
export function deskProvider(p: ProviderInfo): ProviderInfo {
  const auth = (a: ProviderInfo['auth'] | undefined) => ({ loggedIn: !!a?.loggedIn, ...(a?.checking ? { checking: true } : {}), ...(a?.plan ? { plan: a.plan } : {}) });
  return {
    id: p.id, name: p.name, installed: p.installed, auth: auth(p.auth),
    ...(p.accounts ? { accounts: p.accounts.map((a, i) => ({ id: deskAccountId(a.id), provider: a.provider, label: labelWord(a.label) ?? (i === 0 ? 'Default' : `Account ${i + 1}`), isDefault: !!a.isDefault,
      auth: auth(a.auth), ...(a.limits ? { limits: a.limits.map(deskWindow) } : {}) })) } : {}),
  } as ProviderInfo;
}

/**
 * An agent's capabilities: models, modes and what the agent can do. Never the person's commands, skills,
 * sub-agents, MCP servers or tools (names that describe the machine; slash commands are refused anyway).
 */
export function deskCaps(c: Capabilities): Capabilities {
  return { models: c.models, modes: c.modes, commands: [], skills: [], agents: [], mcpServers: [], tools: [], skillTrigger: c.skillTrigger,
    features: { images: c.features.images, thinking: c.features.thinking, rewind: false, steer: c.features.steer, compact: false, fast: c.features.fast,
      ...(c.features.ultracode ? { ultracode: true } : {}) } };
}

// ── hello and snapshot ──

export interface DeskHello extends AppState { remote: RemoteCaps }

export function deskHello(state: AppState): DeskHello {
  const used = new Set(state.sessions.map(s => s.cwd).filter(Boolean));
  for (const p of state.projects) if (!p.hidden) used.add(p.path);
  const projects = [...used].map(real => {
    const own = state.projects.find(p => p.path === real);
    const f = deskFolder(real);
    return { path: f.path, name: f.name, lastOpened: own?.lastOpened ?? 0, ...(own?.pinned ? { pinned: true } : {}) };
  });
  return {
    version: state.version,
    platform: 'web',
    home: '',
    providers: state.providers.map(deskProvider),
    projects,
    sessions: state.sessions.map(deskSession),
    settings: deskSettings(state.settings),
    // Filled by the link (phone.ts): every chat's waiting cards through deskPermission and deskQuestion,
    // remembered as shown when the frame is sent.
    prompts: { permissions: [], questions: [] },
    ...(typeof state.snapshotThreshold === 'number' ? { snapshotThreshold: state.snapshotThreshold } : {}),
    remote: remoteCaps(state.settings),
  };
}

/** A page of a chat as the window reads it. Prompts are added by the caller after the link's own filter. */
export function deskSnapshot(s: SessionSnapshot, names?: DeskNames): SessionSnapshot {
  return {
    ...(s.seq !== undefined ? { seq: s.seq } : {}),
    ...(s.page ? { page: s.page } : {}),
    session: deskSession(s.session),
    items: s.items.map((i) => deskItem(i, names)),
    ...(s.caps ? { caps: deskCaps(s.caps) } : {}),
    permissions: [],
    questions: [],
    todos: s.todos.map(t => ({ id: t.id, content: t.content, status: t.status, activeForm: t.activeForm })),
    ...(s.suggestion ? { suggestion: s.suggestion } : {}),
    queue: deskQueue(s.queue, names) as QueuedMessage[],
  };
}

// ── events ──

/**
 * A bridge event for a desk link, or null. `watched`: the chats this link opened; `kinds`: an item's type
 * by id for those chats (a patch carries no type), kept by the caller from what it sent.
 */
export function deskEvent(e: BridgeEvent, watched: readonly string[], typeOf: (sessionId: string, id: string) => TimelineItem['type'] | undefined, names?: DeskNames): BridgeEvent | null {
  switch (e.type) {
    case 'session.added': return { type: e.type, session: deskSession(e.session) };
    case 'session.updated': return { type: e.type, id: e.id, patch: deskSessionPatch(e.patch) as Partial<SessionMeta> };
    case 'session.removed': return { type: e.type, id: e.id };
    case 'item.added': return watched.includes(e.sessionId) ? { ...e, item: deskItem(e.item, names) } : null;
    case 'item.delta': return watched.includes(e.sessionId) && (e.field === 'text' || e.field === 'output')
      ? { type: e.type, sessionId: e.sessionId, id: e.id, seq: e.seq, field: e.field, delta: e.delta } as BridgeEvent : null;
    case 'item.patch': {
      if (!watched.includes(e.sessionId)) return null;
      const patch = deskPatch(typeOf(e.sessionId, e.id), e.patch as Record<string, unknown>, names);
      return patch ? { ...e, patch } as BridgeEvent : null;
    }
    case 'item.removed': return watched.includes(e.sessionId) ? { type: e.type, sessionId: e.sessionId, id: e.id, ...(e.moving ? { moving: e.moving } : {}) } as BridgeEvent : null;
    case 'timeline.reset': return watched.includes(e.sessionId) ? { type: e.type, sessionId: e.sessionId, items: e.items.map((i) => deskItem(i, names)) } as BridgeEvent : null;
    case 'todos.updated': return watched.includes(e.sessionId) ? { type: e.type, sessionId: e.sessionId, todos: e.todos.map(t => ({ id: t.id, content: t.content, status: t.status, activeForm: t.activeForm })) } : null;
    case 'queue.updated': return watched.includes(e.sessionId) ? { type: e.type, sessionId: e.sessionId, queue: deskQueue(e.queue, names) as QueuedMessage[] } as BridgeEvent : null;
    case 'session.caps': return watched.includes(e.id) ? { type: e.type, id: e.id, caps: deskCaps(e.caps) } : null;
    case 'provider.updated': return { type: e.type, provider: deskProvider(e.provider) };
    case 'limits.updated': return { type: e.type, provider: e.provider, ...(e.accountId ? { accountId: deskAccountId(e.accountId) } : {}), limits: e.limits.map(deskWindow),
      ...(e.meta && typeof e.meta.planLimits === 'boolean' ? { meta: { planLimits: e.meta.planLimits } } : {}) };
    // Permissions and questions are projected and remembered by the link itself (phone.ts, deskPermission).
    default: return null;
  }
}

// ── dispatch (the allowed methods only; phone.ts has already asked the table, the link and phoneRefusal) ──

export interface DeskContext {
  /** Asked again by any handler that waits before it acts (the phone handler's `allowed`). */
  allowed: () => boolean;
  /** The chats this link opened: their events reach it. */
  watching: readonly string[];
  watch: (sessionId: string) => void;
}

const sessionIdOf = (raw: Record<string, unknown>) => {
  if (typeof raw.sessionId !== 'string' || !raw.sessionId) throw new Error('Choose a chat.');
  return raw.sessionId;
};

/** A cursor as the window sends it, rebuilt from its fields; anything else is the end page. */
function pageOf(v: unknown): RpcMethods['session.snapshot']['params']['page'] {
  if (v === 'end' || v === 'real') return v;
  const c = v as { at?: unknown; id?: unknown; roots?: unknown } | null;
  if (c && typeof c === 'object' && Number.isInteger(c.at) && typeof c.id === 'string' && c.id.length <= 200 && Number.isInteger(c.roots))
    return { at: c.at as number, id: c.id, roots: c.roots as number };
  return 'end';
}

export async function deskCall(app: App, method: string, raw: Record<string, unknown>, ctx: DeskContext): Promise<unknown> {
  if (!deskAllows(method)) throw new Error(DESK_REFUSED);
  const whole = app.store.wholeItem.bind(app.store);
  const names = deskNamesOf(app);
  switch (method as RpcName) {
    case 'app.hello':
      return deskHello(await app.call('app.hello', {}, { allowed: ctx.allowed, settled: true }));
    case 'session.snapshot': {
      const sessionId = sessionIdOf(raw);
      if (!app.sessions.has(sessionId)) throw new Error('That chat is not on this computer.');
      const params: RpcMethods['session.snapshot']['params'] = { sessionId, page: pageOf(raw.page),
        ...(raw.peek === true ? { peek: true } : {}), ...(typeof raw.keepFrom === 'string' && raw.keepFrom.length <= 200 ? { keepFrom: raw.keepFrom } : {}) };
      const result = await app.call('session.snapshot', params, { allowed: ctx.allowed });
      let view = resultForWindow(result, whole, true) as SessionSnapshot;
      // As the window's socket: a byte cut never drops an unresolved decision from a provisional end.
      if (result.page?.kind === 'provisional' && view.items.length !== result.items.length)
        view = resultForWindow(await app.call('session.snapshot', { ...params, page: 'real', keepFrom: result.items[0]?.id }, { allowed: ctx.allowed }), whole, true) as SessionSnapshot;
      if (!ctx.allowed()) throw new Error('This browser was removed on the desktop.');
      // A look ahead (`peek`: the pointer rests on its row) is the chat's page all the same: its events follow it.
      ctx.watch(sessionId);
      return deskSnapshot(view, names);
    }
    case 'session.item': {
      const sessionId = sessionIdOf(raw);
      if (!ctx.watching.includes(sessionId)) throw new Error('Open the chat first.');
      if (typeof raw.itemId !== 'string' || !raw.itemId) throw new Error('Choose a step.');
      const result = await app.call('session.item', { sessionId, itemId: raw.itemId }, { allowed: ctx.allowed });
      // The one place an attachment's data travels: the item asked for whole, of a chat this link opened.
      return { item: deskItem((resultForWindow(result, whole, false) as typeof result).item, names, true) };
    }
    case 'provider.caps': {
      const p = typeof raw.provider === 'string' ? raw.provider : '';
      if (!app.store.state.settings || !/^[a-z][a-z0-9-]{0,30}$/.test(p)) throw new Error('Choose an agent.');
      return deskCaps(await app.call('provider.caps', { provider: p } as never, { allowed: ctx.allowed }));
    }
    case 'git.status': {
      const cwd = watchedFolder(app, ctx, raw.cwd);
      return await app.call('git.status', { cwd }, { allowed: ctx.allowed });
    }
    case 'git.diff': {
      const cwd = watchedFolder(app, ctx, raw.cwd);
      const file = await listedFile(app, ctx, cwd, raw.path);
      const diffs = await app.call('git.diff', { cwd, ...(file ? { path: file } : {}), ...(raw.staged === true ? { staged: true } : {}) }, { allowed: ctx.allowed });
      return diffs;
    }
    case 'seen.state': {
      const sessionId = sessionIdOf(raw);
      if (!ctx.watching.includes(sessionId)) throw new Error('Open the chat first.');
      const cwd = watchedFolder(app, ctx, raw.cwd);
      if (app.sessions.get(sessionId)?.meta.cwd !== cwd) throw new Error('That folder is not this chat’s.');
      const file = await listedFile(app, ctx, cwd, raw.path);
      return await app.call('seen.state', { sessionId, cwd, ...(file ? { path: file } : {}) }, { allowed: ctx.allowed });
    }
    case 'session.context': {
      const sessionId = sessionIdOf(raw);
      if (!ctx.watching.includes(sessionId)) throw new Error('Open the chat first.');
      const c = await app.call('session.context', { sessionId }, { allowed: ctx.allowed });
      return c && { totalTokens: c.totalTokens, maxTokens: c.maxTokens, percent: c.percent, ...(c.model ? { model: c.model } : {}),
        categories: c.categories.slice(0, 40).map((x) => ({ name: String(x.name).slice(0, 60), tokens: x.tokens, kind: x.kind })) };
    }
    case 'provider.limits': {
      const p = typeof raw.provider === 'string' ? raw.provider : '';
      if (!/^[a-z][a-z0-9-]{0,30}$/.test(p)) throw new Error('Choose an agent.');
      return (await app.call('provider.limits', { provider: p, quiet: true } as never, { allowed: ctx.allowed })).map(deskWindow);
    }
    case 'usage.limits':
      return deskLimits(await app.call('usage.limits', {}, { allowed: ctx.allowed }));
    case 'session.stopAgent': {
      const sessionId = opened(ctx, raw);
      if (typeof raw.itemId !== 'string' || !raw.itemId || raw.itemId.length > 200) throw new Error('Choose a step.');
      return await app.call('session.stopAgent', { sessionId, itemId: raw.itemId }, { allowed: ctx.allowed });
    }
    case 'session.stopAgents':
      return await app.call('session.stopAgents', { sessionId: opened(ctx, raw) }, { allowed: ctx.allowed });
    case 'session.setUltracode':
      return await app.call('session.setUltracode', { sessionId: opened(ctx, raw), on: raw.on === true }, { allowed: ctx.allowed });
    case 'queue.resume':
      return await app.call('queue.resume', { sessionId: opened(ctx, raw) }, { allowed: ctx.allowed });
    case 'turn.check': {
      const sessionId = opened(ctx, raw);
      if (typeof raw.turnId !== 'string' || !raw.turnId || raw.turnId.length > 200) throw new Error('Choose a turn.');
      return await app.call('turn.check', { sessionId, turnId: raw.turnId }, { allowed: ctx.allowed });
    }
    case 'turn.checkStop': {
      const sessionId = opened(ctx, raw);
      if (typeof raw.itemId !== 'string' || !raw.itemId || raw.itemId.length > 200) throw new Error('Choose a step.');
      return await app.call('turn.checkStop', { sessionId, itemId: raw.itemId }, { allowed: ctx.allowed });
    }
    case 'session.fork': {
      const sessionId = opened(ctx, raw);
      if (typeof raw.itemId !== 'string' || !raw.itemId || raw.itemId.length > 200) throw new Error('Choose a point in the conversation.');
      const made = await app.call('session.fork', { sessionId, itemId: raw.itemId }, { allowed: ctx.allowed });
      if (!ctx.allowed()) throw new Error('This browser was removed on the desktop.');
      ctx.watch(made.session.id);
      return deskSnapshot(resultForWindow(made, whole, true) as SessionSnapshot, names);
    }
    case 'seen.mark': {
      const sessionId = opened(ctx, raw);
      const cwd = watchedFolder(app, ctx, raw.cwd);
      if (app.sessions.get(sessionId)?.meta.cwd !== cwd) throw new Error('That folder is not this chat’s.');
      const name = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 1000;
      const files = Array.isArray(raw.files) ? raw.files.slice(0, 300).filter((f): f is { path: string; hash: string } => !!f && name((f as { path?: unknown }).path) && typeof (f as { hash?: unknown }).hash === 'string' && (f as { hash: string }).hash.length <= 200)
        .map((f) => ({ path: f.path, hash: f.hash })) : undefined;
      const unmark = Array.isArray(raw.unmark) ? raw.unmark.slice(0, 300).filter(name) : undefined;
      return await app.call('seen.mark', { sessionId, cwd, ...(files ? { files } : {}), ...(unmark ? { unmark } : {}), ...(name(raw.undo) && raw.undo.length <= 200 ? { undo: raw.undo } : {}) }, { allowed: ctx.allowed });
    }
    case 'session.switchAccount': {
      const sessionId = opened(ctx, raw);
      return await app.call('session.switchAccount', webMove(app, sessionId, raw), { allowed: ctx.allowed });
    }
    case 'session.setSwitchDue': {
      const sessionId = opened(ctx, raw);
      return await app.call('session.setSwitchDue', { sessionId, due: webDue(app, sessionId, raw.due) }, { allowed: ctx.allowed });
    }
    case 'session.markdown': {
      const sessionId = opened(ctx, raw);
      const snap = await app.call('session.snapshot', { sessionId, peek: true }, { allowed: ctx.allowed });
      const shown = deskSession(snap.session);
      const markdown = chatMarkdown({ title: shown.title, provider: shown.provider, cwd: snap.session.cwd, chat: shown.chat, createdAt: shown.createdAt }, snap.items,
        { whole: (item) => deskItem(app.store.wholeItem(sessionId, item), names, true), agentName: (p) => app.providers.get(p)?.name ?? p });
      if (!ctx.allowed()) throw new Error('This browser was removed on the desktop.');
      if (markdown.length > MARKDOWN_MAX) throw new Error('This chat is too long to copy here. Export it on the desktop.');
      return { markdown, fileName: markdownFileName(shown.title) };
    }
    default:
      throw new Error(DESK_REFUSED);
  }
}

/** The real id of an account of `sessionId`'s agent from the opaque id a browser knows it by (`deskAccountId`). */
function realAccount(app: App, sessionId: string, opaque: unknown): string {
  const provider = app.sessions.get(sessionId)?.meta.provider;
  if (typeof opaque !== 'string' || !opaque || opaque.length > 64 || !provider) throw new Error('Choose one of this agent’s accounts.');
  if (opaque === DEFAULT_ACCOUNT) return DEFAULT_ACCOUNT;
  const real = app.store.state.accounts.find((a) => a.provider === provider && deskAccountId(a.id) === opaque);
  if (!real) throw new Error('Choose one of this agent’s accounts.');
  return real.id;
}

/**
 * A move a browser asks for (either dialect): only a plain move, a chat and one of its agent's accounts
 * by the opaque id the browser knows it by. A limit card's forms (`retry`, `refusalId`,
 * `adoptPhoneMessage`, `model`, `context`) are the desktop's or the phone's: refused here.
 */
export function webMove(app: App, sessionId: string, raw: Record<string, unknown>): { sessionId: string; accountId: string } {
  for (const k of ['retry', 'refusalId', 'adoptPhoneMessage', 'model', 'context'] as const)
    if (raw[k] !== undefined && raw[k] !== null && raw[k] !== false) throw new Error('Continue at a limit from the desktop.');
  return { sessionId, accountId: realAccount(app, sessionId, raw.accountId) };
}

/** "After this turn" from a browser: a move to one of the chat's agent's accounts, or null; never a switch of agent. */
function webDue(app: App, sessionId: string, due: unknown): { kind: 'account'; accountId: string } | null {
  if (due === null || due === undefined) return null;
  const d = due as { kind?: unknown; accountId?: unknown };
  if (!d || typeof d !== 'object' || d.kind !== 'account') throw new Error('Switch the agent on the desktop.');
  return { kind: 'account', accountId: realAccount(app, sessionId, d.accountId) };
}

/** The rewriter for this desktop's accounts (their labels as saved; the built-in one has none of the person's). */
export function deskNamesOf(app: App): DeskNames {
  return deskNames(app.store.state.accounts.map((a) => a.label));
}

/** The most of a chat as Markdown a browser is sent in one answer. */
const MARKDOWN_MAX = 4 * 1024 * 1024;

/** The chat a request names, only when this link opened it. */
function opened(ctx: DeskContext, raw: Record<string, unknown>): string {
  const sessionId = sessionIdOf(raw);
  if (!ctx.watching.includes(sessionId)) throw new Error('Open the chat first.');
  return sessionId;
}

/** The real folder of a chat this link opened, from the opaque name the browser has for it. */
function watchedFolder(app: App, ctx: DeskContext, cwd: unknown): string {
  for (const id of ctx.watching) {
    const real = app.sessions.get(id)?.meta.cwd;
    if (real && deskFolder(real).path === cwd) return real;
  }
  throw new Error('Open a chat in that folder first.');
}

/** A file named by the browser, only when git lists it as changed in that folder (else undefined: no file named). */
async function listedFile(app: App, ctx: DeskContext, cwd: string, file: unknown): Promise<string | undefined> {
  if (file === undefined || file === null || file === '') return undefined;
  if (typeof file !== 'string' || file.length > 1000) throw new Error('Choose a changed file.');
  const status = await app.call('git.status', { cwd }, { allowed: ctx.allowed });
  if (!status.files.some((f) => f.path === file || f.oldPath === file)) throw new Error('Choose a changed file.');
  return file;
}

/** A window of a plan limit: its figures only. */
function deskWindow(w: RateLimit): RateLimit {
  return { id: String(w.id).slice(0, 80), label: String(w.label).slice(0, 80), percent: w.percent,
  ...(typeof w.resetsAt === 'number' ? { resetsAt: w.resetsAt } : {}), ...(typeof w.windowMins === 'number' ? { windowMins: w.windowMins } : {}) };
}

/** Every account's limits, read-only: windows, when read, history and pace; nothing that names a person or a folder. */
export function deskLimits(reports: readonly LimitsReport[]): LimitsReport[] {
  return reports.map((r) => ({
    provider: r.provider, accountId: deskAccountId(r.accountId), limits: r.limits.map(deskWindow),
    ...(typeof r.readAt === 'number' ? { readAt: r.readAt } : {}),
    ...(typeof r.planLimits === 'boolean' ? { planLimits: r.planLimits } : {}),
    ...(r.partial ? { partial: true } : {}),
    history: Object.fromEntries(Object.entries(r.history ?? {}).map(([k, v]) => [k, v.map(([t, p]) => [t, p] as [number, number])])),
    pace: Object.fromEntries(Object.entries(r.pace ?? {}).map(([k, v]) => [k, { perHour: v.perHour, basis: v.basis, ...(typeof v.fullAt === 'number' ? { fullAt: v.fullAt } : {}), ...(typeof v.atReset === 'number' ? { atReset: v.atReset } : {}) }])),
  }));
}
