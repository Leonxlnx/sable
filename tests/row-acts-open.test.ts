import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// A chat row's hover strip (the account's word and the tools) takes the pointer while it shows and lies
// over the title: with several accounts it covered the middle of the row, and a click there, on no tool,
// opened nothing (seen in the tablet walk of 2 Dec, the same with a mouse on the desktop). A click in
// the row that is on no control of it now opens the chat.
describe('a click on a chat row\'s hover strip', () => {
  const src = readFileSync('src/features/sidebar/SessionRow.tsx', 'utf8');
  const at = src.indexOf('className="srow-in"');
  const strip = src.slice(at, src.indexOf('<span className="srow-mark">', at));

  it('opens the chat unless it is on one of the tools', () => {
    expect(at).toBeGreaterThan(0);
    expect(strip).toContain("if (renaming || (e.target as Element).closest('button, input, [role=\"menu\"]')) return;");
    expect(strip.replace(/\s+/g, ' ')).toContain('cueOpen(session.id); openSession(session.id);');
  });

  it('the account\'s word itself takes no pointer, so the click is the strip\'s', () => {
    const css = readFileSync('src/features/sidebar/sidebar.css', 'utf8');
    const rule = css.slice(css.indexOf('\n.srow-acct {'), css.indexOf('}', css.indexOf('\n.srow-acct {')));
    expect(rule).toContain('pointer-events: none;');
  });
});
