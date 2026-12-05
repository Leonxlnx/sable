/**
 * The deck's count (r05). A question of two parts says "1 of 2" under the deck's head, so the deck itself
 * never counts that way too (two "1 of 2" on one card read as one count said twice): it says how many wait.
 */
export function deckCount(total: number): string {
  return total > 1 ? `${total} waiting` : '';
}
