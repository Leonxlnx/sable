/**
 * Phone 2.34, the light every screen stands in (mobile/src/ui/ScreenLight.tsx) and the craft round with it:
 * source rules, since the look itself is judged on stills (cook/stills).
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.join(__dirname, '..', 'mobile', 'src');
const src = (rel: string) => readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

describe('the head of every screen has the light', () => {
  it('every sub-head draws it first', () => {
    let heads = 0;
    for (const f of readdirSync(path.join(root, 'screens')).filter((n) => n.endsWith('.tsx'))) {
      const text = src(`screens/${f}`);
      for (const m of text.matchAll(/<header className="sub-head[^"]*">\n\s*(\S[^\n]*)/g)) {
        heads++;
        expect(m[1], f).toBe('<ScreenHeadLight />');
      }
    }
    expect(heads).toBeGreaterThanOrEqual(6);
  });

  it('a chat draws it in its agent\'s colour, amber while it waits, drifting while it works', () => {
    expect(src('screens/Chat.tsx')).toContain('field={<HeadLight provider={s.provider} active={live} waiting={waiting} />}');
  });

  it('it is one band along the whole top edge (2.35), fullest at the edge, and ends inside the head', () => {
    const m = /HEAD_LIGHT: Horizon = \{ x: ([\d.]+), y: (-?[\d.]+), up: ([\d.]+), down: ([\d.]+), spread: ([\d.]+), amount: [\d.]+ \}/.exec(src('ui/ScreenLight.tsx'));
    expect(m).not.toBeNull();
    const [x, y, , down, spread] = m!.slice(1).map(Number);
    // Never a patch behind one key: centred, and wider than the screen.
    expect(x).toBe(0.5);
    expect(spread).toBeGreaterThanOrEqual(2);
    expect(y).toBeLessThanOrEqual(0);
    // Below its line the band is a bell; past 1.9 widths the field draws nothing. Inside the canvas.
    expect(y + down * 1.9).toBeLessThan(0.8);
    // Its far tail is a tint alone: no lonely cells round the title.
    expect(src('ui/Field.tsx')).toContain('(glow ? Math.max(0, b - 0.045) : b) * 3');
  });

  it('the head\'s canvas lies over the head\'s ink and behind its keys; the tablet\'s stage has none', () => {
    expect(src('styles/base.css')).toMatch(/\.head-field \{\n  inset: 0 0 auto;\n  height: calc\(100% \+ 28px\);\n  z-index: -1;\n\}/);
    expect(src('web/split.css')).toMatch(/\.wstage \.head-field \{\n  display: none;\n\}/);
  });
});

describe('the chat', () => {
  const css = src('styles/chat.css');
  it('the foot\'s light rides with the prompt bar when the keyboard lifts it', () => {
    const rule = /\.chat > \.field \{[^}]*\}/.exec(css)![0];
    expect(rule).toContain('translate: 0 calc(-1 * var(--pane-lift));');
    expect(rule).toContain('transition: translate var(--kb-ms) var(--ease-ime);');
    // 2.35: one band over the conversation (it brings the page's ink), under the foot.
    expect(rule).toContain('z-index: 2;');
    expect(src('screens/Chat.tsx')).toContain('under=".composer, .ro-foot" band={FOOT_BAND}');
    expect(src('ui/Field.tsx')).toContain('const ink = inkRise ? Math.min(1, (y - cutRow + 1) / inkRise) : 0;');
  });
  it('the jump key has its own lane over the foot, above the prompt bar\'s right end', () => {
    const rule = /\.jump \{[^}]*\}/.exec(css)![0];
    expect(rule).toContain('position: absolute;');
    expect(rule).toContain('bottom: calc(var(--foot-h, 0px) + 10px);');
    // Outside the scroller: the conversation's ink at the foot does not cover it.
    expect(src('screens/Chat.tsx')).toMatch(/<div className="thread-foot" aria-hidden \/>\s*<\/div>\s*<\/div>\s*\{\/\* The jump key has its own lane/);
  });
  it('a file chip is as tall as a code chip and stands on its line', () => {
    const rule = /\.md-file \{[^}]*\}/.exec(css)![0];
    expect(rule).toContain('height: 1.5em;');
    expect(rule).toContain('vertical-align: -0.4em;');
  });
  it('the person\'s message is a well with one even radius, no tail', () => {
    const rule = /\.user-bubble \{[^}]*\}/.exec(css)![0];
    expect(rule).toContain('border-radius: var(--r-lg);');
    expect(/\.user-row\[data-steered\] \.user-bubble \{[^}]*\}/.exec(css)![0]).not.toContain('border-radius');
  });
  it('the heading being written is not balanced', () => {
    expect(css).toMatch(/\.md\[data-streaming\] > :is\(h1, h2, h3, h4\):last-child \{\n  text-wrap: wrap;/);
  });
  it('code runs out under a fade in the block\'s ink, never under a mask', () => {
    expect(css).toMatch(/\.md-code::after \{[^}]*linear-gradient\(to right, rgb\(4 4 5 \/ 0\)/);
    expect(css).not.toMatch(/\.md-pre \{[^}]*mask/);
  });
});

describe('a permission for one changed file', () => {
  const tsx = src('screens/Prompts.tsx');
  it('shows the whole path once, as the change\'s own label', () => {
    expect(tsx).toContain('{path && !content && !oneFile && (');
    expect(tsx).toContain('{oneFile ? <PathLabel path={path!} />');
  });
  it('a path breaks after a folder', () => {
    expect(tsx).toContain('.split(/(?<=[\\/])/)');
    expect(tsx).toContain('<wbr />');
    expect(src('styles/sheets.css')).toMatch(/\.ask-path \{[^}]*overflow-wrap: anywhere;/);
  });
});

describe('home', () => {
  it('the waiting card\'s words stand on the list\'s title column', () => {
    const css = src('styles/home.css');
    // 2.35: a card of Now. Its mark's column is 15 and the gap 10, so the line under it starts 25 in.
    expect(/\.hn-top \{[^}]*\}/.exec(css)![0]).toContain('gap: 10px;');
    expect(css).toMatch(/\.hn-top > \.pmark,\n\.hn-top > \.smark \{\n  flex-shrink: 0;\n  width: 15px;/);
    expect(/\.wait-chat \{[^}]*\}/.exec(css)![0]).toContain('padding-left: 25px;');
  });
  it('every prompt that waits is a card of Now, and its chat is not a row too', () => {
    const home = src('screens/Home.tsx');
    expect(home).toContain('pending.slice(0, NOW_WAITS).map((c) => (');
    expect(home).toContain('if (m.archived || isWorking(m) || out?.has(m.id) || asked.has(m.id)) continue;');
  });
});

describe('the field', () => {
  it('a steady share of the light keeps out of the currents (a small light is the same at rest and at work)', () => {
    const field = src('ui/Field.tsx');
    expect(field).toContain('const streak = even + (1 - even) * (0.1 + 0.9 * band * band * Math.sqrt(band)) * (0.4 + 1.15 * g);');
    expect(src('ui/ScreenLight.tsx')).toContain('stage={HEAD_LIGHT} steady={0.5}');
  });
  it('the steps of a question start on its text edge', () => {
    expect(/\.q-steps \{[^}]*\}/.exec(src('styles/sheets.css'))![0]).toContain('padding: 0 20px 2px 36px;');
  });
});

describe('a send', () => {
  const flight = src('lib/flight.ts');
  it('the agent\'s line waits unseen for the message to land, only in the turn the message opens', () => {
    expect(flight).toContain("if (!lead || lead !== turn.querySelector('.tp') || turn.querySelectorAll('.tp').length > 2) return;");
    expect(flight).toContain("turn.setAttribute('data-landing', '');");
    // Both landings hold it (the stand-in from the press, the real row that takes its place); the hand and every end let go.
    expect(flight.match(/holdLine\(f, el\);/g)?.length).toBe(2);
    expect(flight.match(/releaseLine\(f\);/g)?.length).toBe(2);
  });
  it('it is hidden by visibility: the line\'s own entrance animates opacity', () => {
    expect(src('styles/chat.css')).toMatch(/\.turn\[data-landing\] \.work\[data-live\] \{[^}]*visibility: hidden;\n\}/);
  });
});

describe('2.35: small pure pieces', () => {
  it('a path inside the chat\'s folder is said from there; anywhere else whole', async () => {
    const { fromRoot } = await import('../mobile/src/lib/from-root');
    expect(fromRoot('D:\\work\\relay-api\\src\\server\\session.ts', 'D:\\work\\relay-api')).toBe('src\\server\\session.ts');
    expect(fromRoot('d:/work/relay-api/src/a.ts', 'D:\\Work\\relay-api\\')).toBe('src/a.ts');
    expect(fromRoot('/home/me/relay-api-old/a.ts', '/home/me/relay-api')).toBe('/home/me/relay-api-old/a.ts');
    expect(fromRoot('/etc/hosts', '/home/me/relay-api')).toBe('/etc/hosts');
    expect(fromRoot('/etc/hosts', '')).toBe('/etc/hosts');
  });
  it('a phone is named as a person says it', async () => {
    const { phoneName } = await import('../mobile/src/lib/phone-name');
    expect(phoneName('Google Inc.', 'Pixel 9')).toBe('Pixel 9');
    expect(phoneName('google', 'Pixel 8a')).toBe('Pixel 8a');
    expect(phoneName('samsung', 'SM-S921B')).toBe('Samsung SM-S921B');
    expect(phoneName('OnePlus', 'OnePlus 12')).toBe('OnePlus 12');
    expect(phoneName('', 'Fairphone 5')).toBe('Fairphone 5');
  });
  it('a send carries its words: they go where they stand and the message comes up with them', () => {
    const flight = src('lib/flight.ts');
    expect(flight).toContain('f.pour = dissolveWords(field, text);');
    expect(flight).toContain("el.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: CARRY_MS / rate");
    expect(flight).toMatch(/export const CARRY_MS = (\d+);/);
    expect(Number(/export const CARRY_MS = (\d+);/.exec(flight)![1])).toBeLessThanOrEqual(300);
  });
  it('a turn that offered Share keeps it when the next message is sent', () => {
    expect(src('screens/Timeline.tsx')).toContain("{(newest || acted.current) && turn.state === 'done' && (");
  });
  it('a sheet\'s rim lies over what it holds, and the screen behind steps far back', () => {
    const css = src('styles/sheets.css');
    expect(/\.sheet::before \{[^}]*\}/.exec(css)![0]).toContain('box-shadow: var(--rim-ring);');
    expect(/\.sheet-scrim \{[^}]*\}/.exec(css)![0]).toContain('background: rgb(0 0 0 / 0.74);');
    expect(/\.slider-fill \{[^}]*\}/.exec(css)![0]).toContain('width: calc(var(--u) * 100%);');
    expect(css).not.toMatch(/\.slider-fill::after/);
  });
});
