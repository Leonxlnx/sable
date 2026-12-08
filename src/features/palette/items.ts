import type { Capabilities, MessageHit, ProviderId, SavedPrompt, SessionMeta } from '@shared/protocol';
import { copyChatMarkdown, downloadChat, exportChat } from '@/features/export/export';
import { isRemote, mayCall } from '@/lib/remote';
import { insertPrompt } from '@/features/saved/prompts-store';
import { PROVIDER_NAME } from '@/art/Logo';
import type { IconName } from '@/icons';
import { baseName, tildePath } from '@/lib/format';
import { skillLabeller } from '@/lib/skills';
import { SECTIONS as SETTINGS_SECTIONS } from '@/features/settings/sections';
import { customized, getCustom, openCustomize, useOriginal } from '@/features/customize/custom-store';
import { openDisk } from '@/features/disk/disk-store';
import { openImport } from '@/features/history/History';
import { checkForUpdate, goHome, interrupt, openSession, openSettings, switchAgent } from '@/state/actions';
import { RAIL_TABS, railTabKeys } from '@/features/rail/tabs';
import { getScripts, runScriptInPanel } from '@/features/rail/scripts-store';
import { focusComposer } from '@/state/hooks';
import { createLane } from '@/features/session/lane';
import { openRace, raceFolder, raceKey } from '@/features/race/race';
import { goToMessage, goToMessageTarget } from '@/features/timeline/nav-bus';
import { useStore, type RailTab } from '@/state/store';
import { confirmWords, toStop } from '@/features/stopall/model';
import { mayStopAll, resumableNow, resumeAll, stopAll } from '@/features/stopall/stopped';

export type PaletteGroup = 'Recent' | 'Sessions' | 'Projects' | 'Prompts' | 'Actions' | 'Panel' | 'Settings' | 'Commands' | 'Skills' | 'Messages';

/** What an item turns the palette into instead of running (it stays open): naming the composer's text to save it. */
export type PaletteMode = 'save-prompt';

export interface PaletteItem {
  id: string;
  group: Exclude<PaletteGroup, 'Recent'>;
  title: string;
  sub?: string;
  /** Extra words that match but are not shown. */
  keywords?: string;
  icon?: IconName;
  tone?: string;
  keys?: string;
  session?: SessionMeta;
  /** A message found across chats (the Messages group): its chat, and who said it. */
  hit?: MessageHit;
  /** Choosing it keeps the palette open in this mode. */
  mode?: PaletteMode;
  /**
   * Asked once in place before it runs: the first choice turns the row into these words ("Stop 3
   * chats") and the second runs it; moving off the row lets it go.
   */
  confirm?: string;
  run: () => void;
}

/** A prompt's text as one dim line beside its name. */
const firstLine = (t: string) => (t.split('\n').find((l) => l.trim()) ?? '').trim();

/** Extra words for the panel's tabs in the palette. */
const RAIL_WORDS: Partial<Record<RailTab, string>> = {
  browser: 'panel show web page preview localhost url',
  device: 'panel show android phone emulator screen app mobile',
  changes: 'panel show diff git review',
};

const SKILL_TONE = 'var(--ember)';

/** Everything the palette can do right now, built fresh each time it opens or the store changes. */
export function buildItems(opts: {
  sessions: SessionMeta[];
  projects: { path: string; name: string }[];
  activeId: string | null;
  active?: SessionMeta;
  installed: ProviderId[];
  homeProvider: ProviderId;
  caps?: Capabilities;
  /** A session's account name, only when its agent has several accounts. */
  accountName?: (s: SessionMeta) => string | undefined;
  /** Saved prompts, in the person's order. */
  prompts?: SavedPrompt[];
  /** The visible composer holds text that can be saved as a prompt. */
  canSavePrompt?: boolean;
}): PaletteItem[] {
  const { setUi } = useStore.getState();
  const ui = () => useStore.getState().ui;
  const items: PaletteItem[] = [];

  for (const s of opts.sessions) {
    items.push({
      id: `session:${s.id}`,
      group: 'Sessions',
      title: s.title,
      sub: [baseName(s.cwd), opts.accountName?.(s)].filter(Boolean).join(' · '),
      keywords: `${PROVIDER_NAME[s.provider]}${s.archived ? ' archived' : ''}`,
      session: s,
      run: () => openSession(s.id),
    });
  }

  for (const p of opts.projects) {
    items.push({
      id: `project:${p.path}`,
      group: 'Projects',
      title: p.name || baseName(p.path),
      sub: tildePath(p.path, useStore.getState().home),
      icon: 'folder',
      run: () => goHome(p.path),
    });
  }

  // Saved prompts: choosing one puts its text into the composer (never sends it).
  for (const p of opts.prompts ?? []) {
    items.push({
      id: `prompt:${p.id}`,
      group: 'Prompts',
      title: p.name,
      sub: firstLine(p.text),
      keywords: `prompt saved ${p.text.slice(0, 240)}`,
      icon: 'text',
      run: () => insertPrompt(p.text),
    });
  }

  /** The race view's two conversations, left then right, while it is in front. */
  const raceOnScreen = () => {
    const race = ui().race;
    return race ? raceKey(useStore.getState(), race).split('|').filter(Boolean) : [];
  };

  const act = (id: string, title: string, icon: IconName, run: () => void, extra: Partial<PaletteItem> = {}) =>
    items.push({ id: `action:${id}`, group: 'Actions', title, icon, run, ...extra });

  act('new', 'New session', 'compose', () => goHome(), { keys: 'mod+shift+o', keywords: 'start create chat' });
  act('open-folder', 'Open a folder', 'folder-plus', () => setUi({ projectPicker: true }), { keys: 'mod+o', keywords: 'project add browse' });
  act('history', 'History', 'history', () => setUi({ historyOpen: true }), { keywords: 'resume past conversations' });
  if (opts.canSavePrompt) act('save-prompt', 'Save prompt', 'plus', () => {}, { mode: 'save-prompt', keywords: 'save prompt snippet template reuse composer text name' });
  act('import', 'Import conversations', 'download', () => openImport(), { keywords: 'continue claude code codex cli desktop app history resume' });
  act('settings', 'Settings', 'settings', () => openSettings(), { keys: 'mod+,', keywords: 'preferences' });
  for (const s of SETTINGS_SECTIONS) {
    if (s.id === 'shortcuts') continue;
    act(`settings:${s.id}`, s.label, s.icon, () => openSettings(s.id), { group: 'Settings', keywords: `settings preferences ${s.keywords}` });
  }
  // Customize Sable: the Customize chat, and the way back while something of the person's is applied.
  act('customize', 'Customize Sable', 'wand', () => void openCustomize(), { keywords: 'customize customise redesign restyle theme css styles look sidebar change sable agent' });
  // The Disk cleaner (N3): its chat, made the first time.
  act('disk', 'Clean up disk', 'drives', () => void openDisk(), { keywords: 'disk space clean cleaner free storage drive cache node_modules recycle bin temp' });
  if (customized(getCustom())) act('customize:original', "Use Sable's own look", 'rewind', () => void useOriginal(), { keywords: 'original default reset styles theme customize off' });
  act('toggle-sidebar', ui().sidebarOpen ? 'Hide sidebar' : 'Show sidebar', 'sidebar', () => setUi({ sidebarOpen: !ui().sidebarOpen }), {
    keys: 'mod+b',
    keywords: 'toggle sidebar',
  });

  // The navigator's index of every prompt (timeline/nav-bus.ts): in the open chat, or in a race the
  // conversation last focused or pointed at; left out when that one has no messages on its map. It
  // opens once the palette has closed (its focus trap gone), and gives focus back to where it was before.
  const nav = goToMessageTarget(opts.active ? [opts.active.id] : raceOnScreen());
  if (nav) act('go-message', 'Go to a message', 'search', () => void setTimeout(() => goToMessage(nav), 90), { keys: 'mod+g', keywords: 'prompt navigator jump find index earlier' });

  if (opts.active) {
    const id = opts.active.id;
    // In a paired browser the file is a download made in the page (the desktop's save dialog is not its to open).
    if (mayCall('session.export')) act('export', 'Export chat', 'export', () => void exportChat(id), { keywords: 'export save markdown file download conversation chat md' });
    else act('download', 'Download as Markdown', 'export', () => void downloadChat(id), { keywords: 'export save markdown file download conversation chat md' });
    act('copy-markdown', 'Copy as Markdown', 'copy', () => void copyChatMarkdown(id), { keywords: 'copy markdown clipboard export conversation chat md' });
    act('toggle-panel', ui().railOpen ? 'Hide panel' : 'Show panel', 'sidebar', () => setUi({ railOpen: !ui().railOpen }), { keys: 'mod+j', keywords: 'toggle panel rail' });
    for (const t of RAIL_TABS) {
      const title = t.id === 'browser' ? 'Open browser' : t.label;
      act(`panel:${t.id}`, title, t.icon, () => setUi({ railOpen: true, railTab: t.id }), { group: 'Panel', keys: railTabKeys(t.id), keywords: RAIL_WORDS[t.id] ?? 'panel show open' });
    }
    // Switch agent: the same chat goes on with Claude Code or Codex (and back), from a handover.
    const other: ProviderId | undefined = opts.active.provider === 'claude' ? 'codex' : opts.active.provider === 'codex' ? 'claude' : undefined;
    if (other && opts.installed.includes(other))
      act(`switch:${other}`, `Switch to ${PROVIDER_NAME[other]}`, 'arrow-right', () => void switchAgent(id, other), { keywords: 'continue handover switch agent move conversation' });
    // Lanes: a worktree of its own for this chat, now (its conversation goes along).
    const lane = opts.active.lane;
    if (lane) act('lane:changes', 'Land or discard the lane', 'fork', () => setUi({ railOpen: true, railTab: 'changes' }), { keywords: `lane worktree branch merge land discard ${lane.branch}` });
    else if (!opts.active.chat) act('lane:create', 'Move chat to a lane', 'fork', () => void createLane(id), { keywords: 'lane worktree branch isolate parallel git' });
    const s = opts.active.status;
    if (s === 'running' || s === 'starting' || s === 'awaiting') {
      act('stop', 'Stop the current session', 'stop', () => void interrupt(id), { keywords: 'interrupt cancel halt', tone: 'var(--red)' });
    }
  }

  // Stop all chats (features/stopall): every running turn and all background work, asked once in
  // place; the chats it stopped offer Resume, and "Resume all chats" is here while any does.
  const working = mayStopAll() ? toStop(opts.sessions).length : 0;
  if (working) act('stop-all', 'Stop all chats', 'stop', () => void stopAll(), { confirm: confirmWords(working), keywords: 'pause halt interrupt cancel every everything all sessions agents background' });
  const stopped = mayCall('session.send') ? resumableNow().length : 0;
  if (stopped) act('resume-all', stopped === 1 ? 'Resume the stopped chat' : 'Resume all chats', 'play', () => void resumeAll(), { keywords: 'resume continue carry on stopped paused all sessions' });

  // Race: one task to two agents at once, each in a lane of its own made from this folder.
  const racing = opts.active?.race && !opts.active.race.outcome ? opts.active.race : null;
  if (racing) act('race:show', 'Show the race', 'compare', () => openRace(racing.id), { keywords: 'race side by side both agents compare' });
  const raceCwd = opts.active ? raceFolder(opts.active, null) : ui().homeChat ? null : ui().homeCwd;
  if (raceCwd && !racing) act('race', 'Race', 'compare', () => focusComposer('/race '), { sub: baseName(raceCwd), keywords: 'race two agents claude code codex both compare lanes worktree' });

  for (const p of opts.installed) {
    if (p === opts.homeProvider && !opts.activeId) continue;
    act(`provider:${p}`, `New session with ${PROVIDER_NAME[p]}`, 'compose', () => (setUi({ homeProvider: p }), goHome()), { keywords: 'switch provider agent' });
  }

  act('shortcuts', 'Keyboard shortcuts', 'keyboard', () => openSettings('shortcuts'), { keywords: 'keys hotkeys bindings' });
  // Desktop only: a dev or standalone bridge has no updates to check.
  const update = useStore.getState().update;
  if (update && update.status !== 'unsupported')
    act('update', 'Check for updates', 'reload', () => void checkForUpdate(), { keywords: 'update upgrade version release new' });

  // ── project scripts (run1): "Run dev" for the open session's folder, in its Terminal tab ──
  if (opts.active) {
    const { id: sid, cwd } = opts.active;
    for (const sc of getScripts(cwd)?.scripts ?? []) {
      act(`script:${sc.source}:${sc.name}`, `Run ${sc.name}`, 'play', () => runScriptInPanel(sid, cwd, sc), { sub: sc.run, keywords: `script terminal ${sc.command}` });
    }
  }

  if (opts.caps) {
    const seen = new Set<string>();
    const label = skillLabeller([...opts.caps.commands.map((c) => c.name), ...opts.caps.skills.map((s) => s.name)]);
    for (const c of opts.caps.commands) {
      if (seen.has(c.name)) continue;
      seen.add(c.name);
      const isSkill = c.kind === 'skill';
      items.push({
        id: `cmd:${c.name}`,
        group: isSkill ? 'Skills' : 'Commands',
        title: `${isSkill ? opts.caps.skillTrigger : '/'}${label(c.name)}`,
        keywords: [c.name, c.description].filter(Boolean).join(' '),
        icon: isSkill ? 'skill' : 'prompt',
        tone: isSkill ? SKILL_TONE : undefined,
        run: () => focusComposer(`${isSkill ? opts.caps!.skillTrigger : '/'}${label(c.name)} `),
      });
    }
    for (const sk of opts.caps.skills) {
      if (seen.has(sk.name) || sk.enabled === false) continue;
      seen.add(sk.name);
      items.push({
        id: `skill:${sk.name}`,
        group: 'Skills',
        title: `${opts.caps.skillTrigger}${label(sk.name)}`,
        keywords: [sk.name, sk.description].filter(Boolean).join(' '),
        icon: 'skill',
        tone: SKILL_TONE,
        run: () => focusComposer(`${opts.caps!.skillTrigger}${label(sk.name)} `),
      });
    }
  }

  return isRemote() ? items.filter(offeredRemotely) : items;
}

/**
 * In a paired browser (src/lib/remote.ts): the bridge method an item needs, by its id. An item whose method
 * the browser may not call is not offered: it could only fail, or open a dialog of the desktop's.
 */
const NEEDS: [RegExp, string][] = [
  [/^action:open-folder$/, 'fs.list'],
  [/^action:(history|import)$/, 'history.list'],
  [/^action:save-prompt$/, 'prompts.save'],
  [/^prompt:/, 'prompts.list'],
  [/^action:(settings:|shortcuts$)/, 'app.setSettings'],
  [/^action:customize/, 'custom.open'],
  [/^action:disk$/, 'disk.open'],
  [/^action:(copy-markdown|download)$/, 'session.markdown'],
  [/^action:switch:/, 'session.switchAgent'],
  [/^action:lane:create$/, 'lane.create'],
  [/^action:lane:changes$/, 'lane.land'],
  [/^action:race/, 'race.start'],
  [/^action:update$/, 'update.check'],
  [/^action:script:/, 'term.run'],
];
export const offeredRemotely = (item: Pick<PaletteItem, 'id'>) => NEEDS.every(([id, method]) => !id.test(item.id) || mayCall(method));

// ── recently used ──

const RECENT_KEY = 'sable.palette.recent.v1';

export function loadRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function pushRecent(id: string) {
  try {
    const next = [id, ...loadRecent().filter((x) => x !== id)].slice(0, 12);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
}
