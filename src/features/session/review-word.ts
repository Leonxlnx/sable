/**
 * The figure of files to review (`SessionMeta.review`), for the session header and the sidebar row.
 * When the look stopped at its budget (`reviewMany`) the count is a floor: "12+". With nothing
 * counted before it stopped there is no figure at all, never a vague word: the header says "Files
 * to review" and the row shows the Changes mark alone, where the time stands.
 */
export function reviewFigure(review: number | undefined, many: boolean | undefined): string {
  const n = review ?? 0;
  if (many) return n > 0 ? `${n}+` : '';
  return n > 0 ? String(n) : '';
}

/** Whether there is anything to review at all (a figure, or a look that stopped before it counted). */
export const hasReview = (review: number | undefined, many: boolean | undefined) => !!many || (review ?? 0) > 0;

/** The header's words: "3 to review", "12+ to review", or "Files to review" with no figure. */
export function reviewWords(review: number | undefined, many: boolean | undefined): string {
  const fig = reviewFigure(review, many);
  return fig ? `${fig} to review` : 'Files to review';
}

/** The accessible name: "3 files to review", "At least 12 files to review", "Files to review". */
export function reviewLabel(review: number | undefined, many: boolean | undefined): string {
  const n = review ?? 0;
  if (!hasReview(review, many)) return '';
  if (many) return n > 0 ? `At least ${n} ${n === 1 ? 'file' : 'files'} to review` : 'Files to review';
  return `${n} ${n === 1 ? 'file' : 'files'} to review`;
}
