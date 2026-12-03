/**
 * A chat on a `[1m]` or dated id is found as the listed row of the same model (its levels, its
 * check), but a pick is compared with the exact id the chat runs: clicking the row it is shown as
 * switches to that row, and the bar names the variant, never plain "Opus 5.5" for a [1m] id.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Capabilities, ModelInfo, SessionMeta } from '../shared/protocol';
import { chosenName, findModel } from '../src/lib/models';
import { useChoice, type Choice } from '../src/features/composer/choice';
import { useStore } from '../src/state/store';

const { setModel, setEffort } = vi.hoisted(() => ({ setModel: vi.fn(() => Promise.resolve()), setEffort: vi.fn(() => Promise.resolve()) }));
vi.mock('react', async (load) => ({ ...await load<typeof import('react')>(), useEffect: () => undefined }));
vi.mock('../src/state/actions', async (load) => ({ ...await load<typeof import('../src/state/actions')>(), setModel, setEffort }));
vi.mock('../src/state/store', async (load) => {
  const actual = await load<typeof import('../src/state/store')>();
  return { ...actual, ensureProviderCaps: vi.fn(), useStore: Object.assign(
    (select: (s: ReturnType<typeof actual.useStore.getState>) => unknown) => select(actual.useStore.getState()), actual.useStore) };
});


const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
const row = (id: string, name: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({ id, name, picker: true, efforts: [...LEVELS], defaultEffort: 'high', ...extra });
// An account that lists no [1m] variant: the chat's [1m] id from another account stands as the plain row.
const MODELS: ModelInfo[] = [row('claude-opus-5-5', 'Opus 5.5'), row('claude-sonnet-5-5', 'Sonnet 5.5')];
const caps: Capabilities = {
  models: MODELS, modes: [], commands: [], skills: [], agents: [], mcpServers: [], tools: [], skillTrigger: '/',
  features: { images: false, thinking: false, rewind: false, steer: false, compact: false, fast: false, ultracode: false },
};

function choiceFor(model: string): Choice {
  useStore.setState({
    sessions: { chat: { id: 'chat', cwd: 'D:/project', provider: 'claude', model, effort: 'high', mode: 'default' } as SessionMeta },
    data: { chat: { caps } } as never,
  });
  let out: Choice | undefined;
  function Probe() {
    out = useChoice('chat');
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  return out!;
}

beforeEach(() => {
  setModel.mockClear();
  setEffort.mockClear();
});

describe('a [1m] chat shown on its plain row', () => {
  it('stands as the plain row with its levels, named with its variant', () => {
    const c = choiceFor('claude-opus-5-5[1m]');
    expect(c.modelId).toBe('claude-opus-5-5');
    expect(c.chosenId).toBe('claude-opus-5-5[1m]');
    expect(c.model?.efforts).toEqual([...LEVELS]);
    expect(c.modelLabel).toBe('Opus 5.5 (1M context)');
  });

  it('switches to the plain row when that row is clicked', () => {
    choiceFor('claude-opus-5-5[1m]').pickModel('claude-opus-5-5');
    expect(setModel).toHaveBeenCalledWith('chat', 'claude-opus-5-5');
  });

  it('a pick of the exact id in use writes nothing', () => {
    choiceFor('claude-opus-5-5').pickModel('claude-opus-5-5');
    expect(setModel).not.toHaveBeenCalled();
    expect(choiceFor('claude-opus-5-5').modelLabel).toBe('Opus 5.5');
  });

  it('a dated id switches to its row too, and keeps the plain name', () => {
    const c = choiceFor('claude-opus-5-5-20261101');
    expect(c.modelLabel).toBe('Opus 5.5');
    c.pickModel('claude-opus-5-5');
    expect(setModel).toHaveBeenCalledWith('chat', 'claude-opus-5-5');
  });
});

describe('chosenName', () => {
  it('names the variant only when the row is another one', () => {
    const both = [...MODELS, row('claude-opus-5-5[1m]', 'Opus (1M context)')];
    expect(chosenName('claude-opus-5-5[1m]', findModel(both, 'claude-opus-5-5[1m]'), both)).toBe('Opus (1M context)');
    expect(chosenName('claude-opus-5-5[1m]', findModel(MODELS, 'claude-opus-5-5[1m]'), MODELS)).toBe('Opus 5.5 (1M context)');
    // An id no row stands for: its readable name, with the variant.
    expect(chosenName('claude-mythic-9[1m]', undefined, MODELS)).toBe('Mythic 9 (1M context)');
    expect(chosenName(undefined, undefined, MODELS)).toBeUndefined();
  });
});
