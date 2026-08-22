import { describe, expect, it, vi } from 'vitest';

import {
  requestMarkerPanelSelection,
  subscribeMarkerPanelSelection,
} from '../../src/services/marker-panel-selection';

describe('marker panel selection requests', () => {
  it('delivers a pending selection when the panel subscribes and does not replay it later', () => {
    requestMarkerPanelSelection(42);

    const mountedPanel = vi.fn();
    const unsubscribe = subscribeMarkerPanelSelection(mountedPanel);
    expect(mountedPanel).toHaveBeenCalledOnce();
    expect(mountedPanel).toHaveBeenCalledWith(42);

    requestMarkerPanelSelection(7);
    expect(mountedPanel).toHaveBeenLastCalledWith(7);
    unsubscribe();

    const reopenedPanel = vi.fn();
    const unsubscribeReopened = subscribeMarkerPanelSelection(reopenedPanel);
    expect(reopenedPanel).not.toHaveBeenCalled();
    unsubscribeReopened();
  });
});
