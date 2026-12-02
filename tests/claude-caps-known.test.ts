/**
 * What Claude Code's model list gives the menu, through the bridge with a fake CLI (the probe is
 * replaced; nothing is started): a row's levels also when it lists them without `supportsEffort`, the
 * exact model an alias runs (`resolvedModel`), and a probe that fails after a real answer never
 * replaces that answer with the family-only fallback ("Opus" with no version, a chat's model with no
 * row and no levels): neither in the provider, nor in the bridge's cache, nor in a chat's caps.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BridgeEvent, Capabilities } from '@shared/protocol';
import { App } from '../server/app';
import { ClaudeProvider, FALLBACK_MODELS } from '../server/providers/claude';
import { isGuess } from '../server/core/caps-guess';

const sdk = vi.hoisted(() => vi.fn());
vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({ ...(await original<object>()), query: sdk }));

let dir: string;
const apps: App[] = [];
beforeEach(() => {
  dir = mkdtempSync(path.join(process.env.TEMP!, 'caps-known-'));
  vi.stubEnv('SABLE_CLAUDE_BIN', path.join(dir, 'no-claude'));
  sdk.mockReset();
});
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

// The rows as the CLI's initialization answer has them (trimmed).
const INIT = {
  models: [
    { value: 'default', displayName: 'Default (recommended)', description: 'Use the default model (currently Opus 5.5)', resolvedModel: 'claude-opus-5-5', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] },
    // Levels listed without the flag: a model with levels keeps them.
    { value: 'claude-opus-5', displayName: 'Opus 5', description: 'Opus 5', supportedEffortLevels: ['low', 'medium', 'high', 'xhigh'] },
    { value: 'sonnet', displayName: 'Sonnet', description: '', resolvedModel: 'claude-sonnet-5-5', supportsEffort: true },
    { value: 'haiku', displayName: 'Haiku', description: 'Haiku 5.5 · Fastest' },
  ],
  commands: [],
  agents: [],
};

function start() {
  const events: BridgeEvent[] = [];
  let provider!: ClaudeProvider;
  let probes = 0;
  let failing = false;
  const app = new App({
    home: dir,
    userHome: dir,
    quiet: true,
    refreshDelays: { caps: 60_000 },
    providers: [
      (ctx) => {
        provider = new ClaudeProvider(ctx);
        Object.assign(provider, {
          cli: async () => ({ code: 0, stdout: '9.9.9' }),
          probe: async () => {
            probes++;
            if (failing) throw new Error('capabilities probe timed out');
            return provider.buildCaps(INIT, []);
          },
        });
        return provider;
      },
    ],
  });
  apps.push(app);
  app.subscribe((e) => events.push(e));
  return { app, events, provider: () => provider, probes: () => probes, fail: () => { failing = true; } };
}

it("reads every model's levels and the model an alias runs", () => {
  const { provider } = start();
  const caps = provider().buildCaps(INIT, []);
  const by = (id: string) => caps.models.find((m) => m.id === id)!;
  expect(by('default')).toMatchObject({ resolved: 'claude-opus-5-5', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] });
  expect(by('claude-opus-5').efforts).toEqual(['low', 'medium', 'high', 'xhigh']);
  expect(by('claude-opus-5').resolved).toBeUndefined();
  expect(by('sonnet')).toMatchObject({ resolved: 'claude-sonnet-5-5', efforts: ['low', 'medium', 'high'] });
  expect(by('haiku').efforts).toBeUndefined();
  expect(isGuess(caps)).toBe(false);
});

it('a probe that fails after a real answer keeps that answer everywhere', async () => {
  const { app, events, provider, probes, fail } = start();
  const cwd = dir;
  const first = await app.call('provider.caps', { provider: 'claude', cwd });
  expect(first.models.map((m) => m.id)).toEqual(['default', 'claude-opus-5', 'sonnet', 'haiku']);
  expect(probes()).toBe(1);

  fail();
  // The provider's own stand-in now lists what the CLI said, not the families.
  const stand = provider().buildCaps(undefined, []);
  expect(isGuess(stand)).toBe(true);
  expect(stand.models.map((m) => m.id)).toEqual(first.models.map((m) => m.id));

  // A fresh provider (Sable started again): its stand-in is the fallback, and the bridge serves the
  // last real answer from its cache in its place, storing and announcing nothing.
  Object.assign(provider(), { knownModels: undefined });
  (provider() as unknown as { capsCache: Map<string, unknown> }).capsCache.clear();
  const before = events.filter((e) => e.type === 'caps.updated').length;
  const again: Capabilities = await app.call('provider.caps', { provider: 'claude', cwd, refresh: true });
  expect(probes()).toBe(2);
  expect(again.models).not.toBe(FALLBACK_MODELS);
  expect(again.models.map((m) => m.id)).toEqual(first.models.map((m) => m.id));
  expect(again.models.find((m) => m.id === 'default')?.efforts).toHaveLength(5);
  expect(events.filter((e) => e.type === 'caps.updated').length).toBe(before);
  // The cache still holds the real answer for the next start.
  const cached = await app.call('provider.caps', { provider: 'claude', cwd });
  expect(cached.models.map((m) => m.name)).toContain('Default (recommended)');
});

it('with nothing known yet, the fallback still answers (the first start of an account)', async () => {
  const { app, fail } = start();
  fail();
  const caps = await app.call('provider.caps', { provider: 'claude', cwd: dir });
  expect(caps.models).toBe(FALLBACK_MODELS);
});
