/**
 * How an account is named where its label may be read by someone it was not written for (a sidebar row
 * beside other people, a paired browser): by its own label, never by an email. One rule for the sidebar's
 * `accountWord` and for what a paired browser is sent (`server/services/web-desk.ts` `deskNames`).
 */

/** A label that is, or holds, an email address says who the person is, not which account this is. */
export const emailLike = (label: string): boolean => label.includes('@');

/** The label to show, or null when it is an email or empty. */
export function labelWord(label: string | undefined | null): string | null {
  const word = label?.trim();
  return word && !emailLike(word) ? word : null;
}

/** What stands in a sentence in place of a label that may not be shown. */
export const OTHER_ACCOUNT = 'another account';

/**
 * A rewriter for Sable's own sentences that name accounts ("Moved to X", "Back on X", "This chat stays
 * on X."): every label that may not be shown reads "another account", the others stay. Longest first,
 * so a label that contains another is replaced whole.
 */
export function hideLabels(labels: readonly (string | undefined)[]): (text: string) => string {
  const hidden = [...new Set(labels.map((l) => l?.trim() ?? '').filter((l) => l && emailLike(l)))].sort((a, b) => b.length - a.length);
  return (text) => {
    let out = text;
    for (const l of hidden) if (out.includes(l)) out = out.split(l).join(OTHER_ACCOUNT);
    // A row written under a label that was since renamed or removed still holds it: any email-shaped run goes too.
    return out.includes('@') ? out.replace(EMAIL_RUN, OTHER_ACCOUNT) : out;
  };
}

const EMAIL_RUN = /[^\s@<>()"'`]+@[^\s@<>()"'`]+\.[^\s@<>()"'`.,;:!?]+/g;
