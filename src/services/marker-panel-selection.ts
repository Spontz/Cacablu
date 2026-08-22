type MarkerSelectionListener = (markerId: number) => void;

let pendingMarkerId: number | null = null;
const listeners = new Set<MarkerSelectionListener>();

export function requestMarkerPanelSelection(markerId: number): void {
  if (!Number.isInteger(markerId)) return;

  pendingMarkerId = markerId;
  if (listeners.size === 0) return;

  pendingMarkerId = null;
  for (const listener of listeners) listener(markerId);
}

export function subscribeMarkerPanelSelection(listener: MarkerSelectionListener): () => void {
  listeners.add(listener);

  if (pendingMarkerId !== null) {
    const markerId = pendingMarkerId;
    pendingMarkerId = null;
    listener(markerId);
  }

  return () => listeners.delete(listener);
}
