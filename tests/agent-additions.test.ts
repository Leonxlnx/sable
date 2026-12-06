/**
 * What Sable adds to every request of a chat's agent, and that it never changes by itself.
 *
 * Tools and the system prompt stand at the very start of each request: the provider's prompt cache
 * holds only while that start is byte for byte what it was. An addition that changed between two
 * starts of a chat's process (a date, a reordered list, a tool that comes and goes) would make the
 * next message read the whole conversation again at the full price. So: the appended prompt and
 * the tool definitions are the same bytes on another day and for another chat of the same choice,
 * and their size has a budget (about four characters a token).
 */
import { appendFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type ProviderId } from '@shared/protocol';
import { ClaudeProvider } from '../server/providers/claude';
import { CodexProvider } from '../server/providers/codex';
import type { ProviderContext } from '../server/providers/types';
import { resetPinnedProfiles } from '../server/core/pinned-prompt';

const PROFILE = 'About the user, from their profile in Sable.\n<user_profile>\n- Writes in English\n</user_profile>';

function ctx(settings: Partial<AppSettings> = {}, others: ProviderId[] = ['claude', 'codex']): ProviderContext {
  return {
    emit: () => {},
    log: () => {},
    settings: () => ({ ...DEFAULT_SETTINGS, ...settings }),
    otherAgents: () => others,
    runAgent: async () => ({ ok: true, text: '' }),
    trackWork: () => ({ ok: true, text: '' }),
    usageLimits: async () => ({ ok: true, text: '' }),
    // Sable's own tools (self-tool.ts): every chat of the app has them, so they count in the budget.
    selfControl: async () => ({ ok: true, text: '' }),
    profile: () => ({ enabled: () => true, prompt: () => PROFILE, remember: () => ({ ok: true, text: '' }) }),
  } as unknown as ProviderContext;
}

const meta = { id: 'chat-1', cwd: process.cwd(), model: '', mode: 'default' };

type Listed = { name: string; description?: string; inputSchema?: unknown; _meta?: unknown; annotations?: unknown };
type Server = { instance: { server: { _requestHandlers: Map<string, (req: unknown, extra: unknown) => Promise<{ tools: Listed[] }>> } } };

/** The tool definitions as the CLI is given them (the in-process server's own `tools/list`). */
async function claudeTools(p: ClaudeProvider, m: Parameters<ClaudeProvider['agentOptions']>[0] = meta) {
  const opts = p.agentOptions(m, {});
  const server = opts.mcpServers?.sable as unknown as Server | undefined;
  const list = server ? await server.instance.server._requestHandlers.get('tools/list')!({ method: 'tools/list', params: {} }, {}) : { tools: [] };
  const append = typeof opts.systemPrompt === 'object' && !Array.isArray(opts.systemPrompt) && 'append' in opts.systemPrompt ? (opts.systemPrompt.append ?? '') : '';
  return { opts, tools: list.tools, append };
}

const loaded = (t: Listed) => !!(t._meta as Record<string, unknown> | undefined)?.['anthropic/alwaysLoad'];
const size = (tools: Listed[]) => tools.reduce((n, t) => n + JSON.stringify({ name: t.name, description: t.description, input_schema: t.inputSchema }).length, 0);

/** The measured sizes, for a report (`ADDITIONS_OUT=<file>`). */
const note = (line: string) => process.env.ADDITIONS_OUT && appendFileSync(process.env.ADDITIONS_OUT, line + '\n');

afterEach(() => {
  vi.useRealTimers();
});

describe('what Sable adds to a Claude Code chat', () => {
  it('is the same bytes on another day and in another process', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T09:00:00'));
    const a = await claudeTools(new ClaudeProvider(ctx()));
    vi.setSystemTime(new Date('2026-12-03T23:59:00'));
    const b = await claudeTools(new ClaudeProvider(ctx()));
    expect(b.append).toBe(a.append);
    expect(JSON.stringify(b.tools)).toBe(JSON.stringify(a.tools));
    expect(b.opts.allowedTools).toEqual(a.opts.allowedTools);
    // Nothing in it reads like a moment in time.
    expect(a.append).not.toMatch(/\b20\d\d-\d\d-\d\d\b|\b\d{1,2}:\d\d\b/);
    expect(JSON.stringify(a.tools)).not.toMatch(/\b20\d\d-\d\d-\d\d\b/);
  });

  it('lists the delegate tools in one order, whatever order the agents are known in', async () => {
    const a = await claudeTools(new ClaudeProvider(ctx({}, ['claude', 'codex'])));
    const b = await claudeTools(new ClaudeProvider(ctx({}, ['codex', 'claude'])));
    expect(b.tools.map((t) => t.name)).toEqual(a.tools.map((t) => t.name));
    expect(b.opts.allowedTools).toEqual(a.opts.allowedTools);
  });

  it('stays within its budget', async () => {
    const { append, tools } = await claudeTools(new ClaudeProvider(ctx()));
    const always = tools.filter(loaded);
    const later = tools.filter((t) => !loaded(t));
    note(`[additions] claude: prompt ${append.length} chars (profile ${PROFILE.length}), tools in every request ${always.length} = ${size(always)} chars, deferred ${later.length} = ${size(later)} chars`);
    // About 4 characters a token: the appended prompt under 900 tokens without the profile, the
    // tools that ride in every request under 3,500.
    expect(append.length - PROFILE.length).toBeLessThan(3_600);
    expect(size(always)).toBeLessThan(14_000);
    // The tools that work a page or a device wait behind the agent's tool search.
    expect(later.length).toBeGreaterThan(8);
  });

  it('asks for no follow-up suggestion where nobody reads one', async () => {
    const p = new ClaudeProvider(ctx());
    expect((await claudeTools(p)).opts.promptSuggestions).toBe(true);
    // A delegated child and a read-only turn check have no composer.
    expect((await claudeTools(p, { ...meta, id: 'sub-1' })).opts.promptSuggestions).toBe(false);
    expect((await claudeTools(p, { ...meta, options: { readOnly: true } })).opts.promptSuggestions).toBe(false);
  });
});

describe('what Sable adds to a Codex chat', () => {
  it('is the same bytes on another day, within its budget', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T09:00:00'));
    const a = new CodexProvider(ctx()).dynamicTools(meta) ?? [];
    vi.setSystemTime(new Date('2026-12-03T23:59:00'));
    const b = new CodexProvider(ctx({}, ['codex', 'claude'])).dynamicTools(meta) ?? [];
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    const deferred = JSON.stringify(a.filter((t) => t.type === 'namespace')).length;
    const always = JSON.stringify(a.filter((t) => t.type !== 'namespace')).length;
    note(`[additions] codex: tools in every request ${always} chars, deferred ${deferred} chars`);
    expect(always).toBeLessThan(14_000);
  });
});

describe('the profile a conversation began with', () => {
  /** A profile an agent of any chat may add a fact to meanwhile. */
  function live() {
    const box = { text: PROFILE, on: true };
    const c = { ...ctx(), profile: () => ({ enabled: () => box.on, prompt: () => (box.on ? box.text : ''), remember: () => ({ ok: true, text: '' }) }) } as unknown as ProviderContext;
    return { box, c };
  }
  const added = PROFILE.replace('</user_profile>', '- Uses pnpm\n</user_profile>');

  afterEach(() => resetPinnedProfiles());

  it('stays the same bytes for that conversation when a fact is learned meanwhile (Claude Code)', async () => {
    const { box, c } = live();
    const p = new ClaudeProvider(c);
    const first = (await claudeTools(p, { ...meta, id: 'chat-p' })).append;
    // Its first turn named the conversation; another chat's agent learns a fact.
    const resumed = { ...meta, id: 'chat-p', providerSessionId: 'conv-1' };
    box.text = added;
    expect((await claudeTools(p, resumed)).append).toBe(first);
    // A new chat, and a new conversation of the same chat, take the profile as it is now.
    expect((await claudeTools(p, { ...meta, id: 'chat-q' })).append).toContain('Uses pnpm');
    expect((await claudeTools(p, { ...resumed, providerSessionId: 'conv-2' })).append).toContain('Uses pnpm');
    // Turned off, it goes at once.
    box.on = false;
    expect((await claudeTools(p, { ...resumed, providerSessionId: 'conv-2' })).append).not.toContain('user_profile');
  });

  it('stays the same bytes for that conversation in Codex developer instructions', async () => {
    const { box, c } = live();
    const p = new CodexProvider(c);
    (p as unknown as { client: () => Promise<unknown> }).client = async () => ({ request: async () => ({ config: {} }) });
    const first = await p.developerInstructions(process.cwd(), { id: 'chat-c', providerSessionId: 'thread-1' });
    box.text = added;
    expect(await p.developerInstructions(process.cwd(), { id: 'chat-c', providerSessionId: 'thread-1' })).toBe(first);
    expect(await p.developerInstructions(process.cwd(), { id: 'chat-d' })).toContain('Uses pnpm');
  });
});
