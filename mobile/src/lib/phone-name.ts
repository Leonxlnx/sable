/**
 * A phone by its maker and model, as a person says it: "Samsung SM-S921B", "Pixel 9" (a Pixel needs no
 * maker), never a company's legal form ("Google Inc. Pixel 9") or the maker twice.
 */
export function phoneName(maker: string, model: string): string {
  const m = maker.trim().replace(/,?\s+(inc|corp|corporation|ltd|llc|co)\.?$/i, '');
  if (!m || /^google$/i.test(m) || model.toLowerCase().startsWith(m.toLowerCase())) return model.trim();
  return `${m[0].toUpperCase()}${m.slice(1)} ${model}`.trim();
}
