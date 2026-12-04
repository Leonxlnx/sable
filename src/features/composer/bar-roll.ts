import { wayOf } from '@/app/title-roll';
import { reducedMotion } from '@/lib/motion';
import { reel, ROLL_EASE, ROLL_MS } from './reel';

/**
 * A change of chat changes the composer's values as one motion. The dock's composer is made again for
 * every chat (`Composer key={sessionId}`), so its chips cannot glide from the old chat's words: what
 * the old bar showed is kept as a dead copy when it goes, and the new bar rolls its words in over it
 * the way the top bar's title rolls (app/title-roll.ts): the old mode and the old model and effort
 * leave the way the list went, the new ones follow from the other side, on one clock with the title
 * and the conversation (all three start in the commit that shows the new chat). A side whose words
 * did not change (the same model at the same level) stands still; the attach disc never moves.
 *
 * No layout is read: the copies are taken by `cloneNode` while the old bar is still in the page (the
 * old composer's own clean-up, before React removes it), and laid over the new bar's sides with the
 * sides' own layout (`.bar-ghost` in composer.css: the right side's copy held by its right end, as the
 * phrase holds its right end). A read in this commit would force a layout of the window with the new
 * conversation in it.
 */

interface KeptBar {
  sessionId: string;
  at: number;
  /** The left side's parts (attach disc, mode chip) and the right side's (ultracode, the phrase), and their words. */
  left: Element[];
  right: Element[];
  leftText: string;
  rightText: string;
}

let kept: KeptBar | null = null;

/** A copy older than this belongs to no change of chat (the dock went to home, the window slept). */
const FRESH_MS = 1500;

const LIVE = ['id', 'tabindex', 'aria-label', 'aria-describedby', 'aria-expanded', 'aria-controls', 'aria-haspopup', 'data-state', 'aria-pressed', 'aria-checked'];

const sides = (card: HTMLElement) => ({ left: card.querySelector<HTMLElement>('.cmp-bar > .cmp-side:not(.cmp-right)'), right: card.querySelector<HTMLElement>('.cmp-bar .cmp-agent') });

function clone(el: Element): Element {
  const c = el.cloneNode(true) as Element;
  for (const n of [c, ...c.querySelectorAll('*')]) for (const a of LIVE) n.removeAttribute(a);
  return c;
}

/** The old composer, as it goes: what its bar shows, for the next one to roll away. */
export function keepBar(card: HTMLElement | null, sessionId: string, now = performance.now()) {
  if (!card) return;
  const { left, right } = sides(card);
  if (!left || !right) return;
  kept = {
    sessionId,
    at: now,
    left: [...left.children].filter((c) => !c.classList.contains('bar-ghost')).map(clone),
    right: [...right.children].filter((c) => !c.classList.contains('bar-ghost')).map(clone),
    leftText: left.textContent ?? '',
    rightText: right.textContent ?? '',
  };
}

/** For tests: what is kept. */
export function keptBar(): KeptBar | null {
  return kept;
}

/** Which sides changed their words between the kept bar and `next` (null: nothing to roll). */
export function changedSides(was: Pick<KeptBar, 'leftText' | 'rightText'> | null, next: { leftText: string; rightText: string }): { left: boolean; right: boolean } | null {
  if (!was) return null;
  const left = was.leftText !== next.leftText;
  const right = was.rightText !== next.rightText;
  return left || right ? { left, right } : null;
}

/** The new composer of another chat: rolls the words that changed over the old ones. */
export function rollBar(card: HTMLElement | null, sessionId: string, now = performance.now(), way: (from: string, to: string) => 1 | -1 = wayOf) {
  const was = kept;
  kept = null;
  if (!card || !was || was.sessionId === sessionId || now - was.at > FRESH_MS || reducedMotion()) return;
  const { left, right } = sides(card);
  if (!left || !right || typeof left.animate !== 'function') return;
  const changed = changedSides(was, { leftText: left.textContent ?? '', rightText: right.textContent ?? '' });
  if (!changed) return;
  const { out, in: into } = reel(way(was.sessionId, sessionId));
  const opts: KeyframeAnimationOptions = { duration: ROLL_MS, easing: ROLL_EASE };
  const roll = (side: HTMLElement, parts: Element[], which: 'left' | 'right') => {
    const ghost = document.createElement('div');
    ghost.className = `bar-ghost bar-ghost-${which}`;
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    for (const p of parts) ghost.appendChild(p);
    const live = [...side.children];
    // The attach disc is the same in every chat: its copy holds the place, and neither moves.
    if (which === 'left' && parts[0] && live[0]) {
      (parts[0] as HTMLElement).style.visibility = 'hidden';
      live.shift();
    }
    side.appendChild(ghost);
    const leave = ghost.animate(out, { ...opts, fill: 'forwards' });
    const done = () => ghost.remove();
    leave.finished.then(done, done);
    for (const el of live) el.animate(into, { ...opts, fill: 'backwards' });
  };
  if (changed.left) roll(left, was.left, 'left');
  if (changed.right) roll(right, was.right, 'right');
}
