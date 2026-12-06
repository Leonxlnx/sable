import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Round 11: a tablet draws the composer for a finger (the critic of r16: the discs and chips read as desktop
 * controls whatever their hit boxes). On touch the chips and the attach disc are 44 px and the key grows with
 * them by the desktop's own rule (composer.css, the cove; tests/cove.test.ts derives the desktop's numbers):
 * the touch cove is written in web.css between its own marks, and derived here again from the key, the
 * channel and the cut. The desktop's composer is unchanged.
 */

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const web = read('src/web/web.css');
const composer = read('src/features/composer/composer.css');
const block = web.slice(web.indexOf('/* cove-touch:begin */'), web.indexOf('/* cove-touch:end */'));
const prop = (name: string) => {
  const m = new RegExp(`--${name}:\\s*([^;]+);`).exec(block);
  if (!m) throw new Error(`--${name} is missing`);
  return m[1];
};
const px = (name: string) => parseFloat(prop(name));
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rule = (css: string, sel: string) => new RegExp(`(?:^|\\n)${esc(sel)} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
const arcs = (shape: string) =>
  [...shape.matchAll(/arc to calc\(100% - ([\d.]+)px\) (?:calc\(100% - ([\d.]+)px\)|100%) of ([\d.]+)px (cw|ccw)/g)].map((m) => ({ x: Number(m[1]), y: m[2] === undefined ? 0 : Number(m[2]), r: Number(m[3]), dir: m[4] }));

const key = px('cove-key');
const gap = px('cove-gap');
const cut = px('cove-cut');
const kr = key / 2;
const C = kr + gap;
const T = cut - kr;
const f = (T * T + kr * kr - C * C) / (2 * (C + kr));

describe('the composer on touch', () => {
  it('is written inside the touch rule only; the desktop keeps its 40 px key and 28 px line', () => {
    expect(block).not.toBe('');
    const at = web.indexOf('/* cove-touch:begin */');
    expect(web.lastIndexOf('html[data-web][data-touch] .cmp-card {', at)).toBeGreaterThan(web.lastIndexOf('}', at));
    expect(/--cove-key:\s*40px;/.test(composer)).toBe(true);
    expect(rule(composer, '.cmp-keys')).toContain('width: 40px;');
    expect(rule(composer, '.cmp-bar')).toContain('height: 28px;');
  });

  it('keeps the rule: a key of the pane’s own radius, a horn of that radius, the cove a quarter circle on a whole pixel', () => {
    expect([key, gap, cut]).toEqual([56, 6, 90]);
    expect(f).toBeCloseTo(kr, 6);
    expect(cut).toBe(kr + C + kr);
    // The pane's family is the key's radius on touch, and the card wears it.
    expect(web).toContain(`\nhtml[data-web][data-touch] {\n  --r-pane: ${kr}px;`);
    expect(rule(web, 'html[data-web][data-touch] .cmp-card')).toContain('border-radius: var(--r-pane);');
    expect(px('cove-disc')).toBe(2 * C);
    expect(px('cove-disc-out')).toBe(-gap);
    expect(px('horn-disc')).toBe(2 * kr);
    expect(px('horn-at')).toBe(kr + C);
  });

  it('draws the pane, the rim and the notch on that curve', () => {
    for (const name of ['cove-pane', 'cove-band', 'cove-notch']) {
      const [h1, cove, h2] = arcs(prop(name));
      expect([h1.r, cove.r, h2.r]).toEqual([kr, C, kr]);
      expect(cove.dir).toBe('ccw');
      // The horn meets the cove right above the key's centre, and the cove meets the base horn right beside it.
      expect([h1.x, h1.y]).toEqual([kr, kr + C]);
      expect([cove.x, cove.y]).toEqual([kr + C, kr]);
      expect([h2.x, h2.y]).toEqual([cut, 0]);
    }
    // The rim's inner curve: the horns less the rim's width, the cove more.
    expect(prop('cove-band')).toContain(`of calc(${kr}px - var(--rim-w)) ccw`);
    expect(prop('cove-band')).toContain(`of calc(${C}px + var(--rim-w)) cw`);
    // The three plain corners are the pane's radius.
    expect([...prop('rim-rest').matchAll(/of (\d+)px ccw/g)].map((m) => Number(m[1]))).toEqual([kr, kr, kr]);
    expect(prop('cove-rest')).toContain(`calc(100% - ${cut}px) calc(100% - ${cut}px)`);
  });

  it('cuts the blur with the same outline: the corner piece is the cut and an overlap of 20, drawn as the three arcs', () => {
    const frost = prop('cove-frost');
    const piece = cut + 20;
    expect(frost).toContain(`100% calc(100% - ${cut}px) no-repeat`);
    expect(frost).toContain(`calc(100% - ${cut}px) ${piece}px no-repeat`);
    expect(frost).toContain(`${piece}px ${piece}px no-repeat`);
    const d = /path d='([^']+)'/.exec(frost)?.[1];
    expect(d).toBe(`M0 0H${piece}V${piece - cut}A${kr} ${kr} 0 0 1 ${piece - kr} ${piece - kr - C}A${C} ${C} 0 0 0 ${piece - kr - C} ${piece - kr}A${kr} ${kr} 0 0 1 ${piece - cut} ${piece}H0Z`);
  });

  it('draws the last line at 44 px, nested 6 in, centred on the key, ending a channel before the cove', () => {
    const bar = rule(web, 'html[data-web][data-touch] .cmp-bar');
    const line = Number(/height: (\d+)px;/.exec(bar)?.[1]);
    expect(line).toBe(44);
    expect(line).toBe(key - 2 * gap);
    expect(gap + line / 2).toBe(kr);
    expect(bar).toContain(`padding-right: ${kr + C}px;`);
    expect(rule(web, 'html[data-web][data-touch] .cmp-attach')).toMatch(/width: 44px;\s*height: 44px;/);
    expect(rule(web, 'html[data-web][data-touch] :is(.tb-chip, .chip-skel)')).toContain('height: 44px;');
    expect(rule(web, 'html[data-web][data-touch] .ux')).toContain('width: 44px;');
    expect(rule(web, 'html[data-web][data-touch] :is(.cmp-keys, .cmp-send, .cmp-stop)')).toMatch(new RegExp(`width: ${key}px;\\s*height: ${key}px;`));
    // The pane is at least as tall as its straight right edge needs with one line of words (the field's 22 + 10).
    const pad = /padding: (\d+)px 6px (\d+)px;/.exec(rule(web, 'html[data-web][data-touch] .cmp-card'));
    const top = Number(pad?.[1]);
    const bottom = Number(pad?.[2]);
    const mt = Number(/margin-top: (\d+)px;/.exec(bar)?.[1]);
    expect(bottom).toBe(gap);
    expect(top + 32 + mt + line + bottom).toBeGreaterThanOrEqual(cut + kr);
  });

  it('tucks every strip of the stack as deep as the pane’s corner, so the corners land on their straight sides', () => {
    expect(rule(web, 'html[data-web][data-touch] :is(.us-slot, .cq-clip)')).toContain(`margin-bottom: -${kr}px;`);
    expect(rule(web, 'html[data-web][data-touch] .us')).toContain(`padding-bottom: ${kr}px;`);
    expect(rule(web, 'html[data-web][data-touch] :is(.cq, .ts)')).toContain(`padding-bottom: ${kr}px;`);
    // The strip shows as much of itself as on the desktop (58 less its 20 tucked).
    expect(Number(/height: (\d+)px;/.exec(rule(web, 'html[data-web][data-touch] .us'))?.[1]) - kr).toBe(58 - 20);
  });

  it('with the keys up the bar holds no hint: the one line the keyboard leaves is the controls’', () => {
    expect(rule(web, 'html[data-web][data-touch][data-keys] .cmp-hint')).toContain('display: none;');
  });
});

describe('the drawer', () => {
  it('is one fill: the sidebar’s ground in it is the drawer’s own ink, no grain round an opaque list', () => {
    const drawer = rule(web, 'html[data-web][data-drawer] .app-side');
    expect(drawer).toContain('background: var(--glass-solid);');
    expect(drawer).not.toContain('--grain');
    expect(rule(web, 'html[data-web][data-drawer] .app-side > .side')).toContain('--side-bg: var(--glass-solid);');
    // The list stays opaque in that ink (sidebar.css), so the head, the list and the foot are one tone.
    expect(rule(read('src/features/sidebar/sidebar.css'), '.side-list')).toContain('background-color: var(--side-bg);');
  });

  it('lays a scrim and a near cast dark enough that a line cut at its edge cannot be read', () => {
    const drawer = rule(web, 'html[data-web][data-drawer] .app-side');
    const scrim = Number(/0 0 0 100vmax rgb\(0 0 0 \/ ([\d.]+)\)/.exec(drawer)?.[1]);
    expect(scrim).toBeGreaterThanOrEqual(0.55);
    // Over the first 80 px past the edge (a word cut in half reaches some 100 px out) the cast alone is at
    // least 0.8 dark: a shadow is about 84% of its strength half its blur inside its own edge.
    const near = /(\d+)px 0 (\d+)px 0 rgb\(0 0 0 \/ ([\d.]+)\)/.exec(drawer);
    const [off, blur, a] = [Number(near?.[1]), Number(near?.[2]), Number(near?.[3])];
    expect(off - blur / 2).toBeGreaterThanOrEqual(80);
    expect(a).toBeGreaterThanOrEqual(0.9);
  });
});
