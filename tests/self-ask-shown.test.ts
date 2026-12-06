import { describe, expect, it } from 'vitest';
import { selfAskShown } from '../shared/self-ask';
import { cardWords } from '../server/core/self-control';

describe("a request of Sable's own tools as a card shows it", () => {
  const two = {
    lines: [
      { head: '“Release notes”', facts: 'Demo · a folder of its own · Ask first · on Main', text: 'Draft the notes.' },
      { head: '“Changelog links”', facts: 'Demo · a folder of its own · Ask first · on Main', text: 'Check the links.' },
    ],
  };

  it('says the facts every chat shares once, and none of them again per chat', () => {
    const shown = selfAskShown(two);
    expect(shown.shared).toBe('Demo · a folder of its own · Ask first · on Main');
    expect(shown.lines.map((l) => l.facts)).toEqual([undefined, undefined]);
    expect(shown.lines.map((l) => l.head)).toEqual(two.lines.map((l) => l.head));
    expect(cardWords(two).match(/Ask first/g)).toHaveLength(1);
  });

  it('keeps what differs on its own chat, in its own order', () => {
    const shown = selfAskShown({ lines: [{ head: 'a', facts: 'Demo · atlas-api · Ask first · on Main' }, { head: 'b', facts: 'Demo · atlas-app · Plan · on Main' }] });
    expect(shown.shared).toBe('Demo · on Main');
    expect(shown.lines.map((l) => l.facts)).toEqual(['atlas-api · Ask first', 'atlas-app · Plan']);
  });

  it('leaves a single part, or parts with nothing in common, as they are', () => {
    const one = { lines: [{ head: 'To “Target”', facts: 'Demo · proj · Ask first · idle', text: 'hi' }] };
    expect(selfAskShown(one)).toEqual({ lines: one.lines });
    const apart = { lines: [{ head: 'a', facts: 'Demo · x' }, { head: 'b', facts: 'Codex · y' }] };
    expect(selfAskShown(apart).shared).toBeUndefined();
    const bare = { lines: [{ head: 'a', facts: 'Demo · x' }, { head: 'b' }] };
    expect(selfAskShown(bare).shared).toBeUndefined();
  });
});
