import { describe, expect, it } from 'vitest';
import { selfAskShown } from '../shared/self-ask';
import { cardWords } from '../server/core/self-control';

const line = (head: string, parts: string[], text?: string) => ({ head, facts: parts.join(' · '), parts, ...(text ? { text } : {}) });
/** A line as the bridge sends it since round 10: each present fact with its field. */
const keyed = (head: string, fields: [string, string][]) => ({ head, facts: fields.map((f) => f[1]).join(' · '), parts: fields.map((f) => f[1]), keys: fields.map((f) => f[0]) });

describe("a request of Sable's own tools as a card shows it", () => {
  const same = ['Demo', 'a folder of its own', 'Ask first', 'on Main'];
  const two = { lines: [line('“Release notes”', same, 'Draft the notes.'), line('“Changelog links”', same, 'Check the links.')] };

  it('says the facts every chat shares once, and none of them again per chat', () => {
    const shown = selfAskShown(two);
    expect(shown.shared).toBe('Demo · a folder of its own · Ask first · on Main');
    expect(shown.lines.map((l) => l.facts)).toEqual([undefined, undefined]);
    expect(shown.lines.map((l) => l.head)).toEqual(two.lines.map((l) => l.head));
    expect(cardWords(two).match(/Ask first/g)).toHaveLength(1);
  });

  it('keeps what differs on its own chat, matched by place from the start and from the end', () => {
    const shown = selfAskShown({ lines: [line('a', ['Demo', 'atlas-api', 'Ask first', 'on Main']), line('b', ['Demo', 'atlas-app', 'Plan', 'on Main'])] });
    expect(shown.shared).toBe('Demo · on Main');
    expect(shown.lines.map((l) => l.facts)).toEqual(['atlas-api · Ask first', 'atlas-app · Plan']);
  });

  // The review of round 9: matched by value, a model named like its agent fell out of its chat's line.
  it('never hides a fact that only equals a shared one in its words', () => {
    const shown = selfAskShown({ lines: [line('a', ['Demo', 'a folder of its own', 'Demo', 'Ask first']), line('b', ['Demo', 'a folder of its own', 'Ask first'])] });
    expect(shown.shared).toBe('Demo · a folder of its own · Ask first');
    expect(shown.lines.map((l) => l.facts)).toEqual(['Demo', undefined]);
  });

  it('never splits a name that holds the separator, and never guesses from a joined line', () => {
    const name = 'atlas · api';
    const shown = selfAskShown({ lines: [line('a', ['Demo', name, 'Ask first']), line('b', ['Demo', 'web', 'Ask first'])] });
    expect(shown.lines[0].facts).toBe(name);
    // An older bridge sends only the joined line: nothing is shared, nothing is split.
    const old = { lines: [{ head: 'a', facts: 'Demo · x · Ask first' }, { head: 'b', facts: 'Demo · y · Ask first' }] };
    expect(selfAskShown(old)).toEqual({ lines: old.lines });
  });

  // A Codex review of 0.3.2: absent fields were dropped before places were compared, so one chat's model and the
  // other's mode, both "Plan", met at one place and the model went into the shared line.
  it('compares facts by their field: a model named like the other chat’s mode stays on its own line', () => {
    const shown = selfAskShown({
      lines: [
        keyed('a', [['agent', 'OpenCode'], ['folder', 'atlas-api'], ['model', 'Plan'], ['mode', 'Plan'], ['account', 'on Main']]),
        keyed('b', [['agent', 'OpenCode'], ['folder', 'atlas-api'], ['mode', 'Plan'], ['account', 'on Main']]),
      ],
    });
    expect(shown.shared).toBe('OpenCode · atlas-api · Plan · on Main');
    expect(shown.lines[0]).toMatchObject({ facts: 'Plan', parts: ['Plan'], keys: ['model'] });
    expect(shown.lines[1].facts).toBeUndefined();
    // By place the same parts would have shared the model: [agent, folder, Plan] from the start.
    const placed = selfAskShown({ lines: [line('a', ['OpenCode', 'atlas-api', 'Plan', 'Plan', 'on Main']), line('b', ['OpenCode', 'atlas-api', 'Plan', 'on Main'])] });
    expect(placed.lines[0].facts).toBe('Plan');
  });

  it('shares a field in the middle once, and keeps each chat’s other fields in their order', () => {
    const shown = selfAskShown({
      lines: [
        keyed('a', [['agent', 'Demo'], ['folder', 'x'], ['model', 'Large'], ['effort', 'high effort'], ['mode', 'Ask first']]),
        keyed('b', [['agent', 'Demo'], ['folder', 'y'], ['model', 'Large'], ['mode', 'Plan']]),
      ],
    });
    expect(shown.shared).toBe('Demo · Large');
    expect(shown.lines.map((l) => l.facts)).toEqual(['x · high effort · Ask first', 'y · Plan']);
    // The same words in different fields are never one fact.
    const crossed = selfAskShown({ lines: [keyed('a', [['agent', 'Demo'], ['model', 'Demo']]), keyed('b', [['agent', 'Demo'], ['mode', 'Demo']])] });
    expect(crossed.shared).toBe('Demo');
    expect(crossed.lines.map((l) => l.facts)).toEqual(['Demo', 'Demo']);
  });

  it('leaves a single part, or parts with nothing in common, as they are', () => {
    const one = { lines: [line('To “Target”', ['Demo', 'proj', 'Ask first', 'idle'], 'hi')] };
    expect(selfAskShown(one)).toEqual({ lines: one.lines });
    const apart = { lines: [line('a', ['Demo', 'x']), line('b', ['Codex', 'y'])] };
    expect(selfAskShown(apart).shared).toBeUndefined();
    const bare = { lines: [line('a', ['Demo', 'x']), { head: 'b' }] };
    expect(selfAskShown(bare).shared).toBeUndefined();
  });
});
