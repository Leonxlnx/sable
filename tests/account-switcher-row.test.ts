/**
 * The sidebar footer's account row is one button (Switcher.tsx): the pointer's hand on every part of
 * it, and a hit area that runs on to the footer's edges. The headless check that clicks every part
 * of it is scratch/ux46e/footer-clicks.mjs; this keeps the rules that make it so.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const read = (file: string) => readFileSync(path.join(__dirname, '..', file), 'utf8').split('\r\n').join('\n');
const css = read('src/features/accounts/accounts.css');

/** The body of the rule whose selector is exactly `sel`. */
const rule = (sel: string) => {
  const at = css.indexOf('\n' + sel + ' {');
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

it('takes the pointer on the whole row, its parts included', () => {
  expect(rule('.acs-trigger')).toMatch(/cursor: pointer;/);
  expect(rule('.acs-trigger')).toMatch(/position: relative;/);
  expect(rule('.acs-trigger *')).toMatch(/cursor: inherit;/);
});

it('reaches the footer edges with its hit area', () => {
  const after = rule('.acs-trigger::after');
  expect(after).toMatch(/content: '';/);
  expect(after).toMatch(/inset: -4px -1px -6px -6px;/);
  // The footer's own padding it covers: 4px above, 6px at the side and below.
  expect(read('src/features/sidebar/footer.css')).toMatch(/\.side-foot \{[^}]*padding: 4px 6px 6px;/);
});

it('is one Radix trigger button, so Enter and Space open the menu', () => {
  expect(read('src/features/accounts/Switcher.tsx')).toMatch(/<RM\.Trigger asChild>\s*<button type="button" className="acs-trigger"/);
});
