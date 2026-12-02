/**
 * The Agents tab after work: "Nothing is working." only when nothing else stands in the pane (under
 * finished agents their head says what is true), and a finished row that took under a second says "<1s".
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { rowTime } from '@/features/timeline/util';

const read = (file: string) => readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');

describe('a finished row\'s time', () => {
  it('is "<1s" under a second, the short duration above, nothing when not known', () => {
    expect(rowTime(420)).toBe('<1s');
    expect(rowTime(1)).toBe('<1s');
    expect(rowTime(1000)).toBe('1s');
    expect(rowTime(65_000)).toBe('1m 5s');
    expect(rowTime(0)).toBeNull();
    expect(rowTime(undefined)).toBeNull();
  });

  it('is the done row\'s time cell', () => {
    const tab = read('src/features/rail/AgentsTab.tsx');
    expect(tab).toContain('{!word && f.ms > 0 && <span className="agx-dur">{rowTime(f.ms)}</span>}');
    expect(tab).not.toContain('f.ms >= 1000');
  });
});

describe('"Nothing is working."', () => {
  it('stands only when no history stands under it, and the empty block then takes no room', () => {
    const tab = read('src/features/rail/AgentsTab.tsx');
    expect(tab).toContain('{empty && !history && <p className="agx-idle">Nothing is working.</p>}');
    expect(tab).toMatch(/const history = view\.waves\.length > 0 \|\| cmds\.past\.length > 0 \|\| tracked\.past\.length > 0;/);
    expect(read('src/features/rail/agents.css')).toMatch(/\.agx-working\[data-empty\] \{\n {2}padding-bottom: 0;/);
  });
});
