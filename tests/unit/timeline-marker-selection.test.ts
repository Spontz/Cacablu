import { describe, expect, it } from 'vitest';

import {
  canDeleteSelectedTimelineMarker,
  hasSelectedTimelineBars,
} from '../../src/services/timeline-marker-selection';

describe('timeline marker selection', () => {
  it('gives a selected bar priority over a stale marker selection', () => {
    expect(canDeleteSelectedTimelineMarker(48, { kind: 'bar', id: 12 })).toBe(false);
    expect(canDeleteSelectedTimelineMarker(48, { kind: 'bars', ids: [12, 13] })).toBe(false);
  });

  it('allows deleting a marker when no bar is selected', () => {
    expect(canDeleteSelectedTimelineMarker(48, { kind: 'none' })).toBe(true);
    expect(canDeleteSelectedTimelineMarker(null, { kind: 'none' })).toBe(false);
  });

  it('recognizes single and multiple bar selections', () => {
    expect(hasSelectedTimelineBars({ kind: 'bar', id: 12 })).toBe(true);
    expect(hasSelectedTimelineBars({ kind: 'bars', ids: [12, 13] })).toBe(true);
    expect(hasSelectedTimelineBars({ kind: 'none' })).toBe(false);
  });
});
