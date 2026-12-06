import { useState } from 'react';
import { selfUndoable, type SelfIcon, type ToolItem } from '@shared/protocol';
import { Icon, type IconName } from '@/icons';
import { openSession, undoSelfChange } from '@/state/actions';
import { useStore } from '@/state/store';
import './self.css';

/** Each change's mark: a plain line icon of what it touched. */
export const SELF_ICON: Record<SelfIcon, IconName> = {
  pin: 'pin',
  archive: 'archive',
  rename: 'pencil',
  chat: 'chat',
  send: 'reply',
  read: 'checks',
  mute: 'bell-off',
  project: 'stack',
  account: 'user',
  reset: 'refresh',
  backdrop: 'palette',
  settings: 'sliders',
  model: 'sparkle',
  panel: 'sidebar',
};

/**
 * A change the agent made to Sable with its own tools (`ToolItem.self`): one quiet line in the conversation,
 * its mark and what changed in a few words ("Pinned 3 chats", "Backdrop: Corner"), with Open for a chat it
 * made or moved and Undo while the bridge can still put it back (a day, in the chat that made it). A message
 * it carried to another chat opens under the line, as it went. It stands where it happened and never folds.
 */
export function SelfStep({ item, sessionId }: { item: ToolItem & { self: NonNullable<ToolItem['self']> }; sessionId: string }) {
  const mark = item.self;
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const other = useStore((s) => (mark.chat && mark.chat !== sessionId && s.sessions[mark.chat] && !s.sessions[mark.chat].archived ? mark.chat : null));
  const undoable = !!mark.undo?.length && (mark.undone || selfUndoable(mark, sessionId, Date.now()));
  const said = mark.said?.filter(Boolean) ?? [];
  const undo = async () => {
    if (busy || mark.undone) return;
    setBusy(true);
    await undoSelfChange(sessionId, item.id);
    setBusy(false);
  };
  return (
    <div className="self-block">
      <div className="self-step" data-undone={mark.undone || undefined}>
        <span className="tool-icon self-icon" aria-hidden>
          <Icon name={SELF_ICON[mark.icon ?? 'settings'] ?? 'settings'} size={14} />
        </span>
        {said.length ? (
          <button type="button" className="self-change self-said-toggle truncate" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {mark.change}
            <Icon name="caret-down" size={11} className="self-caret" />
          </button>
        ) : (
          <span className="self-change truncate">{mark.change}</span>
        )}
        {other && (
          <button type="button" className="preview-btn self-act" onClick={() => openSession(other)}>
            Open
          </button>
        )}
        {undoable ? (
          <button type="button" className="preview-btn self-act" disabled={busy || mark.undone} onClick={undo} aria-label={mark.undone ? 'Undone' : `Undo: ${mark.change}`}>
            {mark.undone ? 'Undone' : 'Undo'}
          </button>
        ) : null}
      </div>
      {open && said.length > 0 && (
        <div className="self-said">
          {said.map((t, i) => (
            <div key={i} className="self-said-text well">
              {t}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
