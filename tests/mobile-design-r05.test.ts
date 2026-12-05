/**
 * The phone's design run, round 5: the light at the foot (lib/haze.ts), the code chip that never splits,
 * the parenthesis of a chip still being written, the pairing wait's clock and the deck's count. Behaviour,
 * not source text.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@m/ui/icon-data', async () => await import('../mobile/src/ui/icon-data'));

// By paths the root type check does not follow (the phone's modules resolve `@m` through their own config).
const HAZE = '../mobile/src/lib/haze';
const MD = '../mobile/src/lib/md';
const WORDS = '../mobile/src/lib/live-words';
const DECK = '../mobile/src/lib/deck-words';
type Span = { left: number; right: number };
const haze = (await import(/* @vite-ignore */ HAZE)) as {
  reach: (w: number, bar?: Span | null) => [number, number];
  side: (x: number, r: [number, number]) => number;
  hazeAt: (up: number, h: number, s: number) => number;
  hazeRise: (h: number) => number;
  SIDE_CLEAR: number;
  HAZE_FULL: number;
  BAND_FULL: number;
};
const { renderMarkdown, closesNext } = (await import(/* @vite-ignore */ MD)) as {
  renderMarkdown: (t: string, streaming?: boolean, closing?: boolean) => string;
  closesNext: (text: string, at: number) => boolean;
};
const { waitClock } = (await import(/* @vite-ignore */ WORDS)) as { waitClock: (ms: number) => string };
const { deckCount } = (await import(/* @vite-ignore */ DECK)) as { deckCount: (n: number) => string };

describe('the light at the foot', () => {
  it('ends well inside the sides of a phone: nothing within 40 px of an edge, nothing beside the bar', () => {
    // A 412 px phone, its prompt bar from 10 to 402.
    const r = haze.reach(412, { left: 10, right: 402 });
    expect(r[0]).toBeGreaterThanOrEqual(haze.SIDE_CLEAR);
    expect(r[1]).toBeLessThanOrEqual(412 - haze.SIDE_CLEAR);
    for (let x = 0; x <= 40; x++) {
      expect(haze.side(x, r)).toBe(0);
      expect(haze.side(412 - x, r)).toBe(0);
    }
  });

  it('is level across its middle (no hot core)', () => {
    const r = haze.reach(412, { left: 10, right: 402 });
    const mid = [155, 180, 206, 230, 255].map((x) => haze.side(x, r));
    for (const v of mid) expect(v).toBe(1);
  });

  it('is a centred column under the bar on a tablet, never a floor from edge to edge', () => {
    // 820 px wide, the bar a 620 px column in the middle.
    const r = haze.reach(820, { left: 100, right: 720 });
    expect(haze.side(60, r)).toBe(0);
    expect(haze.side(110, r)).toBe(0);
    expect(haze.side(760, r)).toBe(0);
    expect(haze.side(410, r)).toBe(1);
  });

  it('with no bar (a screen of cards) it still stays 40 px off each side', () => {
    const r = haze.reach(412, null);
    expect(r).toEqual([40, 372]);
  });

  it('the band is 40% under 2.37 at its fullest', () => {
    expect(haze.BAND_FULL).toBeCloseTo(0.72 * 0.6, 1);
  });

  it('the haze rises from the foot and thins to nothing with no edge where it ends', () => {
    const h = 915;
    const rise = haze.hazeRise(h);
    expect(rise).toBeGreaterThan(200);
    expect(rise).toBeLessThanOrEqual(380);
    expect(haze.hazeAt(0, h, 1)).toBeCloseTo(haze.HAZE_FULL, 5);
    // falls the whole way, never rises again
    let last = Infinity;
    for (let up = 0; up <= rise + 20; up += 5) {
      const v = haze.hazeAt(up, h, 1);
      expect(v).toBeLessThanOrEqual(last + 1e-9);
      last = v;
    }
    expect(haze.hazeAt(rise, h, 1)).toBe(0);
    // the last stretch before its end is all but nothing (no visible top edge)
    expect(haze.hazeAt(rise - 10, h, 1)).toBeLessThan(0.002);
    // and it is only as strong as the side lets it be
    expect(haze.hazeAt(0, h, 0)).toBe(0);
    expect(haze.hazeAt(0, h, 0.5)).toBeCloseTo(haze.HAZE_FULL / 2, 5);
  });
});

describe('code chips in an answer', () => {
  it('a short chip is one unbreakable chip; a long one may break inside', () => {
    expect(renderMarkdown("It answers `{ message: 'Forbidden' }` here.")).toContain("<code>{ message: 'Forbidden' }</code>");
    const long = renderMarkdown('Set `Authorization: Bearer abcdefghijklmnop` first.');
    expect(long).toContain('<code class="md-long">Authorization: Bearer abcdefghijklmnop</code>');
  });

  it("a file chip's opening parenthesis waits unseen while its closer has not come, and both go once it has", () => {
    const whole = 'Kept in (`src/server/session.ts`) for now.';
    const at = whole.indexOf(')');
    expect(closesNext(whole, at)).toBe(true);
    // in the middle of the chip's name too: what is still to come closes the chip and then the parenthesis
    expect(closesNext(whole, whole.indexOf('session'))).toBe(true);
    const writing = renderMarkdown(whole.slice(0, at), true, closesNext(whole, at));
    expect(writing).toContain('class="md-file"');
    expect(writing).not.toMatch(/\(<span class="md-file"/);
    const written = renderMarkdown('Kept in (`src/server/session.ts`) for now.', true);
    expect(written).not.toMatch(/\(<span class="md-file"|<\/span>\)/);
    // The words before the chip are where they were in both: no character moves when the closer comes.
    const before = (html: string) => html.slice(0, html.indexOf('<span class="md-file"'));
    expect(before(writing)).toBe(before(written));
  });

  it("a chip that is not alone in its parentheses keeps the \"(\" from the first frame: nothing steps when more comes", () => {
    for (const whole of ['Both (`src/a.ts`, `src/b.ts`) changed.', 'See (`src/a.ts` and more) here.', 'At (`src/session.ts` line 40) it fails.']) {
      const at = whole.indexOf('`', whole.indexOf('(') + 2) + 1;
      expect(closesNext(whole, at), whole).toBe(false);
      const frames = [renderMarkdown(whole.slice(0, at), true, closesNext(whole, at)), renderMarkdown(whole.slice(0, at + 2), true, closesNext(whole, at + 2))];
      for (const html of frames) expect(html, whole).toMatch(/\(<span class="md-file"/);
    }
    // a settled block (no closer known) never hides it, even when it ends on the chip
    expect(renderMarkdown('Kept in (`src/server/session.ts`', true)).toMatch(/\(<span class="md-file"/);
  });

  it('a parenthesis before a chip in the middle of a settled text is left alone', () => {
    const html = renderMarkdown('See (`src/a.ts` and more) here.');
    expect(html).toMatch(/\(<span class="md-file"/);
  });
});

describe('the pairing wait', () => {
  it('shows no clock for its first seconds, then counts', () => {
    expect(waitClock(0)).toBe('');
    expect(waitClock(2999)).toBe('');
    expect(waitClock(3000)).toBe('0:03');
    expect(waitClock(65_000)).toBe('1:05');
  });
});

describe("the deck's count", () => {
  it('says how many wait, never a second "1 of 2" beside a question\'s own', () => {
    expect(deckCount(1)).toBe('');
    expect(deckCount(2)).toBe('2 waiting');
    expect(deckCount(5)).not.toMatch(/ of /);
  });
});
