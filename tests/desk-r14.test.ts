/**
 * Desk round 14 (cook/briefs/desk-r14.md): the home chips' one row with the call to sign in, a chat's ground read
 * mirrored about the stage's centre, and Settings › Usage's table keeping its names whole with three model weeks.
 * The waiting band's colour is in tests/ground.test.ts; the limits pane's grid in tests/account-pane-grid.test.ts.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ProviderInfo } from '@shared/protocol';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('the call to sign in is the home chips’ last chip', () => {
  const provider = (over: Partial<ProviderInfo> & { loggedIn?: boolean; checking?: boolean }): ProviderInfo =>
    ({ installed: true, auth: { loggedIn: !!over.loggedIn, checking: !!over.checking }, ...over }) as unknown as ProviderInfo;
  const state = (providers: Record<string, ProviderInfo>, ready = true) => ({ ready, providers }) as never;

  it('names the first agent there is to sign in to, once the agents answered and none is signed in', async () => {
    const { connectAgent } = await import('../src/features/connect/plan');
    // The Demo runs on this computer (`local`): nothing to connect.
    const demo = { installed: true, auth: { loggedIn: true, method: 'local' } } as unknown as ProviderInfo;
    expect(connectAgent(state({ demo, claude: provider({}), codex: provider({}) }), false)).toBe('claude');
    expect(connectAgent(state({ demo, claude: provider({ installed: false }), codex: provider({}) }), false)).toBe('codex');
    // Signed in to one: nothing to call for.
    expect(connectAgent(state({ demo, claude: provider({}), codex: provider({ loggedIn: true }) }), false)).toBeNull();
    // Not known yet: no call that may go a moment later.
    expect(connectAgent(state({ demo, claude: provider({ checking: true }), codex: provider({}) }), false)).toBeNull();
    expect(connectAgent(state({ demo, claude: provider({}), codex: provider({}) }, false), false)).toBeNull();
    // The home agent's own Sign in stands in the row: one call at a time.
    expect(connectAgent(state({ claude: provider({}), codex: provider({}) }), true)).toBeNull();
  });

  it('stands in the row after the folder and the working tree, never beside the agent’s own Sign in', () => {
    const src = read('../src/features/composer/Controls.tsx');
    const row = src.slice(src.indexOf('<div className="home-chips-row">'), src.indexOf('</div>', src.indexOf('<div className="home-chips-row">')));
    const order = ['<AgentMenu', '<SignInChip', '<FolderMenu', '<BranchChip', '<ConnectChip'].map((t) => row.indexOf(t));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(src).toContain('useStore((s) => connectAgent(s, homeSignedOut(s)))');
    // One look with the row's chips: the chip's own class, its height and gap; a line of its own no more.
    expect(src).toContain('className="hc hc-connect"');
    expect(read('../src/features/connect/connect.css')).not.toContain('.connect-banner');
    const css = read('../src/features/composer/composer.css');
    expect(css).toMatch(/@container chips \(max-width: 460px\) \{\s*\.hc-connect-name \{\s*display: none;/);
    // It arrives by opacity alone: nothing beside it moves.
    expect(css).toMatch(/@keyframes hc-connect-in \{\s*from \{\s*opacity: 0;\s*\}\s*\}/);
  });
});

describe('a chat’s ground is one light in both gutters', () => {
  it('reads its pattern mirrored about the stage’s centre', async () => {
    const { mirrorX } = await import('../src/art/field');
    const A = 1.6;
    expect(mirrorX(1.2, A)).toBe(1.2);
    expect(mirrorX(0.4, A)).toBeCloseTo(1.2, 9);
    // On the axis the fold is rounded (round 16, MIRROR_SOFT): level there, no kink.
    expect(mirrorX(0.8, A)).toBeGreaterThan(0.8);
    for (const x of [0, 0.3, 0.79]) expect(mirrorX(x, A)).toBeCloseTo(mirrorX(A - x, A), 9);
  });

  it('shades the two gutters alike, the hollows at both ends of the dock included', async () => {
    const { Field } = await import('../src/art/field');
    const { GROUND_COLUMN, GROUND_UPPER } = await import('../src/art/ground');
    const A = 1.6;
    const H = 900;
    // The column as a chat has it (tests/ground.test.ts), the faint field over the stage, a spot off centre.
    const look = {
      variant: 'streaks',
      palette: 'forest',
      focus: [0.5, 0.5],
      gain: 1.6,
      speed: 0,
      seed: 3.7,
      full: true,
      react: 0,
      upper: GROUND_UPPER,
      column: [GROUND_COLUMN[0] / 2 / H, GROUND_COLUMN[1] / H, GROUND_COLUMN[2], GROUND_COLUMN[3] / H, GROUND_COLUMN[4]],
    } as never;
    const f = new Field(look);
    f.step(look, 0, A);
    const a = new Float32Array(4);
    const b = new Float32Array(4);
    let n = 0;
    for (let x = 0.01; x < 0.79; x += 0.03)
      for (let y = 0.5; y < 1; y += 0.04) {
        f.shade(x, y, a);
        f.shade(A - x, y, b);
        expect(a[3]).toBeCloseTo(b[3], 4);
        if (a[3] > 0) n++;
      }
    expect(n).toBeGreaterThan(0);
  });
});

describe('Settings › Usage keeps every name whole', () => {
  it('gives the cells, not the name, when model weeks are many', async () => {
    const { ulxColumns, ULX_NAME, ULX_CELL_MIN } = await import('../src/features/usage/LimitsTable');
    expect(ulxColumns(3)).toBe(`16px minmax(${ULX_NAME}px, 1fr) repeat(5, minmax(${ULX_CELL_MIN}px, var(--ulx-cell))) 64px 12px`);
    // At the Usage page's narrowest card (624px of row), with five window cells and 10px gaps, the name keeps
    // its floor and each cell keeps a meter beside its figure (34px and 7px of gap).
    const row = 624;
    const fixed = 16 + 64 + 12 + 8 * 10;
    const cells = (row - fixed - ULX_NAME) / 5;
    expect(cells).toBeGreaterThanOrEqual(ULX_CELL_MIN);
    expect(ULX_CELL_MIN - 34 - 7).toBeGreaterThanOrEqual(14);
    // "Backup" at 13px medium is about 49px.
    expect(ULX_NAME).toBeGreaterThan(70);
  });
});

describe('a picture in the Dither style softens its wide upper steps', () => {
  it('takes a step wider than PICTURE_WIDE even shares of the light in two halves and leaves the darker steps as they were', async () => {
    const { pictureStep, IMAGE_LEVELS: lv, PICTURE_WIDE } = await import('../src/art/field');
    const at = (k: number) => (k * k) / (lv * lv);
    for (let k = 0; k < lv; k++) {
      const wide = (2 * k + 1) / (lv * lv) > PICTURE_WIDE / lv;
      for (const f of [0.1, 0.45, 0.55, 0.9]) {
        const m = at(k) + (at(k + 1) - at(k)) * f;
        const [lo, hi] = pictureStep(m, lv);
        // The same mean light: the cell's light lies between the two levels it is dithered between.
        expect(lo).toBeLessThanOrEqual(m + 1e-12);
        expect(hi).toBeGreaterThanOrEqual(m - 1e-12);
        expect(hi - lo).toBeCloseTo(wide ? (at(k + 1) - at(k)) / 2 : at(k + 1) - at(k), 9);
      }
    }
    // At eight levels: the lower five keep their steps (the owner's dark sky), the top three are halved (the moon
    // dithers between 25/64 and 36/64).
    expect(lv).toBe(8);
    expect(pictureStep(0.3, lv)[1] - pictureStep(0.3, lv)[0]).toBeCloseTo(9 / 64, 9);
    const [lo, hi] = pictureStep(0.47, lv);
    expect(hi - lo).toBeCloseTo(11 / 128, 9);
    const [dlo, dhi] = pictureStep(0.1, lv);
    expect(dhi - dlo).toBeCloseTo(5 / 64, 9);
  });

  it('is what the renderer draws', () => {
    const src = readFileSync(new URL('../src/art/field.ts', import.meta.url), 'utf8');
    const branch = src.slice(src.indexOf('const g = Math.sqrt(m) * lv;'), src.indexOf('q = ((n < (m - lo) / (hi - lo) ? hi : lo) * 255) / m;'));
    expect(branch).toContain('if (2 * k0 + 1 > PICTURE_WIDE * lv) {');
    expect(branch).toContain('const mid = (lo + hi) * 0.5;');
  });
});
