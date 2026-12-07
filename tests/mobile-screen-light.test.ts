/**
 * Phone 2.34, the light every screen stands in (mobile/src/ui/ScreenLight.tsx) and the craft round with it:
 * source rules, since the look itself is judged on stills (cook/stills).
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bandInk, inkRows } from '../mobile/src/lib/band';

const root = path.join(__dirname, '..', 'mobile', 'src');
const src = (rel: string) => readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

describe('the light of every screen lives at its foot (2.36)', () => {
  it('a screen without a prompt bar draws the foot band first, never in its head', () => {
    let screens = 0;
    for (const f of readdirSync(path.join(root, 'screens')).filter((n) => n.endsWith('.tsx'))) {
      const text = src(`screens/${f}`);
      for (const m of text.matchAll(/\n([^\n]*)\n\s*<header className="sub-head[^"]*">\n\s*(\S[^\n]*)/g)) {
        screens++;
        // (a list on the ink names itself, so no cell of the foot stands under its rows: review r06 #3)
        expect(m[1].trim(), f).toMatch(/^<ScreenFootLight( clear="[.\w-]+")? seed="\w+"( room="[.\w-]+")? \/>$/);
        expect(m[2], f).not.toContain('Light');
      }
    }
    expect(screens).toBeGreaterThanOrEqual(6);
  });

  it('a chat has no light in its head: the band behind and under its prompt bar is its light', () => {
    const chat = src('screens/Chat.tsx');
    expect(chat).not.toContain('HeadLight');
    expect(chat).toContain('under=".composer, .ro-foot" band={FOOT_BAND}');
  });

  it('the foot rises from the bottom edge, behind the cards, and brings no ink of its own (r07: a ridge seeded per screen)', () => {
    expect(src('ui/ScreenLight.tsx')).toContain('ridge={seed}');
    // (r08: tall enough for a ridge raised into a third of the screen, lib/ridge.ts `ridgeCanvas`)
    expect(src('styles/base.css')).toMatch(/\.foot-light \{\n  inset: auto 0 0;\n  height: max\(296px, calc\(53\.4vh \+ 14px\)\);\n  z-index: 0;\n\}/);
    expect(src('web/split.css')).toMatch(/\.wstage \.foot-light \{\n  display: none;\n\}/);
    expect(inkRows({ rise: 0, ink: false }, 2)).toBe(0);
  });

  it('home: a glow behind the title that is gone before the tools and the status bar', () => {
    const m = /\(\{ x: ([\d.]+), y: at \/ h, up: (\d+) \/ h, down:/.exec(src('screens/Home.tsx'));
    expect(m).not.toBeNull();
    // Above its line the field draws nothing past 1.9 widths: within 32 px of the title's centre.
    expect(Number(m![2]) * 1.9).toBeLessThanOrEqual(32);
    expect(Number(m![1])).toBeLessThan(0.5);
  });

  it('the welcome is all field: the full light in the palette, fine cells, under the keys', () => {
    expect(src('screens/Pair.tsx')).toMatch(/<Field key="up" palette="ember" amount=\{[\d.]+\} focusX=\{[\d.]+\} focusY=\{1\.\d+\} spread=\{(?:[\d.]+|shape === 'wide' \? [\d.]+ : [\d.]+)\} steady=\{[\d.]+\} glow=\{[\d.]+\} fine indicator axis="\.pair-actions" active=\{busy\} \/>/);
  });

  it('the field works a cell out with no closure of its own', () => {
    const field = src('ui/Field.tsx');
    expect(field).not.toMatch(/const dim = \(\) =>/);
    // the band's rule per cell is plain functions of numbers (lib/band.ts, tests/mobile-band-rule.test.ts)
    expect(field).toMatch(/import \{[^}]*bandCell[^}]*\} from '@m\/lib\/band';/);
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
    // its ink comes in from the band's first row, a tenth at a time or less (review r05: it began a third in; r07 an ease-out)
    expect(bandInk(10, 10, 24)).toBeLessThanOrEqual(0.1);
    expect(bandInk(33, 10, 24)).toBe(1);
  });
  it('the jump key has its own lane over the foot, above the prompt bar\'s right end', () => {
    const rule = /\.jump \{[^}]*\}/.exec(css)![0];
    expect(rule).toContain('position: absolute;');
    // cook r10: on the right text edge, in the ink over the bar (lib/whole-lines.ts lays 56 px of it while the key
    // shows): never on a line being read
    expect(rule).toContain('bottom: calc(var(--foot-h, 0px) + 18px);');
    expect(rule).toContain('right: var(--gutter);');
    expect(rule).not.toContain('left:');
    // Outside the scroller: the conversation's ink at the foot does not cover it.
    expect(src('screens/Chat.tsx')).toMatch(/<div className="thread-foot" aria-hidden \/>\s*<\/div>\s*<\/div>[\s\S]{0,260}\{\/\* The jump key has its own lane/);
  });
  it('a file chip is an inline box: its words stand on the line\'s own baseline', () => {
    const rule = /\.md-file \{[^}]*\}/.exec(css)![0];
    expect(rule).toContain('display: inline;');
    expect(rule).not.toContain('vertical-align');
    expect(rule).not.toContain('display: inline-flex');
  });
  it('the person\'s message is a well with one even radius, no tail', () => {
    const rule = /\.user-bubble \{[^}]*\}/.exec(css)![0];
    expect(rule).toContain('border-radius: var(--r-lg);');
    expect(/\.user-row\[data-steered\] \.user-bubble \{[^}]*\}/.exec(css)![0]).not.toContain('border-radius');
  });
  it('a text written in view keeps plain wrapping from its first word on (2.37: no balance, no re-wrap)', () => {
    expect(css).toMatch(/\.md\[data-written\] :is\(h1, h2, h3, h4\) \{\n  text-wrap: wrap;/);
    expect(css).not.toContain('.md[data-streaming] > :is(h1, h2, h3, h4):last-child');
    expect(src('screens/Timeline.tsx')).toContain('data-written={paced.current || undefined}');
  });
  it('code runs out under a fade in the block\'s ink, never under a mask', () => {
    expect(css).toMatch(/\.md-code::after \{[^}]*linear-gradient\(to right, rgb\(4 4 5 \/ 0\)/);
    expect(css).not.toMatch(/\.md-pre \{[^}]*mask/);
  });
});

describe('a permission for one changed file', () => {
  const tsx = src('screens/Prompts.tsx');
  // (which path it shows, and that it is never cut: tests/mobile-review-r04.test.ts)
  it('a path breaks after a folder (either slash)', () => {
    expect(tsx).toContain('.split(/(?<=[\\\\/])/)');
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
  });
  it('a question stands on the sheet\'s gutter, as a permission and the model sheet do (2.37)', () => {
    const css = src('styles/sheets.css');
    expect(/\.q-steps \{[^}]*\}/.exec(css)![0]).not.toContain('padding');
    expect(/\.q-title \{[^}]*\}/.exec(css)![0]).toContain('padding: 0;');
    expect(/\.q-choices \{\n  margin-inline: -8px;/.test(css)).toBe(true);
    expect(/\.q-choices \.choice \{[^}]*\}/.exec(css)![0]).toContain('padding-inline: 8px;');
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
    expect(flight).toContain("const CARRY_KEYS: Keyframe[] = [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 0, transform: 'translateY(12px)', offset: 0.12 }, { opacity: 1, transform: 'none' }];");
    expect(flight).toContain('if (carried) el.animate(CARRY_KEYS, { duration: CARRY_MS / rate, easing: CARRY_EASE });');
    // cook r11, part two: the real row goes on with the stand-in's rise on its clock (no step at the hand-off)
    expect(flight).toContain('if (t < c.carry) el.animate(CARRY_KEYS, { duration: c.carry, delay: -t, easing: CARRY_EASE });');
    // 2.36: the field's words are gone within 90 ms, one half of them with the press.
    expect(Number(/export const DISSOLVE_MS = (\d+);/.exec(flight)![1])).toBeLessThanOrEqual(90);
    expect(flight).toMatch(/export const CARRY_MS = (\d+);/);
    expect(Number(/export const CARRY_MS = (\d+);/.exec(flight)![1])).toBeLessThanOrEqual(300);
  });
  it('a turn that offered Share keeps it when the next message is sent', () => {
    expect(src('screens/Timeline.tsx')).toContain("{(newest || acted.current) && turn.state === 'done' && (");
  });
  it('a sheet\'s rim lies over what it holds, and the screen behind steps far back', () => {
    const css = src('styles/sheets.css');
    expect(/\.sheet::before \{[^}]*\}/.exec(css)![0]).toContain('box-shadow: var(--rim-ring);'); // cook r16: the glass's one even rim (r05 had none)
    expect(/\.sheet-scrim \{[^}]*\}/.exec(css)![0]).toContain('background: linear-gradient(var(--scrim), var(--scrim) calc(100% - 220px), var(--scrim-foot));');
    expect(/\.slider-fill \{[^}]*\}/.exec(css)![0]).toContain('width: calc(var(--u) * 100%);');
    expect(css).not.toMatch(/\.slider-fill::after/);
  });
});

describe('2.36: one system', () => {
  const base = src('styles/base.css');
  const sheets = src('styles/sheets.css');
  it('every key is 48 px and fully round, in a sheet too', () => {
    const btn = /\.btn \{[^}]*\}/.exec(base)![0];
    expect(btn).toContain('height: 48px;');
    expect(btn).toContain('border-radius: var(--r-pill);');
    expect(/\.btn-lg \{[^}]*\}/.exec(base)![0]).not.toMatch(/height|border-radius/);
    const ask = /\.ask-btn \{[^}]*\}/.exec(sheets)![0];
    expect(ask).toContain('height: 48px;');
    expect(ask).toContain('border-radius: var(--r-pill);');
    expect(/\.ask-more \{[^}]*\}/.exec(sheets)![0]).not.toMatch(/height|border-radius/);
  });
  it('a sheet is as tall as what it holds, and what stands above its edge goes into shade', () => {
    expect(sheets).not.toMatch(/\.sheet\[data-tall\] \{[^}]*min-height/);
    expect(src('ui/Sheet.tsx')).toContain('<i className="sheet-shade" aria-hidden />');
  });
  it('a permission shows the first lines of its change, in the diff\'s own language', async () => {
    const { peekLines } = await import('../mobile/src/lib/asks');
    const lines = ['@@ -1,9 +1,10', ' a', ' b', ' c', '-old', '+new', '+more', ' d', ' e', ' f', ' g'];
    const peek = peekLines(lines, 6);
    // From one line of context before the first change; never the hunk's header.
    expect(peek.lines).toEqual([' c', '-old', '+new', '+more', ' d', ' e']);
    expect(peek.more).toBe(4);
    expect(peekLines(['@@ -1 +1', '-a', '+b']).more).toBe(0);
    const tsx = src('screens/Prompts.tsx');
    expect(tsx).toContain('diffRows(showDiff ? patch : peek.lines)');
    expect(/\.pl\[data-t='\+'\] \{[^}]*\}/.exec(sheets)![0]).toContain('box-shadow: inset 1px 0 0 var(--green);');
  });
  it('a question: hairline steps and "1 of 2", the key only once there is something to send, one quiet action', () => {
    const tsx = src('screens/Prompts.tsx');
    // cook r09: the bars say where it stands; the count beside them said it twice
    expect(tsx).not.toContain('{at + 1} of {n}');
    expect(tsx).not.toContain('q-step-n');
    expect(tsx).toContain('{keyShown && (');
    expect(tsx).not.toContain('q-links');
  });
  it('the send key is the stop key from the press on', () => {
    const tsx = src('screens/Composer.tsx');
    // (held until the turn shows, and says so: lib/send-key.ts, tests/mobile-review-r04.test.ts)
    expect(tsx).toContain('const held = keyHeld(hold, running, empty);');
    expect(tsx).toContain('const stopping = (running && empty) || held;');
  });
  it('the live line counts its checkpoint\'s time and stands in flow under the newest (2.37: never pinned over empty ink)', () => {
    expect(src('screens/Timeline.tsx')).toContain('{since !== undefined && <span className="work-meta num">{shortDuration(Math.max(1000, elapsed))}</span>}');
    const chat = src('styles/chat.css');
    expect(chat).not.toContain('.turn[data-live]:last-of-type');
    expect(chat).not.toMatch(/\.thread-content \{\n  min-height: 100%;/);
  });
  it('a wide screen keeps one 640 px column and shows a sheet as a dialog', () => {
    expect(base).toContain('--col: 640px;');
    // r06: a sheet stands over the prompt bar on the bar's own column; the model panel at its chip's end
    expect(base).toContain('    margin-bottom: var(--pane-foot);');
    expect(base).toMatch(/:root:not\(\[data-split\]\) \.sheet\.mp-sheet \{\s+width: 380px;/);
    // one measure for the message and the answer: the prose has no narrower cap of its own
    expect(base).not.toContain('max-width: 34em;');
  });
});
