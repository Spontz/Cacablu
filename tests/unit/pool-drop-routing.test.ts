import { describe, expect, it } from 'vitest';

import { ASSET_FILE_DRAG_TYPE } from '../../src/resources/pool-path-drop';
import { isPoolResourceDrop } from '../../src/resources/pool-drop-routing';

describe('Pool drop routing', () => {
  it('accepts Pool assets and operating-system files', () => {
    expect(isPoolResourceDrop([ASSET_FILE_DRAG_TYPE, 'text/plain'])).toBe(true);
    expect(isPoolResourceDrop(['Files'])).toBe(true);
  });

  it('does not capture Dockview or unrelated drags over resource rows', () => {
    expect(isPoolResourceDrop([])).toBe(false);
    expect(isPoolResourceDrop(['text/plain'])).toBe(false);
    expect(isPoolResourceDrop(['application/vnd.dockview'])).toBe(false);
  });
});
