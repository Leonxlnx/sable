/**
 * A model's name always carries its version once it is known: "Opus 5.5", never "Opus". Where only
 * the family is known (an alias id the list does not hold, a listed alias that names no version, a
 * sub-agent's `model: 'opus'`) the newest model of that family the agent lists names it; while the
 * agent has not answered yet the family stands alone and the same call answers in full once it has.
 */
import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '@shared/protocol';
import { modelName, modelNameById } from '@/lib/models';

const claude: ModelInfo[] = [
  { id: 'default', name: 'Default (recommended)', description: 'Use the default model (currently Opus 5.5)', isDefault: true },
  { id: 'claude-opus-5-5', name: 'Opus 5.5', description: 'Opus 5.5 · Most capable' },
  { id: 'claude-opus-5-1', name: 'Opus 5.1' },
  { id: 'claude-fable-5-2', name: 'Fable', description: 'Fable 5.2 · Fast' },
  { id: 'sonnet', name: 'Sonnet', description: 'For everyday tasks' },
  { id: 'claude-sonnet-5', name: 'Sonnet 5' },
];

describe('model names carry their version', () => {
  it('an alias id the list does not hold reads as the newest of its family', () => {
    expect(modelNameById('opus', claude)).toBe('Opus 5.5');
    expect(modelNameById('fable', claude)).toBe('Fable 5.2');
    expect(modelNameById('opus[1m]', claude)).toBe('Opus 5.5');
  });

  it('a listed alias that names no version reads as the newest of its family', () => {
    expect(modelNameById('sonnet', claude)).toBe('Sonnet 5');
    expect(modelName(claude[4], claude)).toBe('Sonnet 5');
  });

  it('versioned names and aliases that say their model are unchanged', () => {
    expect(modelNameById('default', claude)).toBe('Opus 5.5');
    expect(modelNameById('claude-opus-5-1', claude)).toBe('Opus 5.1');
    expect(modelNameById('claude-fable-5-2', claude)).toBe('Fable 5.2');
    expect(modelNameById('claude-opus-5-5-20261101', undefined)).toBe('Opus 5.5');
  });

  it("'default' not in the list reads as the model the list marks as its default", () => {
    const list: ModelInfo[] = [{ id: 'claude-opus-5-5', name: 'Opus 5.5', isDefault: true }];
    expect(modelNameById('default', list)).toBe('Opus 5.5');
  });

  it('while the agent has not answered, the family stands alone; the same call answers in full once it has', () => {
    expect(modelNameById('opus', undefined)).toBe('Opus');
    expect(modelNameById('opus', [])).toBe('Opus');
    expect(modelNameById('opus', claude)).toBe('Opus 5.5');
  });

  it('a family the list does not know stays as it is, and other agents are untouched', () => {
    expect(modelNameById('haiku', claude)).toBe('Haiku');
    const codex: ModelInfo[] = [{ id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol' }];
    expect(modelNameById('gpt-6.1-sol', codex)).toBe('GPT-6.1 Sol');
    const opencode: ModelInfo[] = [{ id: 'big-pickle', name: 'Big Pickle' }];
    expect(modelName(opencode[0], opencode)).toBe('Big Pickle');
  });
});
