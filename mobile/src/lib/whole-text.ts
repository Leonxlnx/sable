import type { PhoneItem } from '@shared/protocol';

/**
 * An answer's whole words, for the Copy and Share keys under a turn (review r04 #3). The phone may hold a
 * long answer cut (`cut`: "Show all", the stream's cap); then the desktop is asked for it whole first, as
 * the hold menu does, so "Copied" never stands for a part. `whole` is false only when even the desktop's
 * answer is cut (longer than anything it sends a phone): the caller says so. Not a text: nothing.
 */
export async function wholeText(item: PhoneItem | undefined, fetchWhole: () => Promise<{ item: PhoneItem }>): Promise<{ text: string; whole: boolean } | undefined> {
  if (item?.type !== 'text') return undefined;
  if (!item.cut) return { text: item.text, whole: true };
  const got = (await fetchWhole()).item;
  return got.type === 'text' ? { text: got.text, whole: !got.cut } : undefined;
}
