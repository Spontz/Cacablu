import { describe, expect, it } from 'vitest';

import { getChangedSectionBlendValues } from '../../src/services/section-blend-change';

describe('section blend changes', () => {
  const current = {
    srcBlending: 'ONE',
    dstBlending: 'ZERO',
    blendingEQ: 'ADD',
  };

  it('returns the complete next blend state when any menu changes', () => {
    expect(getChangedSectionBlendValues(current, {
      srcBlending: 'SRC_ALPHA',
      dstBlending: 'ONE_MINUS_SRC_ALPHA',
      blendingEQ: 'MAX',
    })).toEqual({
      srcBlending: 'SRC_ALPHA',
      dstBlending: 'ONE_MINUS_SRC_ALPHA',
      blendingEQ: 'MAX',
    });
  });

  it('does not create an undoable change when the menus keep their values', () => {
    expect(getChangedSectionBlendValues(current, { ...current })).toBeNull();
  });
});
