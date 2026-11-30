import { describe, expect, it } from 'vitest';
import type { AgentInfo, ModelInfo, TimelineItem, ToolItem, WorkflowAgent } from '../shared/protocol';
import { agentModelId, agentModelName, agentModelProvider } from '../src/features/rail/agent-model';
import { STATE_MARK, agentsHeader, doingNow, liveKey, newestWave, overview, progressIndex, readProgress, reportWaits } from '../src/features/rail/agents-model';
import { readFileSync } from 'node:fs';
import { callModel } from '../server/providers/agent-tool';

// Brief D (day 9): the Agents tab says who works, on what model, in what state.

const tool = (id: string, extra: Partial<ToolItem> = {}): ToolItem => ({ id, ts: 0, type: 'tool', name: 'Read', kind: 'read', title: `Read ${id}`, status: 'done', detail: {}, ...extra });
const agent = (id: string, extra: Partial<ToolItem> = {}): ToolItem => tool(id, { name: 'Agent', kind: 'agent', title: `Task ${id}`, detail: { description: `Task ${id}`, subagent: 'Explore' }, ...extra });

const MODELS: ModelInfo[] = [
  { id: 'default', name: 'Default (recommended)', description: 'Opus 5.5 · Most capable' },
  { id: 'opus', name: 'Opus', description: 'Opus 5.5 · Most capable' },
  { id: 'sonnet', name: 'Sonnet', description: 'Sonnet 5 · Everyday tasks' },
  { id: 'haiku', name: 'Haiku', description: 'Haiku 4.5 · Fastest' },
] as ModelInfo[];
const AGENTS: AgentInfo[] = [
  { name: 'Explore', description: 'Read-only search', model: 'haiku' },
  { name: 'general-purpose', description: 'Anything', model: 'inherit' },
] as AgentInfo[];

describe('where a sub-agent row knows its model from', () => {
  it('takes the bridge’s field first, over the definition', () => {
    expect(agentModelId(agent('a', { model: 'claude-sonnet-5-20261001' }), AGENTS)).toBe('claude-sonnet-5-20261001');
  });

  it('reads an old Codex spawned agent’s model from where Codex put it', () => {
    expect(agentModelId(tool('c', { name: 'spawnAgent', kind: 'agent', detail: { subagent: 'gpt-6.2-astra' } }))).toBe('gpt-6.2-astra');
    // Another tool's `subagent` is a kind, never a model.
    expect(agentModelId(agent('x', { detail: { subagent: 'Explore' } }))).toBeUndefined();
  });

  it('gives a workflow the model its agents share, none when they differ', () => {
    const run = (models: (string | undefined)[]) => ({ phases: [], phase: 1, status: 'running' as const, agents: models.map((model, index): WorkflowAgent => ({ index, label: `a${index}`, state: 'done', ...(model ? { model } : {}) })) });
    expect(agentModelId(agent('w', { name: 'Workflow', workflow: run(['demo-large', undefined, 'demo-large']) }))).toBe('demo-large');
    expect(agentModelId(agent('w', { name: 'Workflow', workflow: run(['demo-large', 'demo-fast']) }))).toBeUndefined();
    expect(agentModelId(agent('w', { name: 'Workflow', workflow: run([]) }))).toBeUndefined();
  });

  it('falls back to the agent definition only when it names a model (never inherit)', () => {
    expect(agentModelId(agent('e'), AGENTS)).toBe('haiku');
    expect(agentModelId(agent('g', { detail: { subagent: 'general-purpose' } }), AGENTS)).toBeUndefined();
    expect(agentModelId(agent('n', { detail: { subagent: 'nobody' } }), AGENTS)).toBeUndefined();
  });
});

describe('a row’s model by name, with its version', () => {
  it('names an exact id and an alias through models.ts, never raw', () => {
    expect(agentModelName(agent('a', { model: 'claude-haiku-4-5-20251001' }), MODELS)).toBe('Haiku 4.5');
    expect(agentModelName(agent('a', { model: 'sonnet' }), MODELS)).toBe('Sonnet 5');
    expect(agentModelName(agent('a', { model: 'default' }), MODELS)).toBe('Opus 5.5');
    expect(agentModelName(agent('a', { model: 'gpt-6.2-astra' }))).toBe('GPT-6.2-Astra');
  });

  it('says the family alone while the agent’s list is not known, and nothing when no model is known', () => {
    expect(agentModelName(agent('a', { model: 'opus' }))).toBe('Opus');
    expect(agentModelName(agent('a'))).toBe('');
  });

  it('names a handed-over task by the other agent’s models', () => {
    expect(agentModelProvider(agent('d', { name: 'mcp__sable__delegate_to_codex' }), 'claude')).toBe('codex');
    expect(agentModelProvider(agent('d', { name: 'delegate_to_claude' }), 'codex')).toBe('claude');
    expect(agentModelProvider(agent('k', { check: { turn: 't', agent: 'codex' } }), 'claude')).toBe('codex');
    expect(agentModelProvider(agent('o'), 'claude')).toBe('claude');
  });
});

describe('the bridge keeps a model only when it is one', () => {
  it('takes ids and aliases, refuses inherit, the synthetic stand-in and odd strings', () => {
    expect(callModel(' claude-opus-5-5 ')).toBe('claude-opus-5-5');
    expect(callModel('opus[1m]')).toBe('opus[1m]');
    expect(callModel('inherit')).toBe('');
    expect(callModel('<synthetic>')).toBe('');
    expect(callModel('two words')).toBe('');
    expect(callModel('x'.repeat(81))).toBe('');
    expect(callModel(42)).toBe('');
  });
});

describe('what a working sub-agent does now', () => {
  const kids = (...items: TimelineItem[]) => ({ items: Object.fromEntries(items.map((i) => [i.id, i])), ids: items.map((i) => i.id) });

  it('reads a run of one kind as that run, anything else as its step', () => {
    const r = kids(tool('r1', { detail: { path: '/a.ts' } }), tool('r2', { detail: { path: '/b.ts' } }), tool('r3', { detail: { path: '/c.ts' } }));
    expect(doingNow(r.items, r.ids)).toBe('Reading 3 files');
    const e = kids(tool('e1', { kind: 'edit', title: 'Edit a.ts', detail: { path: '/a.ts' } }), tool('e2', { kind: 'write', title: 'Write b.ts', detail: { path: '/b.ts' } }));
    expect(doingNow(e.items, e.ids)).toBe('Editing 2 files');
    const s = kids(tool('g1', { kind: 'glob', title: 'Find *.ts' }), tool('g2', { kind: 'search', title: 'Search for x' }));
    expect(doingNow(s.items, s.ids)).toBe('Searching the code');
    const b = kids(tool('r1'), tool('b1', { kind: 'bash', title: 'Run the tests' }));
    expect(doingNow(b.items, b.ids)).toBe('Run the tests');
  });

  it('keeps the step’s own title for a single read or the same file read twice', () => {
    const one = kids(tool('b1', { kind: 'bash', title: 'Run it' }), tool('r1', { title: 'Read a.ts', detail: { path: '/a.ts' } }));
    expect(doingNow(one.items, one.ids)).toBe('Read a.ts');
    const twice = kids(tool('r1', { title: 'Read a.ts', detail: { path: '/a.ts' } }), tool('r2', { title: 'Read a.ts', detail: { path: '/a.ts' } }));
    expect(doingNow(twice.items, twice.ids)).toBe('Read a.ts');
  });

  it('says thinking and writing as before, through the progress string', () => {
    const t = kids(tool('r1'), { id: 'th', ts: 0, type: 'thinking', text: '…', streaming: true });
    expect(doingNow(t.items, t.ids)).toBe('Thinking');
    const p = progressIndex();
    const r = kids(tool('r1', { detail: { path: '/a' } }), tool('r2', { detail: { path: '/b' } }));
    expect(readProgress(p(r.items, r.ids))).toEqual({ steps: 2, now: 'Reading 2 files' });
  });
});

describe('the tab’s head answers “is anything working”', () => {
  it('says what works, what waits with a report, and how the newest wave ended', () => {
    expect(agentsHeader({ working: 2, running: 1, pending: 1, done: 12 })).toBe('3 working · 1 report pending · 12 done');
    expect(agentsHeader({ working: 0, running: 0, pending: 2, done: 3, failed: 1 })).toBe('2 reports pending · 1 failed · 3 done');
    expect(agentsHeader({ working: 0, running: 0, serving: 1, done: 4 })).toBe('1 serving · 4 done');
    expect(agentsHeader({ working: 0, running: 0 })).toBe('');
  });

  it('counts the newest wave only, never the chat’s whole life, and a waiting report apart', () => {
    const items: Record<string, TimelineItem> = {
      u1: { id: 'u1', ts: 1, type: 'user', text: 'first' },
      u2: { id: 'u2', ts: 10, type: 'user', text: 'second' },
      a: agent('a', { ts: 2 }),
      b: agent('b', { ts: 3 }),
      c: agent('c', { ts: 11 }),
      d: agent('d', { ts: 12, status: 'error' }),
      e: agent('e', { ts: 13, name: 'mcp__sable__delegate_to_codex', delegateReport: 'pending' }),
      f: agent('f', { ts: 14, status: 'running' }),
    };
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const view = overview(ids, liveKey(items, ids), items, ['u1', 'u2']);
    expect(view.working).toEqual(['f']);
    expect(view.pending).toBe(1);
    expect(newestWave(view)).toEqual({ done: 1, failed: 1 });
    expect(newestWave({ waves: [] })).toEqual({ done: 0, failed: 0 });
  });

  it('marks a report that waits with the hourglass', () => {
    expect(reportWaits(agent('p', { delegateReport: 'pending' }))).toBe(true);
    expect(reportWaits(agent('h', { delegateReport: 'pending', delegateWait: 'budget' }))).toBe(true);
    expect(reportWaits(agent('d', { delegateReport: 'delivered' }))).toBe(false);
    expect(STATE_MARK.pending).toBe('hourglass');
  });
});

describe('the phone reads the same model', () => {
  it('brings nothing of the window with it', () => {
    expect(readFileSync('src/features/rail/agent-model.ts', 'utf8')).not.toMatch(/from '@\//);
  });
});
