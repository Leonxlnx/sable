/**
 * Phone 2.24: Working now's Stop. Each row's act stands in a column of its own (it stood over the row's
 * time and model at 412 px), as wide as "Stop now" in both states, so asking moves nothing; the model
 * moved to the end of the row's second line. "Stop all" stands in the head while more than one piece of
 * work Sable can stop works (`stoppable`): sub-agents and workflows not already stopping, commands and
 * monitors; never the turn, a tracked job, a turn check or a server. It asks once and is the desktop's
 * `session.stopAgents` through `phone.stopAgent` with no item (its bridge side: stop-agent.test.ts).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { TimelineItem, ToolItem } from '@shared/protocol';

vi.mock('@desk/features/rail/now-model', async () => await import('../src/features/rail/now-model'));

const { stoppable, workNow } = await import('../mobile/src/lib/work-now');

const T0 = 1_800_000_000_000;
const agent = (id: string, p: Partial<ToolItem> = {}): ToolItem =>
  ({ id, ts: T0, type: 'tool', name: 'Task', kind: 'agent', title: 'Map auth errors', status: 'running', detail: { subagent: 'Explore' }, ...p }) as ToolItem;
const command = (id: string, p: Partial<ToolItem> = {}): ToolItem =>
  ({ id, ts: T0, type: 'tool', name: 'Bash', kind: 'bash', title: 'Watch the build', status: 'done', detail: { command: 'pnpm build --watch-ish' }, task: { id: 't' + id, kind: 'command', state: 'running', since: T0 }, ...p }) as ToolItem;

function count(list: TimelineItem[]) {
  const items = Object.fromEntries(list.map((it) => [it.id, it]));
  return stoppable(items, workNow(items).rows);
}

describe('what Stop all would stop', () => {
  it('counts working sub-agents and commands', () => {
    expect(count([agent('a'), command('c')])).toBe(2);
    expect(count([agent('a')])).toBe(1);
    expect(count([])).toBe(0);
  });

  it('leaves out what is already stopping, a turn check and a tracked job', () => {
    expect(count([agent('a', { stoppedBy: 'you' } as Partial<ToolItem>), command('c')])).toBe(1);
    expect(count([agent('a', { delegateReport: 'stopping' } as Partial<ToolItem>), command('c')])).toBe(1);
    expect(count([agent('a', { check: { turn: 'u1', agent: 'codex' } }), command('c')])).toBe(1);
  });

  it('never counts a row it is not given (servers stand apart from the rows)', () => {
    const items = { a: agent('a'), c: command('c') };
    expect(stoppable(items, [{ kind: 'agent', id: 'a' }])).toBe(1);
    expect(stoppable(items, [{ kind: 'job', id: 'c' }])).toBe(0);
    expect(stoppable(items, [{ kind: 'agent', id: 'gone' }])).toBe(0);
  });
});

describe('the row and the head as drawn', () => {
  const sheet = readFileSync('mobile/src/screens/WorkSheet.tsx', 'utf8');
  const css = readFileSync('mobile/src/styles/sheets.css', 'utf8');
  const rule = (sel: string) => {
    const at = css.indexOf(`\n${sel} {`);
    expect(at, sel).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf('}', at));
  };

  it('puts the act in a column of its own, outside the two lines', () => {
    const row = sheet.slice(sheet.indexOf('function Row('), sheet.indexOf('function StopKey'));
    expect(row).toContain('<span className="wn-end">{end}</span>');
    expect(row.indexOf('wn-end')).toBeGreaterThan(row.lastIndexOf('wn-sub'));
    expect(rule('.wn-end')).toContain('flex-shrink: 0');
  });

  it('keeps the key in the flow (the Now screen key is absolute) and as wide as its asking word', () => {
    const key = rule('.now-stop.wn-stop');
    expect(key).toContain('position: relative');
    expect(key).toMatch(/min-width: \d+px/);
    // Its target is 48 px tall: the 36 px key and 6 px above and below.
    expect(rule('.now-stop.wn-stop::after')).toContain('inset: -6px');
  });

  it('asks once for Stop all, then stops everything through phone.stopAgent with no item', () => {
    expect(sheet).toContain("conn.call('phone.stopAgent', { sessionId: sid })");
    expect(sheet).toContain("'Stop all now'");
    expect(sheet).toMatch(/stoppable\(sessionData\(st, id\)\.items, w\.rows\) > 1/);
  });
});
