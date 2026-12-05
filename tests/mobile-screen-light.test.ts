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

  it('it stays off the title, the status bar and the conversation', () => {
    const m = /HEAD_LIGHT: Horizon = \{ x: ([\d.]+), y: ([\d.]+), up: ([\d.]+), down: ([\d.]+), spread: ([\d.]+), amount: [\d.]+ \}/.exec(src('ui/ScreenLight.tsx'));
    expect(m).not.toBeNull();
    const [x, y, up, down, spread] = m!.slice(1).map(Number);
    // The status bar (the canvas's first fifth) keeps plain ink under the system's marks.
    expect(y - up * 1.9).toBeGreaterThan(0.1);
    expect(x - spread).toBeGreaterThanOrEqual(0.5);
    // Below its line the band is a bell; past 1.9 widths the field draws nothing. Inside the canvas.
    expect(y + down * 1.9).toBeLessThan(0.8);
  });

  it('the head\'s canvas lies over the head\'s ink and behind its keys; the tablet\'s stage has none', () => {
    expect(src('styles/base.css')).toMatch(/\.head-field \{\n  inset: 0 0 auto;\n  height: calc\(100% \+ 44px\);\n  z-index: -1;\n\}/);
    expect(src('web/split.css')).toMatch(/\.wstage \.head-field \{\n  display: none;\n\}/);
  });
});

describe('the chat', () => {
  const css = src('styles/chat.css');
  it('the foot\'s light rides with the prompt bar when the keyboard lifts it', () => {
    expect(css).toMatch(/\.chat > \.field \{\n  translate: 0 calc\(-1 \* var\(--pane-lift\)\);\n  transition: translate var\(--kb-ms\) var\(--ease-ime\);\n\}/);
  });
  it('the jump key stands at the right gutter', () => {
    expect(css).toMatch(/margin: -58px 20px 14px auto;/);
  });
  it('a file chip sits on the line\'s middle', () => {
    expect(/\.md-file \{[^}]*\}/.exec(css)![0]).toContain('vertical-align: middle;');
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
    expect(/\.wait-head \{[^}]*\}/.exec(css)![0]).toContain('gap: var(--s-3);');
    expect(/\.wait-line \{[^}]*\}/.exec(css)![0]).toContain('gap: var(--s-3);');
    expect(/\.wait-chat \{[^}]*\}/.exec(css)![0]).toContain('padding-left: 27px;');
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
