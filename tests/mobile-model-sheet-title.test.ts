/**
 * Phone 2.32, from the emulator smoke of 2.31 (3 Dec): a chat on a `[1m]` id the account lists only as
 * its plain row. The bar said "Opus 5.5 (1M context) · High" (desktop 0.2.63, `chosenName`), and the
 * model sheet it opens was titled plain "Opus 5.5 · High". Now the sheet's title is the bar's own name.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '@shared/protocol';
import { sheetModelName } from '../mobile/src/lib/chat-rules';
import { chosenName, findModel, modelName, visibleModels } from '../src/lib/models';

const LV = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
const row = (id: string, name: string): ModelInfo => ({ id, name, picker: true, efforts: [...LV], defaultEffort: 'high' });
const MODELS = [row('claude-sonnet-5-5', 'Sonnet 5.5'), row('claude-fable-5-2', 'Fable 5.2'), row('claude-opus-5-5', 'Opus 5.5')];

/** What Composer.tsx hands the sheet for a chat on `id`. */
function sheetFor(id: string) {
  const model = findModel(MODELS, id);
  const rows = visibleModels('claude', MODELS, undefined, id).map((m) => ({ id: m.id, name: modelName(m, MODELS) ?? m.name }));
  const bar = chosenName(id, model, MODELS);
  return { bar, rows, checked: model?.id ?? id };
}

describe('the model sheet names the model in use as the bar does', () => {
  it('says the variant a [1m] chat runs, while its plain row stays the checked one', () => {
    const s = sheetFor('claude-opus-5-5[1m]');
    expect(s.bar).toBe('Opus 5.5 (1M context)');
    expect(s.checked).toBe('claude-opus-5-5');
    expect(sheetModelName(s.bar, s.rows, s.checked)).toBe('Opus 5.5 (1M context)');
    // The rows keep the 0.2.59 order: newest generation, Fable, Opus, Sonnet.
    expect(s.rows.map((r) => r.name)).toEqual(['Fable 5.2', 'Opus 5.5', 'Sonnet 5.5']);
  });

  it('names a dated id by its row, with no variant words', () => {
    const s = sheetFor('claude-sonnet-5-5-20261015');
    expect(sheetModelName(s.bar, s.rows, s.checked)).toBe('Sonnet 5.5');
  });

  it('falls back to the checked row when the bar has no name (home, before caps)', () => {
    expect(sheetModelName(undefined, [{ id: 'a', name: 'Opus 5.5' }], 'a')).toBe('Opus 5.5');
    expect(sheetModelName(undefined, [], 'a')).toBeUndefined();
  });

  it('is wired: the composer passes the bar name and the sheet reads it', () => {
    const composer = readFileSync('mobile/src/screens/Composer.tsx', 'utf8');
    const setup = readFileSync('mobile/src/screens/Setup.tsx', 'utf8');
    expect(composer).toContain('modelName: modelLabel');
    expect(setup).toContain('const name = sheetModelName(s.modelName, s.models, s.model);');
    // 2.35: the sheet has no head; the row in use reads as the bar names the model.
    expect(setup).toContain('{m.id === s.model ? (name ?? m.name) : m.name}');
  });
});
