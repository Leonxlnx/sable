/**
 * The desktop's own interface in a paired browser (web access, `server/services/web-desk.ts`): what that
 * browser may do, one object the filtered `app.hello` carries as `remote`. Absent in the desktop window.
 * The window reads it in one place per feature (`src/lib/remote.ts`); the bridge's table decides it.
 */
export interface RemoteCaps {
  /** Start a chat in a folder the desktop already knows. */
  newChat: boolean;
  send: boolean;
  steer: boolean;
  stop: boolean;
  /** Edit in place, remove, reorder and send now queued messages. */
  queue: boolean;
  /** Take a queued message back into the field (Edit). */
  takeBack: boolean;
  /** Answer permissions and questions this browser was shown. */
  answer: boolean;
  model: boolean;
  mode: boolean;
  /** Mute a chat's notifications on the desktop. */
  mute: boolean;
  /** Rename, pin, archive, mark read. */
  arrange: boolean;
  search: boolean;
  changes: boolean;
  /** Mark changes seen (the Changes tab's review marks). */
  review: boolean;
  /** Commit from the Changes tab. */
  commit: boolean;
  /** Pull requests in the Changes tab. */
  pulls: boolean;
  agents: boolean;
  context: boolean;
  limits: boolean;
  /** The Files tab: only a chat's shared files. */
  files: 'shared' | false;
  /** Modes that never ask may be chosen (the desktop lets web devices steer those chats, `webSteerDanger`). */
  dangerModes: boolean;
  /** Every desktop method the bridge's table allows this browser: the window refuses the rest itself, with no round trip. */
  methods: string[];
}

/** The answer a browser gets for a desktop method its table refuses (the window shows it as is). */
export const DESK_REFUSED = 'Not available in the browser.';

/** The first call of a desk link: `app.hello` with this, inside the sealed channel. */
export const DESK_HELLO = { ui: 'desk' } as const;
