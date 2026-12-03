import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { NARROW_PX, narrowAt, RAIL_LEAST, STAGE_READS } from '@/lib/narrow';
import { SIDE_DEFAULT_W, SIDE_MAX_W, SIDE_MIN_W, sideRange } from '@/features/sidebar/Resize';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const GAPS = 3 * 8;

// Three columns as app.css draws them: the sidebar, the stage, the panel at `--rail-fit`
// (clamp(300, window - 3 gaps - sidebar - 460, chosen)).
const stageAt = (vw: number, side: number, rail = 396) => {
  const fit = Math.max(RAIL_LEAST, Math.min(vw - GAPS - side - STAGE_READS, rail));
  return vw - GAPS - side - fit;
};

describe('narrowing with the panel open: the order of shedding', () => {
  it('draws the line at the default sidebar where it always was', () => {
    expect(narrowAt(SIDE_DEFAULT_W)).toBe(NARROW_PX);
  });

  it('never leaves the stage under its reading room while three columns stand, at any sidebar width', () => {
    for (let side = SIDE_MIN_W; side <= SIDE_MAX_W; side += 4) {
      // Every window wide enough for three columns: the panel narrows first, the stage keeps 460.
      for (let vw = narrowAt(side); vw <= 1600; vw += 2) expect(stageAt(vw, side)).toBeGreaterThanOrEqual(STAGE_READS);
    }
  });

  it('moves the line with the sidebar: a 400 px sidebar steps aside below 1,192 px, not at 1,060', () => {
    expect(narrowAt(400)).toBe(1192);
    // Before: at 1,100 px the conversation's stage was 376 px beside a 400 px sidebar.
    expect(stageAt(1100, 400)).toBeLessThan(STAGE_READS);
    expect(1100).toBeLessThan(narrowAt(400));
  });

  it("stops the sidebar's drag where the panel would squeeze the stage", () => {
    const vw = 1200;
    const { max } = sideRange(300, vw, true);
    expect(narrowAt(max)).toBeLessThanOrEqual(vw);
    expect(sideRange(300, vw, false).max).toBeGreaterThan(max);
  });

  it('steps the sidebar aside in the frame of the resize, with no transition of its own', () => {
    const app = src('src/app/App.tsx');
    const hook = app.slice(app.indexOf('function useNarrow()'), app.indexOf('function useNarrow()') + 700);
    expect(hook).toMatch(/now !== lastNarrow\) snapSide\(\)/);
    const css = src('src/app/app.css');
    const rule = css.slice(css.indexOf('.app[data-snap] .app-side,'));
    expect(rule.slice(0, rule.indexOf('}'))).toMatch(/\.app\[data-snap\] \.app-side > \.side,\s*\.app\[data-snap\] \.topbar-home \{\s*transition: none;/);
  });
});

describe('the narrow line follows the sidebar’s width', () => {
  it('a saved width moves the line at once, and says so to every reader', async () => {
    const target = new EventTarget();
    const store = new Map<string, string>();
    vi.stubGlobal('window', Object.assign(target, { innerWidth: 1100 }));
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    try {
      const { isNarrow, onNarrowInputs } = await import('@/lib/narrow');
      const { saveSideWidth } = await import('@/features/sidebar/Resize');
      const heard: string[] = [];
      const off = onNarrowInputs((cause) => heard.push(cause));
      saveSideWidth(null);
      expect(isNarrow()).toBe(false); // 1,100 px beside the default 268: three columns fit
      saveSideWidth(400);
      expect(isNarrow()).toBe(true); // the line is 1,192 px now
      window.dispatchEvent(new Event('resize'));
      expect(heard).toEqual(['side', 'side', 'window']);
      off();
      saveSideWidth(null);
      expect(heard).toHaveLength(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('the hook listens through the one subscription and reads again as the panel opens', () => {
    const app = src('src/app/App.tsx');
    const hook = app.slice(app.indexOf('function useNarrow()'), app.indexOf('let lastNarrow'));
    expect(hook).toMatch(/onNarrowInputs\(/);
    expect(hook).toMatch(/\[railOpen\]\)/);
    expect(hook).not.toMatch(/addEventListener\('resize'/);
  });
});
