import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The design pass of 2 Dec (brief N4): details that read as cheap, held so they do not come back.
 */

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string) => readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const rule = (css: string, sel: string) => {
  const at = css.indexOf(`\n${sel} {\n`);
  expect(at, sel).toBeGreaterThanOrEqual(0);
  return css.slice(css.indexOf('{', at), css.indexOf('}', at));
};

describe('the side panel keeps one row rhythm', () => {
  const rail = read('src/features/rail/rail.css');
  it('a Changes row with its item hairline is 28 px', () => {
    expect(rule(rail, '.ch-item')).toContain('border: 1px solid transparent;');
    expect(rule(rail, '.ch-row')).toContain('height: calc(var(--rail-row-h) - 2px);');
  });
  it('a task line is 20 px of text, 3 px above and below, and its hairline: 28 px', () => {
    const tk = rule(rail, '.tk-item');
    expect(tk).toContain('line-height: 20px;');
    expect(tk).toContain('padding: 3px 7px;');
    expect(tk).toContain('border: 1px solid transparent;');
  });
});

describe('the limit card holds its height', () => {
  it('the reset question (one line) stands as tall as the limit and its reset time (two)', () => {
    const css = read('src/features/accounts/accounts.css');
    expect(rule(css, '.lim:not([data-done]) .lim-body')).toContain('min-height: calc((var(--t-ui) + var(--t-small)) * 1.45 + 2px);');
    expect(rule(css, '.lim-body')).toContain('justify-content: center;');
  });
});

describe('the live line makes room for a longer title before its words come in', async () => {
  const { roomWait, ROOM_CLEAR_PX, ROOM_GLIDE_EASE, ROOM_GLIDE_MS, ROOM_WAIT_MAX_MS } = await import('../src/features/timeline/live-title');
  const { easeOf } = await import('../src/features/composer/glide-from');
  const ease = easeOf(ROOM_GLIDE_EASE);
  it('waits until the figures cover no more than a few pixels of the new words', () => {
    for (const d of [10, 20, 40, 66]) {
      const t = roomWait(d, ease);
      expect(t).toBeLessThanOrEqual(ROOM_WAIT_MAX_MS);
      if (t < ROOM_WAIT_MAX_MS) expect(d * (1 - ease(t / ROOM_GLIDE_MS))).toBeLessThanOrEqual(ROOM_CLEAR_PX);
    }
    expect(roomWait(3, ease)).toBe(0);
    expect(roomWait(66, ease)).toBeGreaterThan(roomWait(20, ease));
  });
  it('the figures glide without an additive animation', () => {
    expect(read('src/features/timeline/TurnView.tsx')).not.toContain("composite: 'add'");
  });
});

describe('Settings › General shows a default agent even when the saved one is not installed', async () => {
  const { homeAgent } = await import('../src/lib/sign-in');
  it('the control shows the agent home starts on', () => {
    const p = (id: string, installed: boolean) => ({ id, installed, auth: { loggedIn: false } }) as never;
    expect(homeAgent([p('claude', false), p('codex', true), p('demo', true)], { current: 'claude', chosen: true })).toBe('codex');
    expect(homeAgent([p('claude', false), p('demo', true)], { current: 'claude', chosen: true })).toBe('demo');
    const general = read('src/features/settings/General.tsx');
    expect(general).toContain('value={defaultShown}');
    expect(general).toContain('installed.includes(settings.defaultProvider) ? settings.defaultProvider : homeAgent(');
  });
});

describe('the time a turn ended', async () => {
  const { endedParts } = await import('../src/features/timeline/util');
  it('is the time alone today, and carries its day before', () => {
    const now = new Date(2026, 11, 2, 0, 50).getTime();
    expect(endedParts(new Date(2026, 11, 2, 0, 40).getTime(), now)).toEqual({ day: '', time: '00:40' });
    expect(endedParts(new Date(2026, 11, 1, 23, 10).getTime(), now).day).toBe('Yesterday');
    expect(endedParts(new Date(2026, 10, 28, 9, 5).getTime(), now).day).toMatch(/28 Nov/);
  });
});

describe('a limits read the person did not ask for says nothing', () => {
  it('the Usage view reads quietly on open and on its ticker, aloud only for its refresh', () => {
    const src = read('src/features/usage/Limits.tsx');
    expect(src).toContain('readLimitsNow(r.provider, r.account.id, { quiet: !asked })');
    expect(src).toMatch(/refresh: \(\) => run\(true, [^\n]*, true\)/);
    expect(read('src/features/usage/LimitReset.tsx')).toContain('{ quiet: true }');
  });
});

describe('the plans a total counts read naturally', async () => {
  const { planMix } = await import('../src/features/usage/plans');
  it('a list of plans, or one plan with what it counts', () => {
    expect(planMix([{ name: 'Max', count: 2 }])).toBe('2 Max accounts');
    expect(planMix([{ name: 'Pro', count: 1 }])).toBe('1 Pro account');
    expect(planMix([{ name: 'Max', count: 3 }, { name: 'Pro', count: 2 }])).toBe('3 Max, 2 Pro');
    for (const f of ['src/features/usage/LimitsTable.tsx', 'src/features/usage/Overview.tsx']) expect(read(f)).toContain('planMix(');
  });
});
