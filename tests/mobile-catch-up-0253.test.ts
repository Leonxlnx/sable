/**
 * Phone 2.25 catches up with the desktop of 0.2.50 to 0.2.53 where it shows the same thing: a chat at a
 * limit card that owes a decision waits on the person (`SessionMeta.limitWait`: amber, "Waiting: 5-hour
 * limit reached", a waiting notification, never "Stopped with an error"; a desktop without the field
 * keeps the old reading); a decided card says where it went in the desktop's words; times of day follow
 * the phone's own 12 or 24 hour setting; a sub-second sub-agent reads "<1s"; "Nothing is working." only
 * when the sheet has nothing else to say.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoticeItem, SessionMeta } from '@shared/protocol';

vi.mock('@desk/lib/format', async () => await import('../src/lib/format'));
vi.mock('@desk/features/rail/now-model', async () => await import('../src/features/rail/now-model'));

const { limitAction, limitWaitWords, limitWaits, limitWent, waitsOnYou } = await import('../mobile/src/lib/chat-rules');
const { waitChange, waitText } = await import('../mobile/src/lib/notes');
const { widgetCounts } = await import('../mobile/src/lib/widget');
const { clockStyle, clockTime, setClock, stampParts, styleFor } = await import('../mobile/src/lib/clock');
const { clock, resetsText } = await import('../mobile/src/lib/usage-words');
const { agentTime } = await import('../mobile/src/lib/work-now');

const read = (file: string) => readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
const meta = (p: Partial<SessionMeta> = {}) => ({ id: 's1', title: 'Chat', provider: 'claude', status: 'idle', updatedAt: 0, cwd: 'D:/x', ...p }) as SessionMeta;
const NONE = { permissions: [], questions: [] };

describe('a chat at a limit card', () => {
  const at = meta({ status: 'error', lastError: 'You have reached your usage limit.', limitWait: { id: 'n', window: '5-hour limit' } });

  it('waits on the person in the desktop\'s words, and not while a turn runs', () => {
    expect(limitWaits(at)).toBe(true);
    expect(waitsOnYou(at)).toBe(true);
    expect(limitWaitWords(at)).toBe('Waiting: 5-hour limit reached');
    expect(limitWaitWords(meta({ limitWait: { id: 'n' } }))).toBe('Waiting: limit reached');
    expect(limitWaits(meta({ status: 'running', limitWait: { id: 'n' } }))).toBe(false);
    expect(limitWaits(meta({ status: 'starting', limitWait: { id: 'n' } }))).toBe(false);
  });

  it('is an error as before on a desktop that sends no limitWait', () => {
    const old = meta({ status: 'error', lastError: 'You have reached your usage limit.' });
    expect(limitWaits(old)).toBe(false);
    expect(waitsOnYou(old)).toBe(false);
    expect(waitChange(meta({ status: 'running' }), old)).toEqual({ starts: false, ends: false });
  });

  it('starts a waiting notification with the limit\'s words, and its end takes it away', () => {
    expect(waitChange(meta({ status: 'running' }), at)).toEqual({ starts: true, ends: false });
    // The card arrives after the turn already ended with an error: it starts waiting then.
    expect(waitChange(meta({ status: 'error' }), at).starts).toBe(true);
    // Said again (the same wait): nothing new.
    expect(waitChange(at, { ...at }).starts).toBe(false);
    expect(waitText(at, NONE)).toEqual({ text: 'Waiting: 5-hour limit reached' });
    // Decided on the computer (continue at reset), or a turn began: the wait ends.
    expect(waitChange(at, meta({ status: 'error' }))).toEqual({ starts: false, ends: true });
    expect(waitChange(at, meta({ status: 'running', limitWait: { id: 'n' } })).ends).toBe(true);
    // A prompt still reads as its own words.
    expect(waitChange(meta({ status: 'running' }), meta({ status: 'awaiting' })).starts).toBe(true);
    expect(waitText(meta({ status: 'awaiting' }), NONE).text).toBe('Waiting for you');
  });

  it('says a card once: a turn the agent began while it was owed does not say it again when it ends', () => {
    const wake = meta({ status: 'running', limitWait: at.limitWait });
    expect(waitChange(wake, at, at.limitWait!.id).starts).toBe(false);
    // Another card is said.
    expect(waitChange(wake, meta({ status: 'idle', limitWait: { id: 'n2' } }), at.limitWait!.id).starts).toBe(true);
    // A prompt is said whatever card was said.
    expect(waitChange(wake, meta({ status: 'awaiting', limitWait: at.limitWait }), at.limitWait!.id).starts).toBe(true);
  });

  it('counts as waiting on the home-screen widget, unless its sub-agents still work', () => {
    expect(widgetCounts({ a: at })).toEqual({ working: 0, waiting: 1 });
    expect(widgetCounts({ a: { ...at, background: 2 } })).toEqual({ working: 1, waiting: 0 });
    expect(widgetCounts({ a: meta({ status: 'error' }) })).toEqual({ working: 0, waiting: 0 });
  });

  it('is amber with its words on home\'s row, in the chat\'s header and on the top line', () => {
    const home = read('mobile/src/screens/Home.tsx');
    expect(home).toMatch(/hasWork\(s\)\n\s+\? 'working'\n\s+: \/\/[^\n]*\n\s+limitWaits\(s\)\n\s+\? 'awaiting'\n\s+: s\.status === 'error'/);
    expect(home).toContain("s.status !== 'awaiting' && limitWaits(s) ? limitWaitWords(s) : 'Waiting for you'");
    const chat = read('mobile/src/screens/Chat.tsx');
    expect(chat).toContain("wait={connState === 'open' && limitWaits(s) ? limitWaitWords(s) : undefined}");
    expect(chat).toContain('const waiting = waitsOnYou(s) || asks;');
    expect(read('mobile/src/styles/chat.css')).toMatch(/\.chat-wait \{[^}]*color: var\(--amber\);/);
    const app = read('mobile/src/App.tsx');
    expect(app).toContain('const change = waitChange(prior, s, limitSaid.get(s.id));');
    expect(app).toContain('const w = waitText(cur, getState().pending);');
  });
});

describe('a limit card\'s acts', () => {
  const card = (limit: NonNullable<NoticeItem['limit']>) => ({ id: 'n', type: 'notice', variant: 'error', text: 'Limit', ts: 0, limit }) as NoticeItem;
  const NOW = 1_800_000_000_000;

  it('go by the desktop\'s calls: another account with the refused turn, or the reset', () => {
    expect(limitAction('s1', card({ provider: 'claude', next: 'b' }), { id: 'b', label: 'Work' }, false, NOW)).toEqual({ label: 'Continue with Work', method: 'session.switchAccount', params: { sessionId: 's1', refusalId: 'n', retry: true, accountId: 'b' } });
    expect(limitAction('s1', card({ provider: 'claude', resetsAt: NOW + 1000 }), undefined, false, NOW)?.method).toBe('spare.atReset');
  });

  it('are gone once the card is decided, at its reset too', () => {
    expect(limitAction('s1', card({ provider: 'claude', resetsAt: NOW + 1000, atReset: true }), undefined, false, NOW)).toBeNull();
    expect(limitAction('s1', card({ provider: 'claude', continuedWith: 'default' }), undefined, false, NOW)).toBeNull();
  });

  it('say where the chat went as the desktop says it', () => {
    expect(limitWent({ provider: 'claude' }, undefined, undefined)).toBeUndefined();
    expect(limitWent({ continuedWith: 'b' }, 'Work', undefined)).toBe('Continued with Work');
    expect(limitWent({ continuedWith: 'default', atReset: true }, 'Main', undefined)).toBe('Continued at reset');
    expect(limitWent({ continuedWith: 'default', continuedModel: 'claude-sonnet-5' }, 'Main', 'Sonnet 5')).toBe('Continued with Sonnet 5');
    expect(limitWent({ continuedWith: 'x' }, undefined, undefined)).toBe('Continued with another account');
  });
});

describe('the phone\'s clock', () => {
  afterEach(() => setClock(true));
  const seven = new Date(2026, 11, 2, 7, 0, 12).getTime();
  const evening = new Date(2026, 11, 2, 19, 5).getTime();

  it('follows the phone\'s own 12 or 24 hour setting', () => {
    setClock(true);
    expect(clockStyle()).toEqual({ hour12: false, lower: false });
    expect(clockTime(seven)).toBe('07:00');
    expect(clockTime(evening)).toBe('19:05');
    setClock(false, 'en-US');
    expect(clockTime(seven)).toBe('7:00 AM');
    expect(clockTime(evening)).toBe('7:05 PM');
  });

  it('writes the marker in lower case only where the locale does', () => {
    expect(styleFor(false, 'en-US')).toEqual({ hour12: true, lower: false });
    expect(styleFor(false, 'en-GB')).toEqual({ hour12: true, lower: true });
    expect(styleFor(true, 'en-US')).toEqual({ hour12: false, lower: false });
  });

  it('is the limits\' and the conversation\'s time of day', () => {
    setClock(false, 'en-US');
    expect(clock(evening, evening - 60_000)).toBe('7:05 PM');
    expect(resetsText(evening + 2 * 86_400_000, evening)).toMatch(/^resets \w{3} 7:05 PM$/);
    expect(stampParts(evening, evening)).toEqual({ day: '', time: '7:05 PM' });
    setClock(true);
    expect(clock(evening, evening - 60_000)).toBe('19:05');
    expect(stampParts(evening, evening + 3 * 86_400_000).time).toBe('19:05');
    expect(read('mobile/src/screens/Synthetic.tsx')).toContain("import { stampParts } from '@m/lib/clock';");
    expect(read('mobile/src/lib/usage-words.ts')).not.toContain('hour12: false');
  });

  it('is asked of Android at start and on every return to the screen', () => {
    const native = read('mobile/src/lib/native.ts');
    expect(native).toContain('System.clock()).then((r) => setClock(r.h24 !== false)');
    expect(native).toContain('onScreenChange((on) => on && ask());');
    expect(read('mobile/android/app/src/main/java/io/github/leonxlnx/sable/mobile/SystemPlugin.java')).toContain('DateFormat.is24HourFormat(getContext())');
  });
});

describe('Working now and a sub-agent\'s time', () => {
  it('a sub-agent that took under a second reads "<1s", never "420ms"', () => {
    expect(agentTime(420)).toBe('<1s');
    expect(agentTime(1)).toBe('<1s');
    expect(agentTime(0)).toBe('');
    expect(agentTime(undefined)).toBe('');
    expect(agentTime(5000)).toBe('5s');
    expect(read('mobile/src/screens/Timeline.tsx')).toContain('agentTime(stats?.durationMs)');
  });

  it('"Nothing is working." only when the head says nothing either', () => {
    expect(read('mobile/src/screens/WorkSheet.tsx')).toContain('{nothing && !w.head && <p className="wn-empty">Nothing is working.</p>}');
  });
});

describe('home\'s live card of a turn that ended at a limit card', () => {
  it('waits, amber, with the limit\'s words, never red with the error', () => {
    const home = read('mobile/src/screens/Home.tsx');
    expect(home).toContain('const limited = done && limitWaits(s);');
    expect(home).toContain("const failed = done && s.status === 'error' && !limited;");
    expect(home).toContain("data-done={done ? (limited ? 'wait' : failed ? 'error' : 'ok') : undefined}");
    expect(read('mobile/src/styles/home.css')).toMatch(/\.live-row\[data-done='wait'\] \.live-text \{\n {2}color: var\(--amber\);/);
  });
});
