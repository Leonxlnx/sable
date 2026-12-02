/** "Preview localhost:3311" under an answer only while something serves that address (`timeline/preview-live.ts`). */
import { describe, expect, it } from 'vitest';
import type { TimelineItem, ToolItem } from '../shared/protocol';
import { goneAddresses, previewGone, servingSteps } from '../src/features/timeline/preview-live';

const cmd = (id: string, state: NonNullable<ToolItem['task']>['state'], serving: true | string | undefined, output = ''): ToolItem =>
  ({ id, type: 'tool', ts: 1, name: 'Bash', kind: 'bash', title: 'Run', status: 'done', detail: { command: 'node server.js' }, output,
    task: { id: `t-${id}`, kind: 'command', state, since: 1, ...(serving ? { serving } : {}) } }) as ToolItem;
const index = (...items: TimelineItem[]) => Object.fromEntries(items.map((i) => [i.id, i]));

describe('a Preview whose server is gone', () => {
  it('is offered while its command runs and not once it was lost at a restart', () => {
    const running = index(cmd('a', 'running', 'localhost:3311'), { id: 't', type: 'text', ts: 1, text: 'Open http://localhost:3311' } as TimelineItem);
    const steps = servingSteps(running, ['a', 't']);
    expect(steps).toEqual(['a']);
    expect(goneAddresses(running, steps)).toBe('');
    const lost = index(cmd('a', 'lost', 'localhost:3311'));
    const gone = goneAddresses(lost, steps);
    expect(gone).toBe('localhost:3311');
    expect(previewGone('http://localhost:3311/', gone)).toBe(true);
    expect(previewGone('http://127.0.0.1:3311/app', gone)).toBe(true);
    expect(previewGone('http://localhost:5173/', gone)).toBe(false);
  });

  it('reads the address from the output when the mark only says it serves', () => {
    const items = index(cmd('a', 'stopped', true, '  ➜  Local:   http://localhost:4000/\n'));
    expect(goneAddresses(items, ['a'])).toBe('localhost:4000');
  });

  it('stays while another command of the chat serves the same address, or nothing is known of it', () => {
    const items = index(cmd('a', 'lost', 'localhost:3311'), cmd('b', 'running', 'localhost:3311'));
    expect(goneAddresses(items, ['a', 'b'])).toBe('');
    expect(goneAddresses(index(cmd('a', 'lost', 'localhost:3311')), ['a'], 'localhost:3311')).toBe('');
    // A command never recognized as a server says nothing about a page.
    expect(goneAddresses(index(cmd('a', 'done', undefined)), ['a'])).toBe('');
  });
});
