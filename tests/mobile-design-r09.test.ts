/**
 * Cook round 9 of the phone's design run (track 1, brief phone-r09): one sheet spec (a permission's other answers in
 * one row where they fit, the refusals and a question's Skip as quiet text keys, one label size, one scrim, the
 * waiting state amber under every sheet that asks, the tablet's model menu 8 px off its pane and over no scrim), and
 * the turn's hierarchy (opened notes a step quieter than the answer, a nested checkpoint's card under its own line,
 * the live line's title on the text edge with its figures led by the mark, the lead-in it is titled after never said
 * again as a row).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@desk/features/review/model', async () => await import('../src/features/review/model'));
vi.mock('@desk/lib/word-diff', async () => await import('../src/lib/word-diff'));

// By a path the root type check does not follow (the phone's modules resolve `@m` through their own config).
const ASKS = '../mobile/src/lib/asks';
const CHANGES = '../mobile/src/lib/changes';
const asks = (await import(/* @vite-ignore */ ASKS)) as { keysInPhoneRow: (grants: string[], denials: string[], width: number) => boolean; KEY_CHAR: number };

const src = (rel: string) => readFileSync(path.join(__dirname, '..', 'mobile', 'src', rel), 'utf8').replace(/\r\n/g, '\n');
const rule = (css: string, sel: string) => {
  const at = css.indexOf(`${sel} {`);
  expect(at, sel).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at) + 1);
};

describe('one sheet spec', () => {
  const PHONE = 412 - 40;
  it("a permission's other answers stand in one row where they fit, stacked only when they cannot", () => {
    // Claude Code's edit: "Allow all edits this session" and Deny beside it under "Allow edit"
    expect(asks.keysInPhoneRow(['Allow all edits this session'], ['Deny'], PHONE)).toBe(true);
    // a plain ask: Deny alone
    expect(asks.keysInPhoneRow([], ['Deny'], PHONE)).toBe(true);
    // Codex's five answers: the two grants stack, the refusals keep their row
    expect(asks.keysInPhoneRow(['Allow for this session', 'Always allow "npm test"'], ['Decline', 'Decline and stop'], PHONE)).toBe(false);
    // the same at a tablet's card width fits
    expect(asks.keysInPhoneRow(['Allow for this session'], ['Decline'], 520)).toBe(true);
  });

  it('the refusals are quiet text keys (cook r10: every answer under the ivory key is a word, lib/asks.ts `sheetRows`)', () => {
    const tsx = src('screens/Prompts.tsx');
    expect(tsx).toContain('sheetRows(more.map((o) => o.label), denials.map((o) => o.label)');
    expect(tsx).toContain('<div className="ask-denials">');
    const css = src('styles/sheets.css');
    const word = rule(css, '.ask-word');
    expect(word).toContain('box-shadow: none;');
    expect(word).toContain('max-width: 100%;');
    expect(word).toContain('text-overflow: ellipsis;');
    expect(rule(css, '.ask-word.ask-deny')).toContain('color: var(--text-2);');
    const row = rule(css, '.ask-split[data-one]');
    expect(row).toContain('flex-direction: row-reverse;');
    // r09 review #6: the layout is the safety: the row wraps, a key wider than it ends in an ellipsis
    expect(row).toContain('flex-wrap: wrap;');
    // a refusal on the left edge whatever stands beside it (the guard this test had before r10; review r10 M1)
    expect(rule(css, '.ask-split[data-one] > .ask-denials')).toContain('margin-right: auto;');
    // the note form keeps its two equal keys in their own order
    expect(rule(css, '.ask-note > .ask-split > .btn')).toContain('flex: 1 1 0;');
  });

  it('one label size for every key of a sheet', () => {
    const css = src('styles/sheets.css');
    expect(rule(css, '.ask-btn')).toContain('font-size: var(--t-body);');
    expect(rule(css, '.ask-more')).toContain('font-size: var(--t-body);');
    expect(css).toMatch(/\.q-skip,\n\.q-later \{[^}]*font-size: var\(--t-body\);/);
  });

  it("a question's Skip and Later stand at the head's two ends (cook r10), never side by side, and the count is gone", () => {
    const tsx = src('screens/Prompts.tsx');
    const body = tsx.slice(tsx.indexOf('export function QuestionBody('));
    const head = body.slice(body.indexOf('<div className="q-head">'), body.indexOf('<AutoHeight className="q-pane">'));
    expect(head).toContain('className="q-skip"');
    expect(head).toContain('className="q-later"');
    // the bars stand between them
    expect(head.indexOf('q-skip')).toBeLessThan(head.indexOf('q-steps'));
    expect(head.indexOf('q-steps')).toBeLessThan(head.indexOf('q-later'));
    expect(tsx).not.toContain('btn ask-btn ask-more q-skip');
    expect(tsx).not.toContain('{at + 1} of {n}');
    const css = src('styles/sheets.css');
    expect(rule(css, '.q-skip')).toContain('margin: 0 0 0 -12px;');
    // (cook r16: Later in the head's third column, on its right end: tests/mobile-r16.test.ts measures the centre)
    const nl = String.fromCharCode(10);
    expect(css.split(String.fromCharCode(13)).join('')).toContain(['.q-later {', '  grid-column: 3;', '  justify-self: end;', '  margin: 0 -12px 0 0;'].join(nl));
    expect(css).not.toContain('.q-count {');
  });

  it('one scrim for every sheet, and a menu takes none', () => {
    const sheets = src('styles/sheets.css');
    // cook r11: one token, darker (base.css --scrim)
    expect(rule(sheets, '.sheet-scrim')).toContain('var(--scrim)');
    expect(src('styles/base.css')).toContain('--scrim: rgb(0 0 0 / 0.89);');
    const base = src('styles/base.css');
    expect(base).toContain(':root:not([data-split]) .sheet-layer:has(> .mp-sheet) > .sheet-scrim {');
    expect(base).toContain('margin-bottom: var(--mp-foot, calc(var(--pane-foot) + 104px));');
    // 0.3.2 review #4: read from the pane on top, again when the keyboard's lift or the viewport changes
    const setup = src('screens/Setup.tsx');
    expect(setup).toContain("root.style.setProperty('--mp-foot', `${mpFoot(window.innerHeight, pane.getBoundingClientRect().top)}px`)");
    expect(setup).toContain('export const mpFoot = (innerHeight: number, paneTop: number) => Math.round(innerHeight - paneTop + 8);');
    expect(setup).toContain('const offKeyboard = onKeyboard((_lift, _prev, ms) => again(ms));');
    expect(setup).toContain("window.visualViewport?.addEventListener('resize', onSize);");
    expect(setup).toContain('const pane = panes[panes.length - 1];');
  });

  it('a chat with a prompt waiting is amber whatever its status says yet', () => {
    const chat = src('screens/Chat.tsx');
    expect(chat).toContain('(st.data[id]?.permissions.length ?? 0) + (st.data[id]?.questions.length ?? 0) > 0');
    expect(chat).toContain('const waiting = waitsOnYou(s) || asks;');
  });

  it('"Something else" starts where the answers start', () => {
    const css = src('styles/sheets.css');
    const other = rule(css, '.q-other');
    // cook r13: the well on the answers' pill edge, its pencil in the radios' column (tests/mobile-edges-r10.test.ts)
    expect(other).toContain('margin: 16px 0 0;');
    expect(other).toContain('padding: 4px 4px 4px 8px !important;');
  });
});

describe("the turn's hierarchy", () => {
  it('notes opened inside a finished turn are a step quieter than the answer, their code with them', () => {
    const css = src('styles/chat.css');
    // (links keep their own ink, and a fenced block its own: review r09 #8)
    expect(css).toMatch(/\.tp\[data-nest\] \.md,\n\.tp\[data-nest\] \.md :not\(pre\) > code,\n\.tp\[data-nest\] \.md strong \{\n  color: var\(--text-2\);/);
  });

  it("a nested checkpoint's card stands inside its own nest, under the line that opens it", () => {
    const tsx = src('screens/Timeline.tsx');
    const nest = tsx.slice(tsx.indexOf('<div className="tp-in" data-nest>'), tsx.indexOf('</div>', tsx.indexOf('<div className="tp-in" data-nest>')));
    expect(nest).toContain('<WorkHead sid={sid} mode="run"');
    expect(nest).toContain('<Run sid={sid} ids={p.run.ids} open={stepsOpen} />');
  });

  it("the live line's title stands first, on the text edge; the mark leads its figures, which wrap as one piece", () => {
    const tsx = src('screens/Timeline.tsx');
    const live = tsx.slice(tsx.indexOf('function LiveLine('), tsx.indexOf('export function StandIn('));
    expect(live.indexOf('className="work-title"')).toBeLessThan(live.indexOf('className="work-tail"'));
    expect(live.indexOf('className="work-tail"')).toBeLessThan(live.indexOf('className="work-ind"'));
    // the stand-in's line is the same markup, so the real line takes its place with nothing moving
    const stand = tsx.slice(tsx.indexOf('export function StandIn('));
    expect(stand.indexOf('<span className="work-title">Starting</span>')).toBeLessThan(stand.indexOf('<span className="work-tail">'));
    const css = src('styles/chat.css');
    expect(css).toContain('.work-tail > .work-ind + .work-meta::before {\n  content: none;\n}');
    expect(css).toMatch(/\.work\[data-live\] \.work-line \{[^}]*flex-wrap: wrap;/);
  });

  it('what a live line draws is published once per change and forgotten with the line', async () => {
    const LIVE = '../mobile/src/lib/live-shown';
    const live = (await import(/* @vite-ignore */ LIVE)) as { liveKey: (sid: string, seg: string) => string; setLiveShown: (k: string, t: string | null) => void; liveShown: (k: string) => string };
    const k = live.liveKey('s1', 'seg-2');
    expect(live.liveKey('s1', 'seg-2')).not.toBe(live.liveKey('s1s', 'eg-2'));
    expect(live.liveShown(k)).toBe('');
    live.setLiveShown(k, 'Delete the old build folder');
    expect(live.liveShown(k)).toBe('Delete the old build folder');
    live.setLiveShown(k, '');
    expect(live.liveShown(k)).toBe('');
    live.setLiveShown(k, null);
    expect(live.liveShown(k)).toBe('');
  });

  it('the lead-in the live line is titled after is not said again among its steps', () => {
    const tsx = src('screens/Timeline.tsx');
    expect(tsx).toContain('skip={mode === \'live\' ? p.seg : undefined}');
    // r09 review #4: only while the live line says it; 0.3.2 review #7: by the title the line DRAWS (it holds each
    // for a moment), published by the line itself (lib/live-shown.ts)
    expect(tsx).toContain("const said = useLiveShown(skip ? liveKey(sid, skip.key) : '');");
    expect(tsx).toContain("if (it?.type === 'text' && leadTitle((it as TextItem).text) === said) return ids[i];");
    expect(tsx).toContain("useLayoutEffect(() => setLiveShown(lineKey, waiting ? '' : title), [lineKey, waiting, title]);");
    // (the published title is the held one: it is set after the hold)
    expect(tsx.indexOf("const title = useHeld(rest.join('|'), TITLE_HOLD_MS);")).toBeLessThan(tsx.indexOf('setLiveShown(lineKey, waiting'));
    expect(tsx).toContain('const shown = useMemo(() => (lead ? ids.filter((id) => id !== lead) : ids), [ids, lead]);');
  });
});

describe('the field at the phone’s own scale', () => {
  it('a wide screen draws a cell a px larger than a phone, never 2 px noise beside a column of words', () => {
    const tsx = src('ui/Field.tsx');
    expect(tsx).toContain('export const FIELD_WIDE = 700;');
    expect(tsx).toContain('return (fine ? 2 : 3) + (width >= FIELD_WIDE ? 1 : 0);');
    // 0.3.2 review #8: read again at every resize, so a mounted field that crosses 700 px takes the new grain
    expect(tsx).toContain('const cellNow = () => fieldCell(');
    expect(tsx).toContain('let CELL = cellNow();');
    expect(tsx).toMatch(/const resize = \(\) => \{\s+const r = canvas\.getBoundingClientRect\(\);\s+CELL = cellNow\(\);/);
    expect(tsx).toContain('if (cellNow() === CELL && Math.ceil(r.width / CELL) === cols');
  });
});

describe('Changes: a short list shows each file’s first change', () => {
  it('the first changed line of the first hunk and the lines after it, three at the most', async () => {
    vi.doMock('../mobile/src/lib/conn', () => ({ conn: { state: 'open', onState: () => () => {}, call: async () => ({}) } }));
    vi.doMock('../mobile/src/lib/store', () => ({ useStore: () => false }));
    const ch = (await import(/* @vite-ignore */ CHANGES)) as { PEEK_FILES: number; PEEK_LINES: number; peekOf: (d: unknown) => { t: string; text: string }[] };
    const diff = { path: 'a.ts', hunks: [{ oldStart: 1, oldLines: 3, newStart: 1, newLines: 4, lines: [' import x', '+import y', '+import z', ' ', '\\ No newline at end of file', '+last'] }] };
    expect(ch.peekOf(diff)).toEqual([
      { t: '+', text: 'import y' },
      { t: '+', text: 'import z' },
      { t: '+', text: 'last' },
    ]);
    expect(ch.peekOf(null)).toEqual([]);
    expect(ch.peekOf({ path: 'b', hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: [' same'] }] })).toEqual([]);
    expect(ch.PEEK_FILES).toBeLessThanOrEqual(4);
    expect(ch.PEEK_LINES).toBe(3);
    const tsx = src('screens/Changes.tsx');
    expect(tsx).toContain("peek={d.files.length <= PEEK_FILES && !f.binary && f.status !== 'D' ? scope : undefined}");
  });
});
