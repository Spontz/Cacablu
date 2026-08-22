import type { ResourceSelection } from '../app/types';

export function hasSelectedTimelineBars(selection: ResourceSelection): boolean {
  return selection.kind === 'bar' || selection.kind === 'bars';
}

export function canDeleteSelectedTimelineMarker(
  markerId: number | null,
  selection: ResourceSelection,
): boolean {
  return markerId !== null && !hasSelectedTimelineBars(selection);
}
