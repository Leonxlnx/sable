/**
 * Phone 2.23: "Working now" heads its rows as the desktop's Agents tab does ("3 working · 1 report
 * pending · 2 done", now-model.ts `agentsHeader`, moved there from agents-model.ts so the phone reads the
 * same rule), and a sub-agent's model with its version is named from the same fields (`ToolItem.model`).
 */
import { describe, expect, it, vi } from 'vitest';
import type { TimelineItem, ToolItem } from '@shared/protocol';

vi.mock('@desk/features/rail/now-model', async () => await import('../src/features/rail/now-model'));

const { workHead, workNow } = await import('../mobile/src/lib/work-now');
const desk = await import('../src/features/rail/agents-model');
const now = await import('../src/features/rail/now-model');
const { agentModelName } = await import('../src/features/rail/agent-model');

const T0 = 1_800_000_000_000;
const user = (id: string, text = 'Map the auth errors'): TimelineItem => ({ id, ts: T0, type: 'user', text, state: 'sent' }) as TimelineItem;
const agent = (id: string, p: Partial<ToolItem> = {}): ToolItem =>
  ({ id, ts: T0 + 1, type: 'tool', name: 'Task', kind: 'agent', title: 'Map auth errors', status: 'done', detail: { subagent: 'Explore' }, ...p }) as ToolItem;

function head(list: TimelineItem[]) {
  const items = Object.fromEntries(list.map((it) => [it.id, it]));
  const roots = list.filter((it) => !it.parentId).map((it) => it.id);
  return workHead(items, roots, workNow(items));
}

describe('the head of Working now', () => {
  it('is the desktop’s own function: agents-model re-exports what now-model holds', () => {
    expect(desk.agentsHeader).toBe(now.agentsHeader);
    expect(desk.outcomeOf).toBe(now.outcomeOf);
    expect(desk.startsWave).toBe(now.startsWave);
    expect(desk.reportWaits).toBe(now.reportWaits);
  });

  it('counts what works, reports that wait, and how the newest wave ended', () => {
    expect(
      head([
        user('old', 'Earlier work'),
        agent('a0'),
        user('u'),
        agent('a1', { status: 'running' }),
        agent('a2', { result: { agent: { background: 'running' } } }),
        agent('a3'),
        agent('a4', { status: 'error' }),
        agent('a5', { name: 'mcp__sable__delegate_to_codex', delegateReport: 'pending' }),
      ]),
    ).toBe('2 working · 1 report pending · 1 failed · 1 done');
  });

  it('says nothing when nothing worked since the person’s last message', () => {
    expect(head([user('u'), { id: 't', ts: T0, type: 'text', text: 'Done.' } as TimelineItem])).toBe('');
  });

  it('a wave is the person’s, never a notification’s: agents after a task notification count with the message before it', () => {
    const note = { id: 'n', ts: T0, type: 'user', text: '<task-notification>\n<task-id>x</task-id>\n<status>completed</status>\n</task-notification>', state: 'sent' } as TimelineItem;
    expect(head([user('u'), agent('a1'), note, agent('a2')])).toBe('2 done');
  });
});

describe('a sub-agent’s model on the phone', () => {
  it('names the model with its version from ToolItem.model, and nothing when none is known', () => {
    const models = [{ id: 'demo-deep', name: 'Demo Deep' }, { id: 'demo-fast', name: 'Demo Fast' }] as never;
    expect(agentModelName(agent('a', { model: 'demo-deep' }), models)).toBe('Demo Deep');
    expect(agentModelName(agent('a'), models)).toBe('');
  });
});
