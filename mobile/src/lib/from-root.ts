/** `path` from `root` on when it lies inside it (the same separators and case rules as Windows paths: compared lowered), else whole. */
export function fromRoot(path: string, root: string): string {
  if (!root) return path;
  const flat = (p: string) => p.replace(/\\/g, '/').toLowerCase();
  const r = flat(root).replace(/\/+$/, '');
  return r && flat(path).startsWith(r + '/') ? path.slice(r.length + 1) : path;
}
