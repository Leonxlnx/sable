import type { ToolItem } from '../../shared/protocol';
import { WIDGET_SERVER } from './widget-tool';

/**
 * Sable's own tools for a chat's agent: it sees and operates the app it runs in, by the same bridge
 * methods the window calls (server/core/self-control.ts runs every call). Four tools with an action
 * each, so the descriptions stay short: `sable_read` (always allowed, changes nothing), `sable_chats`
 * (open, start, message and organize chats and projects), `sable_accounts` (move a chat, where new chats
 * start, a limit reset in the agent's own dialog, Spare), `sable_app` (the backdrop, a short list of
 * settings, this chat's model, effort and speed, what the window shows). Claude Code gets them from the
 * in-process MCP server (claude-widget.ts), Codex as client-defined dynamic tools (codex.ts); OpenCode,
 * delegated children, read-only checks and the Customize chat get none (`selfToolsFor`).
 */

export const SELF_TOOLS = ['sable_read', 'sable_chats', 'sable_accounts', 'sable_app'] as const;
export type SelfTool = (typeof SELF_TOOLS)[number];

/** The tool's full name inside Claude Code. */
export const selfToolId = (t: SelfTool) => `mcp__${WIDGET_SERVER}__${t}`;
export const SELF_TOOL_IDS = SELF_TOOLS.map(selfToolId);

/** Which of Sable's own tools a name from either agent is: its exact names only (another server's tool may end the same). */
export function selfToolOf(name: string | undefined): SelfTool | undefined {
  if (!name) return undefined;
  return SELF_TOOLS.find((t) => name === t || name === selfToolId(t));
}

export const isSelfTool = (name: string | undefined) => !!selfToolOf(name);

export const CHAT_ACTIONS = ['open', 'new', 'send', 'pin', 'unpin', 'rename', 'archive', 'unarchive', 'read', 'unread', 'mute', 'unmute', 'new_project', 'rename_project', 'move_folder', 'order'] as const;
export const ACCOUNT_ACTIONS = ['move', 'default', 'reset', 'continue_at_reset', 'spare'] as const;
export const APP_ACTIONS = ['backdrop', 'setting', 'model', 'show', 'customize'] as const;
export const READ_ABOUT = ['chat', 'chats', 'accounts', 'settings'] as const;
export const PANEL_TABS = ['changes', 'browser', 'terminal', 'agents', 'files', 'tasks', 'context'] as const;
export const SETTINGS_PAGES = ['general', 'appearance', 'accounts', 'usage', 'models', 'permissions', 'phone', 'customize', 'profile', 'prompts', 'shortcuts', 'about'] as const;
export const SETTING_NAMES = ['notifications', 'chat_titles', 'reply_first', 'interrupt_waiting', 'account_order', 'lanes', 'folder_order', 'browser_tab', 'device', 'remote_control', 'chrome', 'computer_use'] as const;
export const AGENT_NAMES = ['claude', 'codex', 'opencode', 'demo'] as const;

/** The agent's only guidance, one per tool: what it is for, what it changes, what needs the person. */
export const SELF_DESCRIPTIONS: Record<SelfTool, string> = {
  sable_read: `See what Sable, the app you run in, shows and holds now. Changes nothing.

about: "chat" (default) this chat's agent, model, effort, speed, mode, account, folder, lane, capabilities, status, and what the window shows (another chat's with \`chat\`: its state, never its conversation); "chats" the sidebar: projects, folders and chats with id, title, status, pinned, archived, unread, muted, account and last activity, 40 at a time (\`offset\`, \`query\` on titles, \`archived\`); "accounts" every agent's accounts in the order Sable uses them, with plan and each limit window's share used and reset; "settings" what sable_app may change, with current and allowed values. Read before you change: ids come from here.`,
  sable_chats: `Open, start, message and organize chats and projects in Sable's sidebar, as the person would.

open (chat): show it. new (agent, folder from the sidebar or "none", optional model, mode, effort, title, message; show): start a chat. send (chat, message): message another chat; it waits behind that chat's running turn (never steered in). new and send with a message ask the person first; at most 3 chats started and 5 messages sent per message of the person's. pin, unpin, archive, unarchive, read, unread, mute, unmute (chats: up to 50 ids). rename (chat, title). new_project (name, optional folders), rename_project (project, name), move_folder (folder, project or "none"), order (order: the sidebar's top entries in order: folder paths, project ids, "chats"). Never deletes anything. Each change shows as a step with Undo where it can be undone.`,
  sable_accounts: `Accounts and plan limits for chats, as the person would.

move (account; chat, default this chat): move a chat to another account of its agent; asks the person first; a chat at work moves when its turn is over; a move to an account whose window the chat's model needs is full (its 5-hour window, its cap, a week) is held, and Sable makes it by itself once that window resets and a fresh reading shows room (no wake-up of yours is needed for it; the person's own later move or a cancel replaces it). default (agent, account): the account new chats start on. reset (agent, account): opens the agent's own limit-reset dialog where it offers one; the person reads and confirms there, Sable spends nothing. continue_at_reset: this chat, waiting on a limit card, carries on when the window resets. spare (message): holds a message for this chat until an account has quota that would expire unused; asks the person first. Never signs in or out, adds or removes accounts, or spends credits.`,
  sable_app: `Sable's look, a few settings, this chat's model and what the window shows.

backdrop (backdrop: preset, or any of pattern, style, colour, hue, saturation, amount, chat_amount, speed, detail, angle, reach, focus_x, focus_y, react, off): the light behind the app. setting (setting, value; agent for a capability default). model (model, effort, speed): this chat's, taken before the next message; another agent's model is the person's choice. show (panel: a side panel tab of this chat, or settings: a Settings page). customize: shows the Customize chat (or Settings › Customize), where the person changes Sable's styles. Each change shows as a step with Undo. Never changes modes, sign-ins, credits or custom styles.`,
};

type Param = { type: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'objects' | 'any'; description: string; enum?: readonly string[]; items?: 'string'; props?: Record<string, Param> };

const BACKDROP_PROPS: Record<string, Param> = {
  preset: { type: 'string', description: 'A preset by name: Quiet, Streaks, Corner, ASCII, Halftone, Still, Mono, Vivid. Other fields apply over it.' },
  pattern: { type: 'string', description: 'streaks, tubes, tiles or aurora.', enum: ['streaks', 'tubes', 'tiles', 'aurora'] },
  style: { type: 'string', description: 'dither, ascii, halftone or soft.', enum: ['dither', 'ascii', 'halftone', 'soft'] },
  colour: { type: 'string', description: "agent (the agent's palette), mono, or custom (with hue and saturation).", enum: ['agent', 'mono', 'custom'] },
  hue: { type: 'number', description: 'Custom colour hue, 0 to 360.' },
  saturation: { type: 'number', description: 'Custom colour saturation, 0 to 100.' },
  amount: { type: 'number', description: 'Strength on home, 0 to 100.' },
  chat_amount: { type: 'number', description: 'Strength in a chat, 0 to 100.' },
  speed: { type: 'number', description: '0 (still) to 100.' },
  detail: { type: 'number', description: 'Cell size, 0 coarse to 100 fine.' },
  angle: { type: 'number', description: 'Direction of streaks and tubes, 0 to 180.' },
  reach: { type: 'number', description: 'How far the light spreads, 0 to 100.' },
  focus_x: { type: 'number', description: 'Where the light gathers across the stage, 0 to 1.' },
  focus_y: { type: 'number', description: 'Where the light gathers down the stage, 0 to 1.' },
  react: { type: 'boolean', description: 'The light answers the pointer and a send.' },
  off: { type: 'boolean', description: 'true: no backdrop; false: the pattern again.' },
};

/** Every tool's inputs, one table for the Codex schemas and the Claude zod shapes. */
export const SELF_PARAMS: Record<SelfTool, Record<string, Param>> = {
  sable_read: {
    about: { type: 'string', description: 'chat, chats, accounts or settings.', enum: READ_ABOUT },
    chat: { type: 'string', description: 'about chat: another chat by id.' },
    offset: { type: 'number', description: 'about chats: the first row, for the next page.' },
    query: { type: 'string', description: 'about chats: only chats whose title holds these words.' },
    archived: { type: 'boolean', description: 'about chats: the archived chats.' },
  },
  sable_chats: {
    action: { type: 'string', description: 'What to do.', enum: CHAT_ACTIONS },
    chat: { type: 'string', description: 'A chat id (open, send, rename).' },
    chats: { type: 'array', items: 'string', description: 'Chat ids (pin, unpin, archive, unarchive, read, unread, mute, unmute).' },
    title: { type: 'string', description: 'rename: the new title; new: an optional title.' },
    message: { type: 'string', description: 'new: the first message; send: the message.' },
    agent: { type: 'string', description: 'new: the agent (default: the default agent).', enum: AGENT_NAMES },
    folder: { type: 'string', description: 'new: a folder from the sidebar, or "none" for a chat of its own; move_folder: the folder.' },
    model: { type: 'string', description: 'new: a model id from sable_read settings.' },
    mode: { type: 'string', description: "new: a mode id that asks (never one that never asks)." },
    effort: { type: 'string', description: 'new: an effort level.' },
    show: { type: 'boolean', description: 'new: open it on screen.' },
    starts: { type: 'objects', description: 'new: up to 3 chats at once, each with agent, folder, model, mode, effort, title, message (one card asks for all).', props: {
      agent: { type: 'string', description: 'The agent.', enum: AGENT_NAMES },
      folder: { type: 'string', description: 'A folder from the sidebar, or "none".' },
      model: { type: 'string', description: 'A model id.' },
      mode: { type: 'string', description: 'A mode id that asks.' },
      effort: { type: 'string', description: 'An effort level.' },
      title: { type: 'string', description: 'A title.' },
      message: { type: 'string', description: 'The first message.' },
    } },
    name: { type: 'string', description: 'new_project, rename_project: the name.' },
    project: { type: 'string', description: 'rename_project: the project id; move_folder: the project id, or "none" to take the folder out.' },
    folders: { type: 'array', items: 'string', description: 'new_project: folders to put in it.' },
    order: { type: 'array', items: 'string', description: 'order: top entries in order (folder paths, project ids, "chats").' },
  },
  sable_accounts: {
    action: { type: 'string', description: 'What to do.', enum: ACCOUNT_ACTIONS },
    account: { type: 'string', description: 'An account id or name from sable_read accounts.' },
    agent: { type: 'string', description: "default, reset: the agent (default: this chat's).", enum: AGENT_NAMES },
    chat: { type: 'string', description: 'move: a chat id (default: this chat).' },
    message: { type: 'string', description: 'spare: the message to hold.' },
  },
  sable_app: {
    action: { type: 'string', description: 'What to do.', enum: APP_ACTIONS },
    backdrop: { type: 'object', description: 'backdrop: the fields to change.', props: BACKDROP_PROPS },
    setting: { type: 'string', description: 'setting: which one (sable_read settings lists them).', enum: SETTING_NAMES },
    value: { type: 'any', description: 'setting: the new value (on or off, or one of the values sable_read settings lists).' },
    agent: { type: 'string', description: 'setting: the agent a capability default is for.', enum: AGENT_NAMES },
    model: { type: 'string', description: "model: a model id of this chat's agent." },
    effort: { type: 'string', description: 'model: an effort level of the model.' },
    speed: { type: 'string', description: 'model: a speed id, or standard.' },
    panel: { type: 'string', description: "show: a side panel tab of this chat.", enum: PANEL_TABS },
    settings: { type: 'string', description: 'show: a Settings page.', enum: SETTINGS_PAGES },
  },
};

type Json = Record<string, unknown>;
const jsonOf = (p: Param): Json => {
  const base: Json = { description: p.description };
  if (p.type === 'any') return { ...base, type: ['string', 'number', 'boolean'] };
  if (p.type === 'array') return { ...base, type: 'array', items: { type: 'string' } };
  if (p.type === 'object') return { ...base, type: 'object', properties: Object.fromEntries(Object.entries(p.props ?? {}).map(([k, v]) => [k, jsonOf(v)])), additionalProperties: false };
  if (p.type === 'objects') return { ...base, type: 'array', items: { type: 'object', properties: Object.fromEntries(Object.entries(p.props ?? {}).map(([k, v]) => [k, jsonOf(v)])), additionalProperties: false } };
  return { ...base, type: p.type, ...(p.enum ? { enum: [...p.enum] } : {}) };
};

/** JSON Schema of each tool's input (Codex dynamic tools; the Claude server builds the same shape in zod). */
export const SELF_INPUT_SCHEMAS: Record<SelfTool, Json> = Object.fromEntries(
  SELF_TOOLS.map((t) => [t, { type: 'object', properties: Object.fromEntries(Object.entries(SELF_PARAMS[t]).map(([k, p]) => [k, jsonOf(p)])), ...(t === 'sable_read' ? {} : { required: ['action'] }), additionalProperties: false }]),
) as unknown as Record<SelfTool, Json>;

/**
 * Codex's namespace for the acting tools: they wait behind its tool search until the agent looks for them
 * (a call arrives as `{ namespace: 'sable_self', tool: 'sable_chats' }`); Claude Code defers them with a
 * search hint. Reading is in every request; the guidance names all four.
 */
export const SELF_NAMESPACE = 'sable_self';
export const SELF_NAMESPACE_DESCRIPTION = 'Sable itself: open, start, message and organize chats and projects; move a chat to another account; the backdrop, settings, this chat’s model and what the window shows.';
export const SELF_SEARCH_HINT = 'Sable itself: chats, sidebar, projects, accounts, limits, backdrop, settings, side panel';

/** A Codex call of one of these tools: a bare name, or Sable's own namespace (never another namespace's tool of the same name). */
export const selfCallOf = (tool: unknown, namespace: unknown): SelfTool | undefined => (!namespace || namespace === SELF_NAMESPACE ? selfToolOf(typeof tool === 'string' ? tool : undefined) : undefined);

/** The tools a chat's agent gets: reading always, acting while the person allows it. */
export const selfToolsOffered = (acting: boolean): readonly SelfTool[] => (acting ? SELF_TOOLS : ['sable_read']);

const READ_TITLES: Record<string, string> = { chat: 'Read this chat in Sable', chats: "Read Sable's sidebar", accounts: 'Read the accounts in Sable', settings: "Read Sable's settings" };
const ACT_TITLES: Record<string, string> = {
  open: 'Open a chat', new: 'Start a chat', send: 'Message a chat', pin: 'Pin chats', unpin: 'Unpin chats', rename: 'Rename a chat', archive: 'Archive chats', unarchive: 'Unarchive chats',
  read: 'Mark chats read', unread: 'Mark chats unread', mute: 'Mute chats', unmute: 'Unmute chats', new_project: 'Make a project', rename_project: 'Rename a project', move_folder: 'Move a folder', order: 'Order the sidebar',
  move: 'Move a chat to another account', default: 'Choose where new chats start', reset: 'Open a limit reset', continue_at_reset: 'Continue at the reset', spare: 'Hold a message for spare quota',
  backdrop: 'Change the backdrop', setting: 'Change a setting', model: "Change this chat's model", show: 'Show in Sable', customize: 'Open Customize Sable',
};

/** How the timeline shows a call before it has run: what it is about to do (the bridge sets what changed, `ToolItem.self`). */
export function describeSelfCall(name: string, input: unknown): Pick<ToolItem, 'kind' | 'title' | 'detail'> {
  const tool = selfToolOf(name);
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  if (tool === 'sable_read') return { kind: 'other', title: READ_TITLES[typeof o.about === 'string' ? o.about : 'chat'] ?? READ_TITLES.chat, detail: {} };
  const action = typeof o.action === 'string' ? o.action : '';
  return { kind: 'other', title: ACT_TITLES[action] ?? 'Change Sable', detail: {} };
}

/** Codex's `item/tool/call` answer. */
export function selfDynamicAnswer(r: { ok: boolean; text: string }): { contentItems: { type: 'inputText'; text: string }[]; success: boolean } {
  return { contentItems: [{ type: 'inputText', text: r.text }], success: r.ok };
}
