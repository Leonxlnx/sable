import type { SelfIcon } from '@shared/protocol';
import type { IconName } from '@/icons';

/**
 * The mark of each thing Sable's own tools do, for the step's line and the card that asks for it: a plain line
 * icon of what it touches, one per action (start chats, send a message, move a chat, hold one for spare quota),
 * never one wrench for all.
 */
export const SELF_ICON: Record<SelfIcon, IconName> = {
  pin: 'pin',
  archive: 'archive',
  rename: 'pencil',
  chat: 'chat',
  start: 'chats',
  send: 'paper-plane',
  spare: 'hourglass',
  speed: 'bolt',
  read: 'checks',
  mute: 'bell-off',
  project: 'stack',
  account: 'user-switch',
  reset: 'refresh',
  backdrop: 'palette',
  settings: 'sliders',
  model: 'sparkle',
  panel: 'sidebar',
};

/** A mark the bridge named (any string from an older bridge falls back to the settings mark). */
export function selfIcon(icon: string | undefined): IconName {
  return (icon && Object.hasOwn(SELF_ICON, icon) ? SELF_ICON[icon as SelfIcon] : undefined) ?? 'sliders';
}
