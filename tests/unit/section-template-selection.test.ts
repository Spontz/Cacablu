import { describe, expect, it } from 'vitest';

import { getOnlySectionTemplate } from '../../src/panels/section-template-selection';

describe('getOnlySectionTemplate', () => {
  it('returns the template when the resolved menu has exactly one option', () => {
    const template = { name: 'drawImage', source: 'remote' };

    expect(getOnlySectionTemplate([template])).toBe(template);
  });

  it('does not choose for an empty or ambiguous template menu', () => {
    expect(getOnlySectionTemplate([])).toBeNull();
    expect(getOnlySectionTemplate([{ name: 'default' }, { name: 'alternate' }])).toBeNull();
  });
});
