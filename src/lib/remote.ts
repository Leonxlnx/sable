import { useSyncExternalStore, type ComponentType } from 'react';
import type { RemoteCaps } from '@shared/remote';

/**
 * What this window may do when it is the desktop's interface in a paired browser (web access): the
 * `remote` object of the filtered hello (`server/services/web-desk.ts`), put here by the browser's
 * transport (`src/web/bridge-web.ts`). Null in the desktop window, where everything is offered.
 *
 * One rule for every feature: ask here, in ONE place per feature (its tab list, its menu builder, its
 * route), and hide or disable there. Components never test for a browser themselves.
 */
let caps: RemoteCaps | null = null;
const listeners = new Set<() => void>();

/** Set by the browser's transport when a hello answers (never in the desktop window). */
export function setRemote(next: RemoteCaps | null) {
  caps = next;
  for (const l of listeners) l();
}

/** The browser's capabilities, or null in the desktop window. */
export const remote = (): RemoteCaps | null => caps;

/** True in a paired browser. */
export const isRemote = () => caps !== null;

/** Whether a feature is offered: always in the desktop window; in a browser what its capability says. */
export const may = (key: keyof RemoteCaps): boolean => caps === null || !!caps[key];

/** Called whenever a hello brings capabilities (or they go); returns the unsubscribe. */
export const onRemote = (l: () => void) => subscribe(l);

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** `may` for a component (re-renders when a hello brings other capabilities). */
export const useMay = (key: keyof RemoteCaps): boolean => useSyncExternalStore(subscribe, () => may(key));

/** `isRemote` for a component. */
export const useRemote = (): boolean => useSyncExternalStore(subscribe, isRemote);

/** What Settings shows in a paired browser instead of the desktop's sections (put here by the browser's entry). */
export type RemoteSettings = ComponentType<{ open: boolean; onClose: () => void }>;
let settingsSheet: RemoteSettings | null = null;
export const setRemoteSettings = (c: RemoteSettings | null) => void (settingsSheet = c);
/** The browser's own settings sheet, or null: the desktop's Settings. */
export const remoteSettings = (): RemoteSettings | null => (caps === null ? null : settingsSheet);
