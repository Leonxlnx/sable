/**
 * A limit window in words, pure (no store): one wording for the limit card, a stopped sub-agent's
 * row, the sidebar's "Waiting: …" and the chat's notification.
 */

/** "Weekly · Fable" → "Fable weekly limit", "Weekly · all models" → "Weekly limit", "5-hour limit" as it is. */
export function limitTitle(label: string | undefined): string {
  if (!label) return 'Plan limit';
  const week = /^weekly\s*·\s*(.+)$/i.exec(label);
  if (week) return /^all models$/i.test(week[1].trim()) ? 'Weekly limit' : `${week[1].trim()} weekly limit`;
  const scoped = /^(.+?)\s*·\s*(.+)$/.exec(label);
  if (scoped) return `${scoped[1]} ${/limit$/i.test(scoped[2]) ? scoped[2].toLowerCase() : `${scoped[2].toLowerCase()} limit`}`;
  return /limit$/i.test(label) ? label : `${label} limit`;
}

/**
 * "5-hour limit reached", "Fable weekly limit reached": what a chat at a limit card waits on, as the
 * card's own first line says it. With no window known, `bare` ("Limit reached" to stand alone,
 * "limit reached" after "Waiting: ").
 */
export function limitReached(window: string | undefined, bare = 'Limit reached'): string {
  const w = window?.trim();
  return w ? `${limitTitle(w)} reached` : bare;
}
