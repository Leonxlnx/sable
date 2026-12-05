import { describe, expect, it } from 'vitest';
import { planTitle } from '../src/features/timeline/plan-title';

// A folded plan's row says what the plan is about: its first heading as plain words.
describe('a plan’s title', () => {
  it('is the first heading without its markdown and without a leading "Plan:"', () => {
    expect(planTitle('## Plan: rate-limit `POST /auth/login`\n\n**Goal:** slow down')).toBe('Rate-limit POST /auth/login');
    expect(planTitle('Some words first\n\n# Move expiry into the store')).toBe('Move expiry into the store');
  });

  it('is the first line when the plan has no heading, with a link as its words', () => {
    expect(planTitle('\n\nUse the [session store](https://example.test) for expiry\nmore')).toBe('Use the session store for expiry');
  });

  it('is nothing for an empty plan or one that only says Plan, and is bounded', () => {
    expect(planTitle('')).toBe('');
    expect(planTitle('# Plan')).toBe('');
    expect(planTitle(`# ${'word '.repeat(60)}`).length).toBeLessThanOrEqual(96);
  });
});
