/**
 * The model menu, as one account's Claude Code reported it: models in no stable order, the chat's
 * model kept under an exact id the list names only through an alias. One order a person would choose
 * (newest generation first, then Fable, Opus, Sonnet, Haiku), the same for any order the agent gives;
 * the chat's model is its listed row, with its levels and its check, never a row apart with none;
 * every name carries its version.
 */
import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '@shared/protocol';
import { findModel, inMenuOrder, modelName, modelNameById, visibleModels } from '@/lib/models';

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
const m = (id: string, name: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({ id, name, picker: true, efforts: [...LEVELS], ...extra });

// The order the owner's account listed them in (trimmed to the names), with the alias at the top.
const ULTRA: ModelInfo[] = [
  m('default', 'Default (recommended)', { description: 'Use the default model (currently Opus 5.5)', resolved: 'claude-opus-5-5', isDefault: true }),
  m('sonnet', 'Sonnet', { resolved: 'claude-sonnet-5-5' }),
  m('haiku', 'Haiku', { resolved: 'claude-haiku-5-5', efforts: undefined }),
  m('claude-fable-5-1', 'Fable 5.1'),
  m('claude-haiku-4-5-20251001', 'Haiku 4.5', { efforts: undefined }),
  m('claude-sonnet-5', 'Sonnet 5'),
  m('claude-opus-5', 'Opus 5'),
  m('claude-fable-5', 'Fable 5'),
  m('claude-opus-4-8', 'Opus 4.8'),
  m('claude-opus-4-7', 'Opus 4.7'),
  m('claude-opus-4-6', 'Opus 4.6'),
  m('claude-sonnet-4-6', 'Sonnet 4.6'),
];
const names = (list: ModelInfo[], all = list) => list.map((x) => modelName(x, all));
const shuffle = <T,>(a: T[], seed: number) => {
  const out = [...a];
  for (let i = out.length - 1; i > 0; i--) {
    seed = (seed * 9301 + 49297) % 233280;
    const j = Math.floor((seed / 233280) * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};
const ORDER = ['Fable 5.1', 'Fable 5', 'Opus 5.5', 'Opus 5', 'Sonnet 5.5', 'Sonnet 5', 'Haiku 5.5', 'Opus 4.8', 'Opus 4.7', 'Opus 4.6', 'Sonnet 4.6', 'Haiku 4.5'];

describe('the model menu has one order', () => {
  it('newest generation first, then Fable, Opus, Sonnet, Haiku, the newest of a family first', () => {
    expect(names(visibleModels('claude', ULTRA, undefined, 'default'), ULTRA)).toEqual(ORDER);
  });

  it('the same whatever order the agent reports, in any account, after any refresh', () => {
    for (const seed of [1, 7, 42, 99, 1234]) {
      const list = shuffle(ULTRA, seed);
      expect(names(visibleModels('claude', list, undefined, 'default'), list)).toEqual(ORDER);
    }
  });

  it("other agents' models keep their own order, after the known families", () => {
    const codex: ModelInfo[] = [m('gpt-6.1-sol', 'GPT-6.1-Sol'), m('gpt-6-astra', 'GPT-6-Astra'), m('gpt-6-luna', 'GPT-6-Luna')];
    expect(inMenuOrder(codex).map((x) => x.id)).toEqual(['gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-luna']);
    const demo: ModelInfo[] = [m('large', 'Demo Large'), m('fast', 'Demo Fast')];
    expect(inMenuOrder(demo).map((x) => x.id)).toEqual(['large', 'fast']);
  });
});

describe("the chat's model is its listed row", () => {
  it('a model kept under its exact id is the alias row that runs it, with its levels and no row apart', () => {
    for (const id of ['claude-opus-5-5', 'claude-opus-5-5-20261101']) {
      const row = findModel(ULTRA, id);
      expect(row?.id).toBe('default');
      expect(row?.efforts).toEqual([...LEVELS]);
      const shown = visibleModels('claude', ULTRA, undefined, id);
      expect(names(shown, ULTRA).filter((n) => n === 'Opus 5.5')).toHaveLength(1);
      expect(shown.some((x) => x.id === id)).toBe(false);
    }
  });

  it('without `resolved`, a dated id or a [1m] id finds the row of the same versioned name', () => {
    const plain = ULTRA.map(({ resolved: _r, ...x }) => (x.id === 'sonnet' ? { ...x, description: 'Sonnet 5.5 · Efficient for routine tasks' } : x));
    expect(findModel(plain, 'claude-sonnet-5-5-20261101')?.id).toBe('sonnet');
    expect(findModel(plain, 'claude-opus-5[1m]')?.id).toBe('claude-opus-5');
    const both = [...plain, m('claude-opus-5[1m]', 'Opus 5 (1M context)', { description: 'Opus 5 · for long sessions' })];
    expect(findModel(both, 'claude-opus-5[1m]')?.id).toBe('claude-opus-5[1m]');
  });

  it("'default' and family ids resolve; an unknown model stays the saved stand-in", () => {
    expect(findModel(ULTRA.slice(1), 'default')).toBeUndefined();
    expect(findModel([m('x', 'Opus 5.5', { isDefault: true })], 'default')?.id).toBe('x');
    expect(findModel(ULTRA, 'claude-mythic-9')).toBeUndefined();
    const shown = visibleModels('claude', ULTRA, undefined, 'claude-mythic-9');
    expect(shown.at(-1)?.id).toBe('claude-mythic-9');
  });
});

describe('every name carries its version', () => {
  it('an alias row named by its family reads as the model it runs', () => {
    expect(modelName(ULTRA[1], ULTRA)).toBe('Sonnet 5.5');
    expect(modelName(ULTRA[0], ULTRA)).toBe('Opus 5.5');
    // With `resolved`, the family's newest listed version is not taken for the alias: Opus 5 is listed, the alias runs 5.5.
    const list = [m('opus', 'Opus', { resolved: 'claude-opus-5-5' }), m('claude-opus-5', 'Opus 5')];
    expect(modelName(list[0], list)).toBe('Opus 5.5');
    expect(modelNameById('opus', list)).toBe('Opus 5.5');
  });

  it("a variant keeps its own name, never its base model's", () => {
    const list = [m('opus', 'Opus', { resolved: 'claude-opus-5-5' }), m('opus[1m]', 'Opus (1M context)', { resolved: 'claude-opus-5-5[1m]' })];
    expect(names(list)).toEqual(['Opus 5.5', 'Opus (1M context)']);
    // It stands beside its base model, wherever the agent put it.
    const mixed = [list[1]!, m('claude-sonnet-5', 'Sonnet 5'), list[0]!];
    expect(visibleModels('claude', mixed, undefined).map((x) => x.id)).toEqual(['opus[1m]', 'opus', 'claude-sonnet-5']);
  });

  it('one row per name: an alias and the exact model it runs are listed once', () => {
    const list = [m('opus', 'Opus', { resolved: 'claude-opus-5-5' }), m('claude-opus-5-5', 'Opus 5.5'), m('claude-sonnet-5', 'Sonnet 5')];
    expect(names(visibleModels('claude', list, undefined), list)).toEqual(['Opus 5.5', 'Sonnet 5']);
    // The model in use keeps its own row.
    expect(visibleModels('claude', list, undefined, 'claude-opus-5-5').map((x) => x.id)).toEqual(['claude-opus-5-5', 'claude-sonnet-5']);
  });
});
