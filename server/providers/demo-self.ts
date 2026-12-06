import type { Script } from './demo-script';
import { describeSelfCall, selfToolId, type SelfTool } from './self-tool';

/**
 * The Demo agent operating Sable with its own tools (`self-tool.ts`, run by `core/self-control.ts`),
 * so every part is tested and filmed without quota: "organize my sidebar", "switch this chat to another
 * account", "change the backdrop", "start two chats for me", "open the browser". Each call is a real
 * call: the bridge reads, asks the person on its card where it must, changes the app through the
 * window's own methods and marks the step with what changed.
 */

export type SelfRun = (tool: SelfTool, args: unknown, stepId?: string) => Promise<{ ok: boolean; text: string }>;

/** One call as a step: the row, the bridge's answer as its result. */
async function call(s: Script, self: SelfRun | undefined, tool: SelfTool, input: Record<string, unknown>): Promise<{ ok: boolean; text: string }> {
  const name = selfToolId(tool);
  const row = await s.tool({ name, ...describeSelfCall(name, input), input });
  s.start(row);
  const answer = self ? await self(tool, input, row) : { ok: false, text: 'Sable cannot do that in this session.' };
  await s.pause(80, 140);
  s.complete(row, { text: answer.text, ...(answer.ok ? {} : { isError: true }) }, answer.ok ? 'done' : 'error');
  return answer;
}

/** The chat ids a sidebar read lists, in its order. */
const chatIds = (text: string) => [...text.matchAll(/^- (\S+) "/gm)].map((m) => m[1]);
/** The account ids an accounts read lists for one agent, with whether each is this chat's or signed in. */
const accountRows = (text: string) => [...text.matchAll(/^- (.+?) \(id (\S+?)\)[^\n]*?(\[[^\]]*\])?: ([^\n]*)$/gm)].map((m) => ({ name: m[1], id: m[2], marks: m[3] ?? '', signedIn: !/not signed in/.test(m[4]) }));

export async function organize(s: Script, self?: SelfRun) {
  await s.say('I will look at the sidebar first, then pin what you work on and gather the rest.');
  const read = await call(s, self, 'sable_read', { about: 'chats' });
  if (!read.ok) {
    await s.say(`I could not read the sidebar: ${read.text}`);
    return s.finish();
  }
  const others = chatIds(read.text).filter((id) => id !== s.rt.id);
  const pin = others.slice(0, 2);
  if (pin.length) await call(s, self, 'sable_chats', { action: 'pin', chats: pin });
  const rest = others.slice(2);
  if (rest.length) await call(s, self, 'sable_chats', { action: 'read', chats: rest });
  await call(s, self, 'sable_chats', { action: 'new_project', name: 'Release work' });
  await s.say(pin.length ? 'Pinned the two chats you touched last, marked the rest read and made a project for the release work. Each step has its Undo.' : 'Made a project for the release work; there were no other chats to pin yet.');
  s.finish();
}

export async function switchAccount(s: Script, self?: SelfRun) {
  await s.say('I will check the accounts and their limits, then move this chat to the one with the most room.');
  const read = await call(s, self, 'sable_read', { about: 'accounts' });
  // The agent's own section: the one that names this chat's account.
  const own = read.text.split('\n\n').find((part) => part.includes('[this chat')) ?? '';
  const rows = accountRows(own);
  const to = rows.find((r) => !r.marks.includes('this chat') && r.signedIn);
  if (!to) {
    await s.say('There is no other signed-in account to move to: add one in Settings › Accounts.');
    return s.finish();
  }
  const moved = await call(s, self, 'sable_accounts', { action: 'move', account: to.id });
  await s.say(moved.ok ? `This chat moves to ${to.name} when this turn is over.` : `It stays where it is: ${moved.text}`);
  s.finish();
}

export async function backdrop(s: Script, self?: SelfRun) {
  await call(s, self, 'sable_read', { about: 'settings' });
  const done = await call(s, self, 'sable_app', { action: 'backdrop', backdrop: { preset: 'Corner', speed: 50 } });
  await s.say(done.ok ? 'The backdrop is Corner now, a little livelier. The step has an Undo if you liked the old one better.' : `I could not change it: ${done.text}`);
  s.finish();
}

export async function startChats(s: Script, self?: SelfRun) {
  await s.say('I will start two chats of their own for the two jobs, each with its first message.');
  const done = await call(s, self, 'sable_chats', {
    action: 'new',
    starts: [
      { agent: 'demo', folder: 'none', title: 'Release notes for 0.3.0', message: 'Draft the release notes for 0.3.0 from the merged changes: what is new, what changed, what was fixed. Plain words, one line each.' },
      { agent: 'demo', folder: 'none', title: 'Check the changelog links', message: 'Check every link in CHANGELOG.md and list the ones that fail.' },
    ],
  });
  await s.say(done.ok ? 'Both chats are running; they show in the sidebar under Chats.' : `Nothing was started: ${done.text}`);
  s.finish();
}

export async function showBrowser(s: Script, self?: SelfRun) {
  const done = await call(s, self, 'sable_app', { action: 'show', panel: 'browser' });
  await s.say(done.ok ? 'The Browser tab is open beside the chat. Tell me the page and what to do there, and I will work it with the browser tools.' : `I could not open it: ${done.text}`);
  s.finish();
}
