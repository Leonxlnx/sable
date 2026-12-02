import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Under an answer one row of one kind: "Try again" after a failed turn is a bare chip of that row
 * (as Preview, Before / after and "Check with Codex"), its words saying the act, never a filled button.
 */
const root = fileURLToPath(new URL('..', import.meta.url));
const turn = readFileSync(path.join(root, 'src/features/timeline/Turn.tsx'), 'utf8').replace(/\r\n/g, '\n');

describe('Try again under a failed turn', () => {
  const at = turn.indexOf('{retryShown && (');
  const button = turn.slice(at, turn.indexOf('</button>', at));
  it('is a bare chip of the row with its words', () => {
    expect(at).toBeGreaterThan(0);
    expect(button).toContain('className="preview-btn turn-retry"');
    expect(button).toContain('<span className="preview-name">Try again</span>');
    expect(button).toContain('className="preview-icon"');
    expect(button).not.toMatch(/className="btn\b/);
  });
});
