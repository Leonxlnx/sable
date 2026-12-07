import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileDiff, PhoneItem } from '@shared/protocol';
import { fromRoot, sameFile } from '../mobile/src/lib/from-root';
import { changeLabels } from '../mobile/src/lib/asks';
import { END_NEAR, followStep, keepsEnd } from '../mobile/src/lib/follow';
import { wholeText } from '../mobile/src/lib/whole-text';
import { HOP_MS, questionHop } from '../mobile/src/lib/question-hop';
import { HOLD_ACCEPTED_MS, HOLD_SENT_MS, holdAnswered, holdLeft, keyHeld, type Hold } from '../mobile/src/lib/send-key';

const src = (f: string) => readFileSync(path.join(__dirname, '..', 'mobile', 'src', f), 'utf8').replace(/\r\n/g, '\n');

// Review r04 of the phone track (cook/compare/r04-phone-review.md): behaviour, not source text.

describe('#1 a permission says where it reaches, whole', () => {
  it('a path inside the chat folder is said from there, with its own slashes', () => {
    expect(fromRoot('D:\\work\\relay-api\\src\\server\\session.ts', 'D:\\work\\relay-api')).toBe('src\\server\\session.ts');
    expect(fromRoot('d:/work/relay-api/src/a.ts', 'D:\\Work\\relay-api\\')).toBe('src/a.ts');
    expect(fromRoot('/home/me/relay-api/src/a.ts', '/home/me/relay-api/')).toBe('src/a.ts');
    expect(fromRoot('\\\\nas\\share\\repo\\a.ts', '\\\\NAS\\share\\repo')).toBe('a.ts');
  });
  it('a path with a . or .. segment is never inside, wherever it seems to point', () => {
    expect(fromRoot('C:\\repo\\src\\..\\..\\Users\\me\\AppData\\Roaming\\Startup\\run.bat', 'C:\\repo')).toBe('C:\\repo\\src\\..\\..\\Users\\me\\AppData\\Roaming\\Startup\\run.bat');
    expect(fromRoot('/home/me/repo/../.ssh/authorized_keys', '/home/me/repo')).toBe('/home/me/repo/../.ssh/authorized_keys');
    expect(fromRoot('/home/me/repo/./src/a.ts', '/home/me/repo')).toBe('/home/me/repo/./src/a.ts');
    expect(fromRoot('/home/me/repo//etc/passwd', '/home/me/repo')).toBe('/home/me/repo//etc/passwd');
    // a root that is itself odd shortens nothing
    expect(fromRoot('C:\\repo\\a.ts', 'C:\\repo\\..\\repo')).toBe('C:\\repo\\a.ts');
  });
  it('a drive, the file system root or a server alone shortens nothing', () => {
    expect(fromRoot('C:\\Windows\\System32\\drivers\\etc\\hosts', 'C:\\')).toBe('C:\\Windows\\System32\\drivers\\etc\\hosts');
    expect(fromRoot('C:\\Windows\\win.ini', 'C:')).toBe('C:\\Windows\\win.ini');
    expect(fromRoot('/etc/hosts', '/')).toBe('/etc/hosts');
    expect(fromRoot('\\\\nas\\share\\a.ts', '\\\\nas')).toBe('\\\\nas\\share\\a.ts');
  });
  it('case counts on a POSIX path, not on a Windows one; a backslash is no separator on POSIX', () => {
    expect(fromRoot('/home/me/Repo/a.ts', '/home/me/repo')).toBe('/home/me/Repo/a.ts');
    expect(fromRoot('C:\\Repo\\a.ts', 'c:\\repo')).toBe('a.ts');
    expect(fromRoot('/home/me/repo\\a.ts', '/home/me/repo')).toBe('/home/me/repo\\a.ts');
    // never across kinds
    expect(fromRoot('/c/repo/a.ts', 'C:\\repo')).toBe('/c/repo/a.ts');
    expect(fromRoot('src/a.ts', '/home/me/repo')).toBe('src/a.ts');
    expect(fromRoot('/home/me/repo-old/a.ts', '/home/me/repo')).toBe('/home/me/repo-old/a.ts');
    expect(fromRoot('/home/me/repo', '/home/me/repo')).toBe('/home/me/repo');
  });
  it('nothing in a permission sheet cuts a path to an ellipsis', () => {
    const css = src('styles/sheets.css');
    const holder = /\.ask-(path|path-dir|path-name|diff-name|diff|well)(?![\w-])/;
    const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(([, sel]) => sel.split(',').some((x) => holder.test(x.trim().split(/\s+/).pop() ?? '')));
    expect(rules.length).toBeGreaterThan(4);
    for (const [, sel, body] of rules) {
      expect(body, sel).not.toContain('text-overflow');
      expect(body, sel).not.toContain('nowrap');
    }
  });
});

const diff = (p: string, oldPath?: string): FileDiff => ({ path: p, ...(oldPath ? { oldPath } : {}), additions: 1, deletions: 0, hunks: [] }) as unknown as FileDiff;

describe('#4 one changed file: its own path, and the request\'s path apart when it is another file', () => {
  const root = 'D:\\work\\relay-api';
  it('the same string (Claude Code, Codex): said once, on the change', () => {
    expect(changeLabels({ detail: { path: 'D:\\work\\relay-api\\src\\a.ts' }, diff: [diff('D:\\work\\relay-api\\src\\a.ts')] }, root)).toEqual({ label: 'D:\\work\\relay-api\\src\\a.ts' });
  });
  it('the same file absolute and from the chat folder (the Demo): said once, the fuller path on the change', () => {
    expect(changeLabels({ detail: { path: 'D:\\work\\relay-api\\src\\server\\session.ts' }, diff: [diff('src/server/session.ts')] }, root)).toEqual({ label: 'D:\\work\\relay-api\\src\\server\\session.ts' });
    expect(changeLabels({ detail: { path: 'src/server/session.ts' }, diff: [diff('D:\\work\\relay-api\\src\\server\\session.ts')] }, root)).toEqual({ label: 'D:\\work\\relay-api\\src\\server\\session.ts' });
  });
  it('two different files: both stand, the change by its own path', () => {
    expect(changeLabels({ detail: { path: 'D:\\work\\relay-api\\.env' }, diff: [diff('src/server/session.ts')] }, root)).toEqual({ path: 'D:\\work\\relay-api\\.env', label: 'src/server/session.ts' });
    // a same-looking path that goes out of the folder is another file
    expect(changeLabels({ detail: { path: 'D:\\work\\relay-api\\src\\..\\..\\other\\session.ts' }, diff: [diff('src/server/session.ts')] }, root)).toEqual({ path: 'D:\\work\\relay-api\\src\\..\\..\\other\\session.ts', label: 'src/server/session.ts' });
    // two relative paths with no folder to read them from are not taken for one
    expect(changeLabels({ detail: { path: 'a.ts' }, diff: [diff('./a.ts')] }, '')).toEqual({ path: 'a.ts', label: './a.ts' });
  });
  it('a rename keeps its own path on the change; several files have no one label', () => {
    expect(changeLabels({ detail: { path: 'D:\\work\\relay-api\\lib\\new.ts' }, diff: [diff('lib/new.ts', 'lib/old.ts')] }, root)).toEqual({ path: 'D:\\work\\relay-api\\lib\\new.ts', label: 'lib/new.ts' });
    expect(changeLabels({ detail: {}, diff: [diff('a.ts'), diff('b.ts')] }, root)).toEqual({});
    expect(changeLabels({ detail: { path: 'C:\\x.ts' } }, root)).toEqual({ path: 'C:\\x.ts' });
  });
  it('the same file, POSIX case counts', () => {
    expect(sameFile('/home/me/repo/A.ts', 'a.ts', '/home/me/repo')).toBe(false);
    expect(sameFile('/home/me/repo/a.ts', 'a.ts', '/home/me/repo')).toBe(true);
    expect(sameFile('C:\\Repo\\A.ts', 'a.ts', 'c:\\repo')).toBe(true);
  });
});

describe('#2 following the newest line: only the person\'s own scroll lets go', () => {
  /** A stream at the end, the travel writing the scroll once a frame; `tapAt` frames get a recent touch. */
  function stream(opts: { tapAt?: number[]; upAt?: number } = {}) {
    let top = 0;
    let height = 1000;
    const client = 600;
    let keep = true;
    let lastTop = 0;
    let touchedAt = -Infinity;
    for (let f = 0; f < 120; f++) {
      if (f % 10 === 0) height += 120; // a few lines land
      if (opts.tapAt?.includes(f)) touchedAt = f;
      const byHand = f - touchedAt < 72; // 1200 ms at 60 fps
      if (opts.upAt === f) top -= 200;
      else if (keep) {
        const left = height - client - top;
        top += Math.min(left, followStep(left, 16.7));
      }
      keep = keepsEnd(keep, { gap: height - client - top, newest: true, byHand, top, lastTop });
      lastTop = top;
    }
    return { keep, gap: height - client - top };
  }
  it('a tap while the view travels leaves it following to the end', () => {
    const r = stream({ tapAt: [12, 13, 47] });
    expect(r.keep).toBe(true);
    expect(r.gap).toBeLessThan(END_NEAR);
  });
  it('a scroll upward by hand lets go', () => {
    const r = stream({ tapAt: [30], upAt: 31 });
    expect(r.keep).toBe(false);
  });
  it('near the end it keeps the end whatever the hand did; far back and by hand it lets go', () => {
    expect(keepsEnd(false, { gap: 10, newest: true, byHand: true, top: 0, lastTop: 50 })).toBe(true);
    expect(keepsEnd(true, { gap: 300, newest: false, byHand: true, top: 500, lastTop: 400 })).toBe(false);
    // not by hand: nothing lets go
    expect(keepsEnd(true, { gap: 300, newest: true, byHand: false, top: 100, lastTop: 400 })).toBe(true);
  });
  it('a finger that held the travel lets it go on once it lifts', () => {
    const chat = src('screens/Chat.tsx');
    // (cook r12: through one listener, also put on the touch's own target, so a lift on replaced words is heard)
    expect(chat).toContain('onTouchEnd={(e) => onLift(e.nativeEvent)}');
    expect(chat).toContain('travel.current.cut = gestureHolds(touch.current);');
  });
});

const text = (over: Partial<PhoneItem> = {}) => ({ id: 'a', type: 'text', text: 'The first part', ts: 1, ...over }) as unknown as PhoneItem;

describe('#3 Copy and Share take the whole answer', () => {
  it('an answer the phone holds whole is used as it is, nothing is asked', async () => {
    const fetch = vi.fn();
    expect(await wholeText(text(), fetch)).toEqual({ text: 'The first part', whole: true });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('a cut answer is asked for whole first', async () => {
    const fetch = vi.fn(async () => ({ item: text({ text: 'The first part and all the rest' }) }));
    expect(await wholeText(text({ cut: true } as Partial<PhoneItem>), fetch)).toEqual({ text: 'The first part and all the rest', whole: true });
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('still cut from the desktop: said as a part; a failed ask copies nothing', async () => {
    expect(await wholeText(text({ cut: true } as Partial<PhoneItem>), async () => ({ item: text({ text: 'Longer', cut: true } as Partial<PhoneItem>) }))).toEqual({ text: 'Longer', whole: false });
    await expect(wholeText(text({ cut: true } as Partial<PhoneItem>), async () => Promise.reject(new Error('offline')))).rejects.toThrow('offline');
    expect(await wholeText(undefined, vi.fn())).toBeUndefined();
  });
});

describe('#5 a pick\'s step is its own', () => {
  afterEach(() => vi.useRealTimers());
  const sheet = () => {
    let at = 0;
    const go = vi.fn((i: number) => (at = i));
    const hop = questionHop(() => at, go);
    return { hop, go, move: (i: number) => (hop.cancel(), (at = i)), get at() { return at; } };
  };
  it('a single pick goes on after a beat', () => {
    vi.useFakeTimers();
    const s = sheet();
    s.hop.pick(0, true);
    vi.advanceTimersByTime(HOP_MS);
    expect(s.go).toHaveBeenCalledWith(1);
  });
  it('the pick taken back within the beat: the sheet stays', () => {
    vi.useFakeTimers();
    const s = sheet();
    s.hop.pick(0, true);
    vi.advanceTimersByTime(100);
    s.hop.pick(0, false);
    vi.advanceTimersByTime(HOP_MS * 2);
    expect(s.go).not.toHaveBeenCalled();
  });
  it('another step tapped within the beat: it stays there, never sent on to the question after the first', () => {
    vi.useFakeTimers();
    const s = sheet();
    s.hop.pick(0, true);
    vi.advanceTimersByTime(100);
    s.move(2);
    vi.advanceTimersByTime(HOP_MS * 2);
    expect(s.go).not.toHaveBeenCalled();
    expect(s.at).toBe(2);
  });
  it('a step that fires after the sheet moved by other means goes nowhere', () => {
    vi.useFakeTimers();
    let at = 0;
    const go = vi.fn();
    const hop = questionHop(() => at, go);
    hop.pick(0, true);
    at = 1; // moved without taking the step back
    vi.advanceTimersByTime(HOP_MS);
    expect(go).not.toHaveBeenCalled();
  });
  it('Enter during an IME composition is the IME\'s', () => {
    expect(src('screens/Prompts.tsx')).toContain("if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;");
  });
});

describe('#8 the send key from the press', () => {
  const t0 = 10_000;
  it('held from the press: the words are still in the field, nothing may press again', () => {
    const h: Hold = { phase: 'pressing', at: t0 };
    expect(keyHeld(h, false, false)).toBe(true);
    expect(holdLeft(h, false, t0 + 60_000)).toBeNull();
  });
  it('words typed after the commit make it the send key again; a running turn makes it the real stop key', () => {
    const h: Hold = { phase: 'sent', at: t0 };
    expect(keyHeld(h, false, false)).toBe(false);
    expect(keyHeld(h, false, true)).toBe(true);
    expect(keyHeld(h, true, true)).toBe(false);
    expect(holdLeft(h, true, t0)).toBe(0);
  });
  it('accepted with no turn seen (it ran and ended between two looks): let go within a moment, not 4 s', () => {
    const h = holdAnswered({ phase: 'sent', at: t0 }, true, t0 + 300);
    expect(h).toEqual({ phase: 'accepted', at: t0 + 300 });
    expect(holdLeft(h, false, t0 + 300)).toBe(HOLD_ACCEPTED_MS);
    expect(HOLD_ACCEPTED_MS).toBeLessThan(1000);
  });
  it('queued or refused: let go at once; no answer: let go after a while', () => {
    expect(holdAnswered({ phase: 'sent', at: t0 }, false, t0)).toBeNull();
    expect(holdLeft({ phase: 'sent', at: t0 }, false, t0 + 1000)).toBe(HOLD_SENT_MS - 1000);
    expect(holdLeft(null, false, t0)).toBeNull();
  });
});
