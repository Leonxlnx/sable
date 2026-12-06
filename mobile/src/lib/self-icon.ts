import type { SelfIcon } from '@shared/protocol';
import type { IconName } from '../ui/icons';

/**
 * The mark of each thing Sable's own tools do, as the desktop gives it (src/features/self/icons.ts), from the
 * phone's own icon set, the same Phosphor marks: one per action (start chats, send a message, move a chat), never one mark for all.
 */
const SELF_ICON: Record<SelfIcon, IconName> = {
  pin: 'pin',
  archive: 'archive',
  rename: 'edit',
  chat: 'chat',
  start: 'chats',
  send: 'plane',
  spare: 'hourglass',
  speed: 'bolt',
  read: 'checks',
  mute: 'muted',
  project: 'folder',
  account: 'userSwitch',
  reset: 'retry',
  backdrop: 'image',
  settings: 'sliders',
  model: 'sparkle',
  panel: 'sidebar',
};

/** A mark the bridge named (anything unknown is the settings mark). */
export function selfIcon(icon: string | undefined): IconName {
  return (icon && Object.hasOwn(SELF_ICON, icon) ? SELF_ICON[icon as SelfIcon] : undefined) ?? 'sliders';
}
