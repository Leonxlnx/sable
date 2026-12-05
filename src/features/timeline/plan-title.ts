/**
 * What a plan is about, for its folded row: its first heading (else its first line) as plain words,
 * without the markdown and without a leading "Plan:" (the row already says Plan). Empty when the
 * plan has no words yet. Bounded: a row is one line.
 */
export function planTitle(plan: string): string {
  const lines = plan.split('\n', 40);
  const first = lines.find((l) => /^\s{0,3}#{1,6}\s+\S/.test(l)) ?? lines.find((l) => l.trim().length > 0) ?? '';
  const words = first
    .replace(/^\s{0,3}#{1,6}\s+/, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .replace(/^\s*plan\s*[:.\-]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!words || /^plan$/i.test(words)) return '';
  const cut = words.length > 96 ? `${words.slice(0, 95).trimEnd()}…` : words;
  return cut.charAt(0).toUpperCase() + cut.slice(1);
}
