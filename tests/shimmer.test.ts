import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The working labels' sweep (`.shimmer`, `components/Sweep.tsx`) must stay on the compositor: only
 * transforms animate, the mask is still, and every label that sweeps carries its `<Sweep>`.
 */
const root = path.resolve(__dirname, '..', 'src');
const read = (f: string) => readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
function files(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) files(p, ext, out);
    else if (ext.test(name)) out.push(p);
  }
  return out;
}
const base = read('styles/base.css');
/** The body of a top-level block that starts with `head`. */
function block(css: string, head: string): string {
  const at = css.indexOf(head);
  expect(at, head).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let i = css.indexOf('{', at); i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(css.indexOf('{', at) + 1, i);
  }
  throw new Error('unclosed: ' + head);
}
const props = (body: string) => [...body.matchAll(/(?:^|[;{\s])([a-z-]+)\s*:/g)].map((m) => m[1]);
const lengths = (body: string) => [...body.matchAll(/translateX\((-?[\d.]+)cqw\)/g)].map((m) => Number(m[1]));

describe('the working label sweep runs on the compositor', () => {
  it('its keyframes animate transform and nothing else', () => {
    for (const name of ['shimmer', 'shimmer-still']) {
      const body = block(base, `@keyframes ${name} {`);
      expect(new Set(props(body)), name).toEqual(new Set(['transform']));
    }
  });

  it('the copy moves back by exactly what the band moves, so the words stand still', () => {
    const band = lengths(block(base, '@keyframes shimmer {'));
    const copy = lengths(block(base, '@keyframes shimmer-still {'));
    expect(band).toHaveLength(2);
    expect(copy).toEqual(band.map((x) => -x));
    // Both run on one clock.
    const timing = (sel: string) => /animation:\s*[\w-]+\s+([^;]+);/.exec(block(base, sel))?.[1];
    expect(timing('.shim > i {')).toBe('2.4s linear infinite');
    expect(timing('.shim > i::before {')).toBe(timing('.shim > i {'));
  });

  it('the band starts and ends out of the label, and the copy is the label\'s own width', () => {
    const band = block(base, '.shim > i {');
    const wide = Number(/width:\s*([\d.]+)cqw/.exec(band)?.[1]);
    const [from, to] = lengths(block(base, '@keyframes shimmer {'));
    expect(from).toBeLessThanOrEqual(-wide);
    expect(to).toBeGreaterThanOrEqual(100);
    expect(block(base, '.shim > i::before {')).toMatch(/width:\s*100cqw/);
    expect(block(base, '.shim {')).toMatch(/container-type:\s*inline-size/);
    expect(block(base, '.shim {')).toMatch(/overflow:\s*hidden/);
  });

  it('no stylesheet animates a mask or a background under a label, or brings the old sweep back', () => {
    for (const f of files(root, /\.css$/)) {
      const css = readFileSync(f, 'utf8');
      for (const m of css.matchAll(/@keyframes\s+([\w-]+)\s*\{/g)) {
        if (!m[1].startsWith('shimmer')) continue;
        expect(props(block(css, m[0])).filter((p) => p !== 'transform'), `${f}: ${m[1]}`).toEqual([]);
      }
      // The label itself has no animation of the sweep: a rule that set one replaced the label's entrance.
      expect(css, f).not.toMatch(/,\s*shimmer 2\.4s/);
    }
    expect(block(base, '.shim > i {')).toMatch(/mask-image:\s*linear-gradient/);
  });

  it('reduced motion, shed effects and a hidden window still stop it', () => {
    const reduced = base.slice(base.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced.slice(0, 400)).toMatch(/\.shim \{\s*display: none;/);
    expect(read('styles/ui.css')).toMatch(/:root\[data-quality\] \.shim \{\s*display: none;/);
    expect(base).toMatch(/:root\[data-hidden\] :is\([^)]*\.shim > i, \.shim > i::before/);
  });

  it('every label that sweeps carries its Sweep', () => {
    const missing: string[] = [];
    for (const f of files(root, /\.tsx$/)) {
      const src = readFileSync(f, 'utf8');
      if (f.endsWith(path.join('components', 'Sweep.tsx'))) continue;
      const labels = (src.match(/className=[^>]*\bshimmer\b/g) ?? []).length;
      const sweeps = (src.match(/<Sweep\b/g) ?? []).length;
      if (labels !== sweeps) missing.push(`${path.relative(root, f)}: ${labels} labels, ${sweeps} sweeps`);
    }
    expect(missing).toEqual([]);
  });
});
