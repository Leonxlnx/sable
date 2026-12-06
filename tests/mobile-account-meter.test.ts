/**
 * The phone's account meters count what the desktop's footer counts (0.2.53, `usedForModel`): only the
 * windows that hold back the model in use. Another model's full week is not the account's figure, on the
 * Accounts screen or in the sheet that moves a chat (which reads the chat's own model).
 */
import { describe, expect, it, vi } from 'vitest';
import type { Capabilities, ModelInfo, RateLimit } from '@shared/protocol';
import { windowsForModel } from '@shared/limit-windows';
import { accountFigure as usedForModel } from '../src/features/usage/columns';
import { modelInUse } from '../src/features/accounts/model';

vi.mock('@desk/features/connect/plan', async () => await import('../src/features/connect/plan'));
vi.mock('@desk/features/usage/plans', async () => await import('../src/features/usage/plans'));
vi.mock('@desk/features/accounts/model', async () => await import('../src/features/accounts/model'));

const { meterWindow, phoneModelInUse } = await import('../mobile/src/lib/account-order');

const NOW = 1_800_000_000_000;
const H = 3600_000;
const win = (id: string, label: string, percent: number, windowMins = 10_080): RateLimit => ({ id, label, percent, windowMins, resetsAt: NOW + 30 * H }) as RateLimit;
const LIMITS = [win('five_hour', '5-hour limit', 20, 300), win('seven_day', 'Weekly · all models', 35), win('model_deep', 'Weekly · Demo Deep', 100)];
const MODELS = [{ id: 'demo-large', name: 'Demo Large', isDefault: true }, { id: 'demo-deep', name: 'Demo Deep' }] as ModelInfo[];
const used = (l: RateLimit) => l.percent;

describe('the account meter on the phone', () => {
  it('reads only the windows of the model in use, as the desktop footer does', () => {
    const large = modelInUse(undefined, undefined, MODELS);
    expect(large).toEqual({ id: 'demo-large', name: 'Demo Large' });
    expect(meterWindow(LIMITS, large, used)?.id).toBe('seven_day');
    expect(usedForModel(LIMITS, large, NOW)?.limit.id).toBe('seven_day');
    // The model's own week counts for that model.
    const deep = modelInUse('demo-deep', undefined, MODELS);
    expect(meterWindow(LIMITS, deep, used)?.id).toBe('model_deep');
    // Nothing known: the windows of every model count, as on the desktop (account-one-figure.test.ts).
    expect(meterWindow(LIMITS, undefined, used)?.id).toBe('seven_day');
    expect(usedForModel(LIMITS, undefined, NOW)?.limit.id).toBe('seven_day');
    expect(windowsForModel(LIMITS, undefined)).toHaveLength(2);
  });

  it('picks the chat model, else the default for new chats, else the agent default', () => {
    const caps = { 'demo:D:/x': { models: MODELS } as Capabilities };
    expect(phoneModelInUse('demo', undefined, caps)?.id).toBe('demo-large');
    expect(phoneModelInUse('demo', { defaultModels: { demo: 'demo-deep' } } as never, caps)?.id).toBe('demo-deep');
    expect(phoneModelInUse('demo', { defaultModels: { demo: 'demo-deep' } } as never, caps, { model: 'demo-large', models: MODELS })).toEqual({ id: 'demo-large', name: 'Demo Large' });
    expect(phoneModelInUse('claude', undefined, caps)).toBeUndefined();
  });
});
