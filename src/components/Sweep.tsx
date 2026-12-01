/**
 * The light of a working label (`.shimmer` in `styles/base.css`): a bright copy of the label's words
 * seen through a band that travels across it. The band is an element with a still mask that moves by
 * transform, the copy inside it moves the other way by the same amount, so the words stand still and
 * only the light travels: two transform animations, both on the compositor. (The sweep used to be a
 * `background-position` under `background-clip: text`, which Chromium paints on the main thread: one
 * working label kept the window rendering 65 frames a second.)
 *
 * Put it last inside the label, with the label's own words: `<span className="shimmer">{t}<Sweep text={t} /></span>`.
 * The copy is generated content, so it is not in the label's text, is not selected and is not read out.
 */
export function Sweep({ text }: { text: string | null | undefined }) {
  if (!text) return null;
  return (
    <i className="shim" aria-hidden>
      <i data-t={text} />
    </i>
  );
}

/** The sweep's animations under a label: the band's and the copy's, which keep one clock. */
export function sweepOf(el: Element): Animation[] {
  return el.getAnimations({ subtree: true }).filter((a) => ((a as CSSAnimation).animationName ?? '').startsWith('shimmer'));
}
