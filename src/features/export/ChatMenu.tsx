import { updateSession } from '@/state/actions';
import { may, mayCall } from '@/lib/remote';
import { useStore } from '@/state/store';
import { IconButton, Menu, MenuContent, MenuItem, MenuSep, MenuTrigger } from '@/ui';
import { copyChatMarkdown, downloadChat, exportChat } from './export';

/**
 * The open chat's menu in the session header: the chat as Markdown, copied or saved to a file, and its
 * notifications muted or not. In a paired browser (src/lib/remote.ts) the file is a download made in the
 * page, and the desktop's notifications are not its to mute.
 */
export function ChatMenu({ sessionId }: { sessionId: string }) {
  const muted = useStore((s) => !!s.sessions[sessionId]?.muted);
  if (!mayCall('session.markdown')) return null;
  const saves = mayCall('session.export');
  const mutes = may('mute');
  return (
    <Menu>
      <MenuTrigger asChild>
        <IconButton icon="dots" label="Chat menu" />
      </MenuTrigger>
      <MenuContent align="end" width={210}>
        <MenuItem icon="copy" onSelect={() => void copyChatMarkdown(sessionId)}>
          Copy as Markdown
        </MenuItem>
        <MenuItem icon="export" onSelect={() => void (saves ? exportChat(sessionId) : downloadChat(sessionId))}>
          {saves ? 'Export chat' : 'Download as Markdown'}
        </MenuItem>
        {mutes && <MenuSep />}
        {mutes && (
          <MenuItem icon={muted ? 'bell' : 'bell-off'} onSelect={() => void updateSession(sessionId, { muted: !muted })}>
            {muted ? 'Unmute' : 'Mute notifications'}
          </MenuItem>
        )}
      </MenuContent>
    </Menu>
  );
}
