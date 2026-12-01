import { Preferences } from './plugins';

/**
 * Which interface a paired browser shows (web access). A tablet or a computer gets the desktop's own
 * interface (`src/`, built by vite.web-desk.config.ts into `desk/`); a phone's browser keeps the phone's.
 * Chosen by the SCREEN's shorter side, so a rotation or a narrowed window never switches interface, and
 * only once a pairing is kept: pairing itself (the one-time fragment, the device approval, a removal) is
 * always the phone's screen, which reads and erases the fragment before anything else.
 */
export const DESK_PATH = '/desk/index.html';
/** The shortest screen side, in CSS pixels, that gets the desktop's interface (an iPad mini is 744). */
export const DESK_MIN_SIDE = 700;

export interface DeskSignals {
  screen: { width: number; height: number };
  hash: string;
  search: string;
  paired: boolean;
}

/** Pure: whether these signals choose the desktop's interface. `?phone` (a removal, or by hand) keeps the phone's. */
export function choosesDesk(s: DeskSignals, ignoreQuery = false): boolean {
  if (Math.min(s.screen.width, s.screen.height) < DESK_MIN_SIDE) return false;
  if (/(^#|&)p=/.test(s.hash)) return false;
  if (!ignoreQuery && /(^\?|&)phone(=|&|$)/.test(s.search)) return false;
  return s.paired;
}

/** Whether this page should load the desktop's interface now. */
export async function wantsDesk(ignoreQuery = false): Promise<boolean> {
  let paired = false;
  try {
    paired = !!(await Preferences.get({ key: 'pairing' })).value;
  } catch {
    /* no storage: the phone's screen says what it can */
  }
  return choosesDesk({ screen: { width: screen.width, height: screen.height }, hash: location.hash, search: location.search, paired }, ignoreQuery);
}
