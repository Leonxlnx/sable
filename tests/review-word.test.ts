import { describe, expect, it } from 'vitest';
import { hasReview, reviewFigure, reviewLabel, reviewWords } from '../src/features/session/review-word';

describe('files to review, said without a vague word', () => {
  it('a counted look is its figure', () => {
    expect(reviewFigure(3, false)).toBe('3');
    expect(reviewWords(3, undefined)).toBe('3 to review');
    expect(reviewLabel(1, false)).toBe('1 file to review');
    expect(hasReview(0, false)).toBe(false);
    expect(reviewFigure(0, false)).toBe('');
  });

  it('a look that stopped at its budget is a floor, never "many"', () => {
    expect(reviewFigure(12, true)).toBe('12+');
    expect(reviewWords(12, true)).toBe('12+ to review');
    expect(reviewLabel(12, true)).toBe('At least 12 files to review');
  });

  it('a look that stopped before it counted shows no figure', () => {
    expect(hasReview(undefined, true)).toBe(true);
    expect(reviewFigure(undefined, true)).toBe('');
    expect(reviewWords(0, true)).toBe('Files to review');
    for (const s of [reviewFigure(0, true), reviewWords(0, true), reviewLabel(0, true)]) expect(s.toLowerCase()).not.toContain('many');
  });
});
