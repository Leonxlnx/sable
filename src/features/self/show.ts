import type { AppShow } from '@shared/protocol';
import { openSession, openSettings, showRailTab } from '@/state/actions';
import { railKey, railRemember } from '@/state/rail-memory';
import { useStore, type SettingsSection } from '@/state/store';

const PAGES: readonly SettingsSection[] = ['general', 'appearance', 'accounts', 'usage', 'models', 'permissions', 'phone', 'customize', 'profile', 'prompts', 'shortcuts', 'about'];

/**
 * What the agent asked this window to show with Sable's own tools (`app.show`, server/core/self-control.ts):
 * a chat, a side panel tab of its chat, a Settings page, each by the window's own action. A panel tab of a
 * chat not on screen is remembered for that chat (its panel is its own), so it shows when the chat opens.
 */
export function handleShow(show: AppShow) {
  const s = useStore.getState();
  if (show.kind === 'chat') {
    if (s.sessions[show.sessionId]) openSession(show.sessionId);
    return;
  }
  if (show.kind === 'settings') {
    if ((PAGES as readonly string[]).includes(show.page)) openSettings(show.page as SettingsSection);
    return;
  }
  if (!s.sessions[show.sessionId]) return;
  if (s.ui.activeSessionId === show.sessionId) return showRailTab(show.tab);
  useStore.setState((st) => ({ ui: { ...st.ui, railMemory: railRemember(st.ui.railMemory, railKey(show.sessionId), { open: true, tab: show.tab }) } }));
}
