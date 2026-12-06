import type { SelfIcon } from '@shared/protocol';
import type { IconName } from '@m/ui/icons';

/**
 * The mark of each thing Sable's own tools do, as the desktop gives it (src/features/self/icons.ts), from the
 * phone's own icon set: one per action (start chats, send a message, move a chat), never one mark for all.
 */
const SELF_ICON: Record<SelfIcon, IconName> = {
  pin: 'pin',
  archive: 'archive',
  rename: 'edit',
  chat: 'chat',
  start: 'chat',
  send: 'share',
  spare: 'gauge',
  speed: 'bolt',
  read: 'checks',
  mute: 'bell',
  project: 'folder',
  account: 'swap',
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
