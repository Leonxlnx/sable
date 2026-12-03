/**
 * A guess (caps made without the CLI's answer) keeps its mark through every copy a provider makes of
 * it (a `commands_changed`, an init's command list, the MCP inventory): a new object outside the mark
 * could later be stored and announced over the cached real list.
 */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { Capabilities } from '../shared/protocol';
import { amended, isGuess, markGuess } from '../server/core/caps-guess';

const caps = (): Capabilities => ({
  models: [{ id: 'opus', name: 'Opus' }], modes: [], commands: [], skills: [], agents: [], mcpServers: [], tools: [], skillTrigger: '/',
  features: { images: false, thinking: false, rewind: false, steer: false, compact: false, fast: false },
});

it('a copy of a guess is a guess, a copy of a real answer is not', () => {
  const guess = markGuess(caps());
  const next = amended(guess, { ...guess, commands: [{ name: 'review', kind: 'command' } as Capabilities['commands'][number]] });
  expect(next).not.toBe(guess);
  expect(isGuess(next)).toBe(true);
  const real = caps();
  expect(isGuess(amended(real, { ...real, commands: [] }))).toBe(false);
});

it('every copy of a chat’s caps in the bridge goes through amended()', () => {
  for (const file of ['server/providers/claude.ts', 'server/providers/codex.ts', 'server/providers/opencode.ts', 'server/app.ts']) {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    // A spread of the runtime's caps handed straight to setCaps would drop the mark.
    expect(src, file).not.toMatch(/setCaps\(\{\s*\.\.\.(this\.)?rt\.caps/);
    expect(src, file).toMatch(/setCaps\(amended\(/);
  }
});
