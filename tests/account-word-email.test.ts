import { describe, expect, it } from 'vitest';
import { hideLabels, labelWord } from '../shared/account-word';

describe('account labels a paired browser may read', () => {
  it('hides a current email label and keeps a plain word', () => {
    const hide = hideLabels(['ada@example.com', 'Work']);
    expect(hide('Moved to ada@example.com')).toBe('Moved to another account');
    expect(hide('Back on Work')).toBe('Back on Work');
    expect(labelWord('ada@example.com')).toBeNull();
  });

  it('hides an email a row was written under after the label was renamed or removed', () => {
    const hide = hideLabels(['Work']);
    expect(hide('Moved to ada@example.com.')).toBe('Moved to another account.');
    expect(hide('Limit reached on bo.b@mail.example.co.uk, continuing with Work')).toBe('Limit reached on another account, continuing with Work');
    expect(hideLabels([])('This chat stays on (x@y.io)')).toBe('This chat stays on (another account)');
    expect(hideLabels([])('No address here @ all')).toBe('No address here @ all');
  });
});
