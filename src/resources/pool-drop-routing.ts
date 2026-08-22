import { ASSET_FILE_DRAG_TYPE } from './pool-path-drop';

/**
 * Pool rows must ignore unrelated HTML drags (notably Dockview panel tabs).
 * Calling preventDefault for those drags prevents Dockview from activating its
 * edge drop zones when the resource tree covers the complete panel surface.
 */
export function isPoolResourceDrop(types: Iterable<string>): boolean {
  const advertisedTypes = new Set(types);
  return advertisedTypes.has(ASSET_FILE_DRAG_TYPE) || advertisedTypes.has('Files');
}
