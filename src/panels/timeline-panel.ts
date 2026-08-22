import type { IContentRenderer } from 'dockview-core';

import {
  createClip,
  createTimelineState,
  createTrack,
  normalizeRange,
} from '../../packages/timeline/src/index';
import type { AppState } from '../state/app-state';
import type { DbState } from '../state/db-state';
import type { DbSessionRef } from '../db/db-session';
import type { ConnectionController } from '../ws/connection';
import type { DbBar, DbMarker } from '../db/db-schema';
import type { UndoManager } from '../app/undo-manager';
import { createPhoenixSectionClient } from '../phoenix/section-client';
import { createPhoenixLogClient } from '../phoenix/log-client';
import { createPhoenixRuntimeLoopClient } from '../phoenix/runtime-loop-client';
import { primePhoenixLogEvents, recordPhoenixLogsAsEvents } from '../phoenix/log-events';
import { ProjectSectionSyncError, syncProjectBarToPhoenix } from '../services/project-section-sync';
import {
  computeLoopIntervalFromMarkers,
  getTransportBeginningTime,
  wrapTimeWithinLoop,
} from '../services/timeline-loop-markers';
import {
  buildTimelineEdgeResizePlacements,
  hasTimelineResizeOverlap,
  isValidTimelineResizePlacementSet,
  resolveTimelineMarkerSnap,
} from '../services/timeline-marker-snap';
import {
  canDeleteSelectedTimelineMarker,
  hasSelectedTimelineBars,
} from '../services/timeline-marker-selection';
import type { BarClipboardPayload } from '../services/cross-project-clipboard';
import {
  assertPastedBarsUnchanged,
  preparePastedTimelineBars,
} from '../services/timeline-bar-paste';
import { createContentRenderer } from './base-panel';
import { isTimelineViewportScrollbarInteraction } from './timeline-scrollbar';

const CLIP_COLOR = '#5e86b8';
const MIN_MARKER_LABEL_SPACING = 88;
const TRANSPORT_STEP_SECONDS = 1;
const DRAG_THRESHOLD_PX = 3;
const TIMELINE_LAYER_HEIGHT = 18;
const MARKER_DOUBLE_CLICK_MS = 450;
const MOVE_SYNC_DELAY_MS = 850;
const TRANSPORT_SYNC_GRACE_MS = 1200;
const TIMELINE_HORIZONTAL_TAIL_VIEWPORTS = 1;
const timelineScrollMemory = {
  left: 0,
  top: 0,
};

interface BarDragState {
  pointerId: number;
  barId: number;
  startClientX: number;
  startClientY: number;
  originStart: number;
  originEnd: number;
  originLayer: number;
  duration: number;
  currentStart: number;
  currentEnd: number;
  currentLayer: number;
  lockTime: boolean;
  hasMoved: boolean;
  blocked: boolean;
}

interface BarResizeState {
  pointerId: number;
  barId: number;
  edge: 'start' | 'end';
  startClientX: number;
  lastClientX: number;
  originStart: number;
  originEnd: number;
  originals: Array<{ id: number; startTime: number; endTime: number; layer: number }>;
  currentPlacements: Array<{ id: number; startTime: number; endTime: number; layer: number }>;
  snapEnabled: boolean;
  snapMarkerId: number | null;
  toggleSelection: boolean;
  hasMoved: boolean;
  blocked: boolean;
}

interface BoxSelectionState {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  selectedIds: number[];
  hasMoved: boolean;
}

interface EmptyBarCreationState {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startX: number;
  currentX: number;
  layer: number;
  hasMoved: boolean;
}

interface GroupBarDragState {
  pointerId: number;
  primaryBarId: number;
  barIds: number[];
  startClientX: number;
  startClientY: number;
  originPointerLayer: number;
  currentTimeDelta: number;
  currentLayerDelta: number;
  lockTime: boolean;
  originals: Array<{ id: number; startTime: number; endTime: number; layer: number }>;
  hasMoved: boolean;
  blocked: boolean;
}

interface MarkerDragState {
  pointerId: number;
  markerId: number;
  startClientX: number;
  originTime: number;
  currentTime: number;
  hasMoved: boolean;
}

interface BarPlacementPreview {
  id: number;
  startTime: number;
  endTime: number;
}

export function createTimelinePanel(
  appState: AppState,
  dbState: DbState,
  sessionRef: DbSessionRef,
  connection: ConnectionController,
  undoManager: UndoManager,
): IContentRenderer {
  const initialActiveLoop = appState.getSnapshot().activeLoop;
  const state = createTimelineState({
    duration: 0,
    currentTime: 0,
    loop: initialActiveLoop ? { start: initialActiveLoop.startTime, end: initialActiveLoop.endTime } : null,
    pixelsPerSecond: 88,
    zoom: 1,
  });

  let lastRenderedDuration = Number.NaN;
  let lastRenderedConnected = false;
  let lastRenderedSelectionSignature = '';
  let lastRenderedErrorSignature = '';
  let lastRenderedDisplayTimelineIds = false;
  let lastRenderedPasteLayer: number | null = null;
  let lastRenderedMarkerSignature = '';
  let lastAppTimelineSignature = '';
  let lastViewportScrollLeft = timelineScrollMemory.left;
  let lastViewportScrollTop = timelineScrollMemory.top;
  let runtimeAnchorTime = state.transport.currentTime;
  let runtimeAnchorTimestamp = performance.now();
  let dragState: BarDragState | null = null;
  let resizeState: BarResizeState | null = null;
  let groupDragState: GroupBarDragState | null = null;
  let markerDragState: MarkerDragState | null = null;
  let lastMarkerPointerDown: { markerId: number; timestamp: number } | null = null;
  let boxSelectionState: BoxSelectionState | null = null;
  let emptyBarCreationState: EmptyBarCreationState | null = null;
  let selectedMarkerId: number | null = null;
  let suppressNextClick = false;
  let suppressNextClickTimeout: number | null = null;
  let moveSyncTimeout: number | null = null;
  const pendingMovedBarIds = new Set<number>();
  let suppressUndoRegistration = false;
  let renderTimeline: ((force?: boolean) => void) | null = null;
  const phoenixSections = createPhoenixSectionClient();
  const phoenixLogs = createPhoenixLogClient();
  const phoenixLoop = createPhoenixRuntimeLoopClient();

  function isProjectReady(): boolean {
    const status = dbState.getSnapshot().status;
    return Boolean(sessionRef.current && (status === 'open' || status === 'saving'));
  }

  function loadFromDb(options: { preserveTransport?: boolean } = {}): void {
    const db = sessionRef.current?.data ?? null;
    const previousCurrentTime = state.transport.currentTime;
    const previousIsPlaying = state.transport.isPlaying;

    state.tracks = [];
    state.clips = [];
    if (!options.preserveTransport) {
      state.transport.currentTime = 0;
      state.transport.isPlaying = false;
      runtimeAnchorTime = 0;
      runtimeAnchorTimestamp = performance.now();
    }

    if (!db) return;

    state.transport.duration = getProjectDuration(db);
    if (options.preserveTransport) {
      state.transport.currentTime = Math.min(
        Math.max(previousCurrentTime, 0),
        Math.max(state.transport.duration, 0),
      );
      state.transport.isPlaying = previousIsPlaying;
      runtimeAnchorTime = state.transport.currentTime;
      runtimeAnchorTimestamp = performance.now();
    }

    const layerNums = getOccupiedLayers(db.bars);

    state.tracks = layerNums.map((layer, index) =>
      createTrack({ id: `layer-${layer}`, label: `Layer ${layer}`, kind: 'generic', order: index, height: TIMELINE_LAYER_HEIGHT }),
    );

    state.clips = db.bars.map((bar) =>
      createClip({
        id: `bar-${bar.id}`,
        trackId: `layer-${bar.layer}`,
        label: bar.name.trim(),
        start: bar.startTime,
        end: Math.max(bar.endTime, bar.startTime),
        enabled: bar.enabled,
        metadata: { dbId: bar.id },
      }),
    );
  }

  function resetToEmptyProject(): void {
    state.tracks = [];
    state.clips = [];
    state.transport.duration = 0;
    state.transport.currentTime = 0;
    state.transport.isPlaying = false;
    state.transport.loop = null;
    runtimeAnchorTime = 0;
    runtimeAnchorTimestamp = performance.now();
  }

  function getProjectDuration(db: { variables: Map<string, string>; bars: DbBar[]; markers: DbMarker[] }): number {
    const rawDuration = db.variables.get('endTime')?.trim() ?? '';
    const variableDuration = rawDuration === '' ? Number.NaN : Number(rawDuration);
    if (Number.isFinite(variableDuration) && variableDuration >= 0) return variableDuration;
    const barDuration = db.bars.reduce((max, bar) => (
      Number.isFinite(bar.endTime) && bar.endTime > max ? bar.endTime : max
    ), 0);
    const markerDuration = db.markers.reduce((max, marker) => (
      Number.isFinite(marker.time) && marker.time > max ? marker.time : max
    ), 0);
    const duration = Math.max(barDuration, markerDuration);
    return duration > 0 ? duration : 30;
  }

  function getTimelineContentEnd(): number {
    const db = sessionRef.current?.data;
    if (!db) return state.transport.duration;
    const barEnd = db.bars.reduce((max, bar) => (
      Number.isFinite(bar.endTime) && bar.endTime > max ? bar.endTime : max
    ), 0);
    const markerEnd = db.markers.reduce((max, marker) => (
      Number.isFinite(marker.time) && marker.time > max ? marker.time : max
    ), 0);
    return Math.max(state.transport.duration, barEnd, markerEnd);
  }

  function formatTime(value: number): string {
    return Number.isFinite(value) ? trimMilliseconds(value) : '0';
  }

  function trimMilliseconds(value: number): string {
    return Number.parseFloat(value.toFixed(3)).toString();
  }

  function getMarkerStep(pixelsPerSecond: number): number {
    const minStepSeconds = MIN_MARKER_LABEL_SPACING / Math.max(pixelsPerSecond, 0.001);
    const magnitude = 10 ** Math.floor(Math.log10(minStepSeconds));

    for (const multiplier of [1, 2, 5, 10]) {
      const candidate = multiplier * magnitude;
      if (candidate >= minStepSeconds) {
        return candidate;
      }
    }

    return 10 * magnitude;
  }

  function getErroredSectionBarIds(): Set<number> {
    const snapshot = appState.getSnapshot();
    return new Set<number>(snapshot.sectionErrorIds);
  }

  function findBar(barId: number): DbBar | null {
    return sessionRef.current?.data.bars.find((bar) => bar.id === barId) ?? null;
  }

  function toggleBarSelection(barId: number): void {
    if (!findBar(barId)) return;

    const selection = appState.getSnapshot().resourceSelection;
    const selectedIds = selection.kind === 'bar'
      ? [selection.id]
      : selection.kind === 'bars'
        ? selection.ids
        : [];
    const nextIds = selectedIds.includes(barId)
      ? selectedIds.filter((id) => id !== barId)
      : [...selectedIds, barId];

    if (nextIds.length === 0) {
      appState.clearResourceSelection();
    } else if (nextIds.length === 1) {
      appState.setResourceSelection({ kind: 'bar', id: nextIds[0] });
    } else {
      appState.setResourceSelection({ kind: 'bars', ids: nextIds });
    }
  }

  function findMarker(markerId: number): DbMarker | null {
    return sessionRef.current?.data.markers.find((marker) => marker.id === markerId) ?? null;
  }

  function getLayerFromTrackId(trackId: string): number {
    const value = Number(trackId.replace(/^layer-/, ''));
    return Number.isFinite(value) ? value : 0;
  }

  function getOccupiedLayers(bars: DbBar[]): number[] {
    return [...new Set(bars.map((bar) => bar.layer).filter(Number.isInteger))]
      .sort((left, right) => left - right);
  }

  function getVisibleLayerCapacity(viewport: HTMLElement): number {
    const ruler = viewport.querySelector<HTMLElement>('.timeline-panel__ruler');
    const usableHeight = Math.max(viewport.clientHeight - (ruler?.offsetHeight ?? 0), TIMELINE_LAYER_HEIGHT);
    return Math.ceil(usableHeight / TIMELINE_LAYER_HEIGHT);
  }

  function ensureVisibleLayerSurface(viewport: HTMLElement): boolean {
    const db = sessionRef.current?.data;
    if (!db || !isProjectReady()) return false;

    const usedLayers = getOccupiedLayers(db.bars);
    const lastUsedLayer = usedLayers.length > 0 ? Math.max(...usedLayers) : -1;
    const requiredLayerCount = lastUsedLayer + 1 + getVisibleLayerCapacity(viewport);
    const existingLayers = new Set(state.tracks.map((track) => getLayerFromTrackId(track.id)));
    for (let layer = 0; layer < requiredLayerCount; layer += 1) {
      existingLayers.add(layer);
    }

    const nextLayers = [...existingLayers].sort((left, right) => left - right);
    if (
      nextLayers.length === state.tracks.length
      && nextLayers.every((layer, index) => layer === getLayerFromTrackId(state.tracks[index].id))
    ) {
      return false;
    }

    state.tracks = nextLayers.map((layer, index) =>
      createTrack({
        id: `layer-${layer}`,
        label: `Layer ${layer}`,
        kind: 'generic',
        order: index,
        height: TIMELINE_LAYER_HEIGHT,
      }),
    );
    return true;
  }

  function getLayerAtPoint(clientX: number, clientY: number, fallback: number): number {
    const target = document.elementFromPoint(clientX, clientY);
    const lane = target?.closest<HTMLElement>('.timeline-panel__lane');
    const layer = Number(lane?.dataset.layer);
    return Number.isFinite(layer) ? layer : fallback;
  }

  function getSelectedBarIds(): Set<number> {
    const selection = appState.getSnapshot().resourceSelection;
    if (selection.kind === 'bar') return new Set([selection.id]);
    if (selection.kind === 'bars') return new Set(selection.ids);
    return new Set();
  }

  function getSelectionSignature(ids: Set<number>): string {
    return [...ids].sort((a, b) => a - b).join(',');
  }

  function getMarkerSignature(): string {
    const markers = sessionRef.current?.data.markers ?? [];
    return [
      selectedMarkerId ?? 'none',
      ...markers.map((marker) => `${marker.id}:${marker.time}:${marker.label}:${marker.enabled !== false ? 'enabled' : 'disabled'}`),
    ].join('|');
  }

  function getTimelineContentPoint(viewport: HTMLElement, clientX: number, clientY: number): { x: number; y: number } {
    const rect = viewport.getBoundingClientRect();
    return {
      x: clientX - rect.left + viewport.scrollLeft,
      y: clientY - rect.top + viewport.scrollTop,
    };
  }

  function getTimelineTimeAtClientX(viewport: HTMLElement, clientX: number): number {
    const bounds = viewport.getBoundingClientRect();
    const x = clientX - bounds.left + viewport.scrollLeft;
    const effectivePixelsPerSecond = state.viewport.pixelsPerSecond * state.viewport.zoom;
    if (!Number.isFinite(effectivePixelsPerSecond) || effectivePixelsPerSecond <= 0) {
      return 0;
    }
    return Math.max(x / effectivePixelsPerSecond, 0);
  }

  function isLowerRulerZone(ruler: HTMLElement, clientY: number): boolean {
    const rect = ruler.getBoundingClientRect();
    return clientY >= rect.top + rect.height / 2;
  }

  function isEditableOrButtonTarget(target: EventTarget | null): boolean {
    const elementTarget = target instanceof HTMLElement ? target : null;
    return Boolean(elementTarget?.closest('input, textarea, select, button, [contenteditable="true"], [role="textbox"]'));
  }

  function getBoxSelectionRect(selection = boxSelectionState): { left: number; top: number; right: number; bottom: number } | null {
    if (!selection) return null;
    return {
      left: Math.min(selection.startX, selection.currentX),
      top: Math.min(selection.startY, selection.currentY),
      right: Math.max(selection.startX, selection.currentX),
      bottom: Math.max(selection.startY, selection.currentY),
    };
  }

  function getBoxSelectionStyle(): string {
    const rect = getBoxSelectionRect();
    if (!rect) return '';
    return `left:${rect.left}px;top:${rect.top}px;width:${rect.right - rect.left}px;height:${rect.bottom - rect.top}px`;
  }

  function getEmptyBarCreationRect(): { left: number; top: number; width: number; height: number } | null {
    const creation = emptyBarCreationState;
    if (!creation) return null;
    const track = state.tracks.find((candidate) => getLayerFromTrackId(candidate.id) === creation.layer);
    const lanes = document.querySelector<HTMLElement>('.timeline-panel__lanes');
    const viewport = document.querySelector<HTMLElement>('.timeline-panel__viewport');
    const lanesRect = lanes?.getBoundingClientRect();
    const viewportRect = viewport?.getBoundingClientRect();
    const lanesTop = lanesRect && viewportRect && viewport
      ? lanesRect.top - viewportRect.top + viewport.scrollTop
      : 0;
    const left = Math.min(creation.startX, creation.currentX);
    const right = Math.max(creation.startX, creation.currentX);
    return {
      left,
      top: getTrackTop(`layer-${creation.layer}`, lanesTop) + 2,
      width: Math.max(right - left, 1),
      height: Math.max((track?.height ?? 18) - 4, 1),
    };
  }

  function getEmptyBarCreationStyle(): string {
    const rect = getEmptyBarCreationRect();
    if (!rect) return '';
    return `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;
  }

  function getTrackTop(trackId: string, lanesTop: number): number {
    let top = lanesTop;
    for (const track of state.tracks) {
      if (track.id === trackId) return top;
      top += track.height;
    }
    return top;
  }

  function collectBarsInSelectionRect(viewport: HTMLElement, selection = boxSelectionState): number[] {
    const rect = getBoxSelectionRect(selection);
    if (!rect || !selection) return [];
    const selected: number[] = [];
    const effectivePixelsPerSecond = state.viewport.pixelsPerSecond * state.viewport.zoom;
    if (!Number.isFinite(effectivePixelsPerSecond) || effectivePixelsPerSecond <= 0) {
      return selected;
    }

    const lanes = viewport.querySelector<HTMLElement>('.timeline-panel__lanes');
    const viewportRect = viewport.getBoundingClientRect();
    const lanesRect = lanes?.getBoundingClientRect();
    const lanesTop = lanesRect ? lanesRect.top - viewportRect.top + viewport.scrollTop : 0;

    for (const clip of state.clips) {
      const dbId = typeof clip.metadata?.dbId === 'number' ? clip.metadata.dbId : null;
      if (dbId === null) continue;

      const track = state.tracks.find((candidate) => candidate.id === clip.trackId);
      if (!track) continue;

      const left = clip.start * effectivePixelsPerSecond;
      const right = clip.end * effectivePixelsPerSecond;
      const top = getTrackTop(clip.trackId, lanesTop);
      const bottom = top + track.height;
      const matches = left < rect.right && right > rect.left && top < rect.bottom && bottom > rect.top;
      if (matches) selected.push(dbId);
    }

    return selected.sort((a, b) => a - b);
  }

  function wouldOverlap(barId: number, layer: number, startTime: number, endTime: number): boolean {
    const bars = sessionRef.current?.data.bars ?? [];
    return bars.some((bar) => (
      bar.id !== barId
      && bar.layer === layer
      && startTime < bar.endTime
      && endTime > bar.startTime
    ));
  }

  function wouldGroupOverlap(nextBars: Array<{ id: number; layer: number; startTime: number; endTime: number }>): boolean {
    const movingIds = new Set(nextBars.map((bar) => bar.id));
    const existing = sessionRef.current?.data.bars ?? [];
    return nextBars.some((next) => (
      existing.some((bar) => (
        !movingIds.has(bar.id)
        && bar.layer === next.layer
        && next.startTime < bar.endTime
        && next.endTime > bar.startTime
      ))
    ));
  }

  function wouldResizeSetOverlap(nextBars: Array<{ id: number; layer: number; startTime: number; endTime: number }>): boolean {
    return hasTimelineResizeOverlap(nextBars, sessionRef.current?.data.bars ?? []);
  }

  function hasValidGroupLayers(nextBars: Array<{ layer: number }>): boolean {
    const layers = new Set(state.tracks.map((track) => getLayerFromTrackId(track.id)));
    return nextBars.every((bar) => layers.has(bar.layer));
  }

  function findClipForBar(barId: number) {
    return state.clips.find((clip) => clip.metadata?.dbId === barId) ?? null;
  }

  function applyDragPreview(next: BarDragState): void {
    const clip = findClipForBar(next.barId);
    if (clip) {
      clip.start = next.currentStart;
      clip.end = next.currentEnd;
      clip.trackId = `layer-${next.currentLayer}`;
    }
  }

  function applyResizePreview(next: BarResizeState): void {
    for (const placement of next.currentPlacements) {
      const clip = findClipForBar(placement.id);
      if (!clip) continue;
      clip.start = placement.startTime;
      clip.end = placement.endTime;
    }
  }

  function notifyBarPlacementPreview(bars: BarPlacementPreview[]): void {
    window.dispatchEvent(new CustomEvent('cacablu:timeline-bar-placement-preview', {
      detail: { bars },
    }));
  }

  function applyGroupDragPreview(next: GroupBarDragState, timeDelta: number, layerDelta: number): void {
    for (const original of next.originals) {
      const clip = findClipForBar(original.id);
      if (!clip) continue;
      clip.start = original.startTime + timeDelta;
      clip.end = original.endTime + timeDelta;
      clip.trackId = `layer-${original.layer + layerDelta}`;
    }
  }

  function restoreGroupDragPreview(previous: GroupBarDragState): void {
    for (const original of previous.originals) {
      const clip = findClipForBar(original.id);
      if (!clip) continue;
      clip.start = original.startTime;
      clip.end = original.endTime;
      clip.trackId = `layer-${original.layer}`;
    }
  }

  function restoreDragPreview(previous: BarDragState): void {
    const clip = findClipForBar(previous.barId);
    if (clip) {
      clip.start = previous.originStart;
      clip.end = previous.originEnd;
      clip.trackId = `layer-${previous.originLayer}`;
    }
  }

  function applyBarPlacement(bar: DbBar, startTime: number, endTime: number, layer: number): void {
    const session = sessionRef.current;
    if (!session) return;

    session.updateCell('bars', bar.id, 'startTime', startTime);
    session.updateCell('bars', bar.id, 'endTime', endTime);
    session.updateCell('bars', bar.id, 'layer', layer);
    bar.startTime = startTime;
    bar.endTime = endTime;
    bar.layer = layer;
  }

  function notifyMarkersChanged(): void {
    window.dispatchEvent(new CustomEvent('cacablu:timeline-markers-changed'));
  }

  function createMarkerAt(time: number): DbMarker | null {
    const session = sessionRef.current;
    if (!session || !Number.isFinite(time)) return null;
    const marker = session.insertTimelineMarker({
      time,
      label: `Marker ${session.data.markers.length + 1}`,
    });
    selectedMarkerId = marker.id;
    undoManager.push({
      label: `Create marker ${marker.id}`,
      undo: async () => {
        const current = findMarker(marker.id);
        if (!current) return;
        session.deleteTimelineMarker(marker.id);
        if (selectedMarkerId === marker.id) selectedMarkerId = null;
        dbState.setDirty();
        notifyMarkersChanged();
        renderTimeline?.(true);
        void reconcileActiveLoopWithMarkers();
      },
    });
    dbState.setDirty();
    notifyMarkersChanged();
    void reconcileActiveLoopWithMarkers(state.transport.currentTime);
    return marker;
  }

  function commitMarkerMove(next: MarkerDragState): boolean {
    const session = sessionRef.current;
    const marker = findMarker(next.markerId);
    if (!session || !marker || marker.time === next.currentTime) return false;

    const previous = { ...marker };
    session.updateTimelineMarker(marker.id, { time: next.currentTime });
    dbState.setDirty();
    selectedMarkerId = marker.id;
    undoManager.push({
      label: `Move marker ${marker.id}`,
      undo: async () => {
        const current = findMarker(previous.id);
        if (!current) return;
        session.updateTimelineMarker(previous.id, { time: previous.time, label: previous.label });
        selectedMarkerId = previous.id;
        dbState.setDirty();
        notifyMarkersChanged();
        renderTimeline?.(true);
        void reconcileActiveLoopWithMarkers();
      },
    });
    notifyMarkersChanged();
    void reconcileActiveLoopWithMarkers();
    return true;
  }

  function deleteSelectedMarker(): boolean {
    const session = sessionRef.current;
    const selection = appState.getSnapshot().resourceSelection;
    const markerId = selectedMarkerId;
    if (!session || !canDeleteSelectedTimelineMarker(markerId, selection) || markerId === null) return false;
    const deletedMarker = session.deleteTimelineMarker(markerId);
    dbState.setDirty();
    selectedMarkerId = null;
    undoManager.push({
      label: `Delete marker ${deletedMarker.id}`,
      undo: async () => {
        session.restoreTimelineMarker(deletedMarker);
        selectedMarkerId = deletedMarker.id;
        dbState.setDirty();
        notifyMarkersChanged();
        renderTimeline?.(true);
        void reconcileActiveLoopWithMarkers();
      },
    });
    notifyMarkersChanged();
    renderTimeline?.(true);
    void reconcileActiveLoopWithMarkers();
    return true;
  }

  function requestMarkersPanelSelection(markerId: number): void {
    window.dispatchEvent(new CustomEvent('cacablu:open-markers-panel', {
      detail: { markerId },
    }));
  }

  async function applyActiveLoopFromTime(clickedTime: number): Promise<void> {
    if (state.transport.loop) {
      state.transport.loop = null;
      appState.setActiveLoop(null);
      renderTimeline?.(true);

      try {
        await phoenixLoop.clearLoop();
      } catch (err) {
        appState.addEvent({
          severity: 'error',
          source: 'Phoenix runtime loop',
          description: err instanceof Error ? err.message : 'Could not clear Phoenix runtime loop.',
        });
      }
      return;
    }

    const markers = sessionRef.current?.data.markers ?? [];
    const interval = computeLoopIntervalFromMarkers(markers, clickedTime, 0, state.transport.duration);
    if (!interval) return;

    state.transport.loop = { start: interval.startTime, end: interval.endTime };
    appState.setActiveLoop(interval);
    state.transport.currentTime = interval.startTime;
    runtimeAnchorTime = interval.startTime;
    runtimeAnchorTimestamp = performance.now();
    renderTimeline?.(true);

    const loopRequest = phoenixLoop.putLoop(interval);
    if (connection.isConnected()) {
      connection.send({ type: 'runtime.seek', time: interval.startTime });
    }

    try {
      await loopRequest;
      // Confirm the position after Phoenix has applied the loop too. This
      // prevents an in-flight runtime update from restoring the clicked time.
      if (connection.isConnected()) {
        connection.send({ type: 'runtime.seek', time: interval.startTime });
      }
    } catch (err) {
      appState.addEvent({
        severity: 'error',
        source: 'Phoenix runtime loop',
        description: err instanceof Error ? err.message : 'Could not update Phoenix runtime loop.',
      });
    }
  }

  async function reconcileActiveLoopWithMarkers(referenceTime?: number): Promise<void> {
    const activeLoop = state.transport.loop;
    if (!activeLoop) return;

    const markers = sessionRef.current?.data.markers ?? [];
    const loopReferenceTime = referenceTime !== undefined && Number.isFinite(referenceTime)
      ? referenceTime
      : (activeLoop.start + activeLoop.end) / 2;
    const interval = computeLoopIntervalFromMarkers(markers, loopReferenceTime, 0, state.transport.duration);
    if (!interval || (interval.startTime === activeLoop.start && interval.endTime === activeLoop.end)) return;

    state.transport.loop = { start: interval.startTime, end: interval.endTime };
    appState.setActiveLoop(interval);
    renderTimeline?.(true);

    try {
      await phoenixLoop.putLoop(interval);
    } catch (err) {
      appState.addEvent({
        severity: 'error',
        source: 'Phoenix runtime loop',
        description: err instanceof Error ? err.message : 'Could not update Phoenix runtime loop.',
      });
    }
  }

  function commitBarMove(next: BarDragState): boolean {
    return commitBarPlacementChange(
      next.barId,
      next.currentStart,
      next.currentEnd,
      next.currentLayer,
      'Move',
    );
  }

  function commitBarResize(next: BarResizeState): boolean {
    if (next.blocked || next.currentPlacements.length !== next.originals.length) return false;
    const bars = next.currentPlacements
      .map((placement) => findBar(placement.id))
      .filter((bar): bar is DbBar => Boolean(bar));
    if (bars.length !== next.currentPlacements.length || bars.length === 0) return false;
    if (wouldResizeSetOverlap(next.currentPlacements)) return false;

    const changed = next.currentPlacements.some((placement) => {
      const original = next.originals.find((candidate) => candidate.id === placement.id);
      return Boolean(original && (
        original.startTime !== placement.startTime || original.endTime !== placement.endTime
      ));
    });
    if (!changed) return false;

    const previous = next.originals.map((original) => ({ ...original }));
    const resizedIds = previous.map((bar) => bar.id);
    for (const placement of next.currentPlacements) {
      const bar = findBar(placement.id);
      if (bar) applyBarPlacement(bar, placement.startTime, placement.endTime, placement.layer);
    }
    const selection = resizedIds.length === 1
      ? { kind: 'bar' as const, id: resizedIds[0] }
      : { kind: 'bars' as const, ids: resizedIds };
    appState.setResourceSelection(selection);
    if (!suppressUndoRegistration) {
      undoManager.push({
        label: resizedIds.length === 1 ? `Resize bar ${resizedIds[0]}` : `Resize ${resizedIds.length} bars`,
        undo: async () => {
          if (wouldResizeSetOverlap(previous)) {
            appState.addEvent({
              severity: 'warning',
              source: 'Timeline undo',
              description: `Could not undo resize for ${resizedIds.length} bar(s) because the original range is occupied.`,
            });
            return;
          }

          suppressUndoRegistration = true;
          try {
            for (const original of previous) {
              const bar = findBar(original.id);
              if (bar) applyBarPlacement(bar, original.startTime, original.endTime, original.layer);
            }
          } finally {
            suppressUndoRegistration = false;
          }
          appState.setResourceSelection(selection);
          loadFromDb({ preserveTransport: true });
          renderTimeline?.(true);
          notifyBarPlacementPreview(previous);
          scheduleMovedBarsSync(resizedIds, MOVE_SYNC_DELAY_MS);
        },
      });
    }
    scheduleMovedBarsSync(resizedIds, MOVE_SYNC_DELAY_MS);
    return true;
  }

  function commitBarPlacementChange(
    barId: number,
    startTime: number,
    endTime: number,
    layer: number,
    operation: 'Move' | 'Resize',
  ): boolean {
    const session = sessionRef.current;
    const bar = findBar(barId);
    if (!session || !bar) return false;
    if (
      bar.startTime === startTime &&
      bar.endTime === endTime &&
      bar.layer === layer
    ) {
      return false;
    }

    const previous = {
      startTime: bar.startTime,
      endTime: bar.endTime,
      layer: bar.layer,
    };
    const movedBarId = bar.id;
    applyBarPlacement(bar, startTime, endTime, layer);
    appState.setResourceSelection({ kind: 'bar', id: bar.id });
    if (!suppressUndoRegistration) {
      undoManager.push({
        label: `${operation} bar ${movedBarId}`,
        undo: async () => {
          const current = findBar(movedBarId);
          if (!current) return;
          if (wouldOverlap(movedBarId, previous.layer, previous.startTime, previous.endTime)) {
            appState.addEvent({
              severity: 'warning',
              source: 'Timeline undo',
              subjectId: String(movedBarId),
              description: `Could not undo ${operation.toLowerCase()} for bar ${movedBarId} because the original range is occupied.`,
            });
            return;
          }

          suppressUndoRegistration = true;
          try {
            applyBarPlacement(current, previous.startTime, previous.endTime, previous.layer);
          } finally {
            suppressUndoRegistration = false;
          }
          appState.setResourceSelection({ kind: 'bar', id: movedBarId });
          loadFromDb({ preserveTransport: true });
          renderTimeline?.(true);
          notifyBarPlacementPreview([{ id: movedBarId, ...previous }]);
          scheduleMovedBarSync(movedBarId, MOVE_SYNC_DELAY_MS);
        },
      });
    }
    scheduleMovedBarSync(bar.id, MOVE_SYNC_DELAY_MS);
    return true;
  }

  function commitGroupBarMove(next: GroupBarDragState): boolean {
    const bars = next.originals
      .map((original) => findBar(original.id))
      .filter((bar): bar is DbBar => Boolean(bar));
    if (bars.length !== next.originals.length || bars.length === 0) return false;

    const nextBars = next.originals.map((original) => ({
      id: original.id,
      startTime: original.startTime + next.currentTimeDelta,
      endTime: original.endTime + next.currentTimeDelta,
      layer: original.layer + next.currentLayerDelta,
    }));
    if (!hasValidGroupLayers(nextBars) || wouldGroupOverlap(nextBars)) return false;

    const changed = nextBars.some((bar) => {
      const original = next.originals.find((candidate) => candidate.id === bar.id);
      return Boolean(original && (
        original.startTime !== bar.startTime ||
        original.endTime !== bar.endTime ||
        original.layer !== bar.layer
      ));
    });
    if (!changed) return false;

    const previous = next.originals.map((original) => ({ ...original }));
    const movedIds = previous.map((bar) => bar.id);
    for (const target of nextBars) {
      const bar = findBar(target.id);
      if (bar) applyBarPlacement(bar, target.startTime, target.endTime, target.layer);
    }
    appState.setResourceSelection(movedIds.length === 1 ? { kind: 'bar', id: movedIds[0] } : { kind: 'bars', ids: movedIds });
    if (!suppressUndoRegistration) {
      undoManager.push({
        label: `Move ${movedIds.length} bars`,
        undo: async () => {
          if (wouldGroupOverlap(previous) || !hasValidGroupLayers(previous)) {
            appState.addEvent({
              severity: 'warning',
              source: 'Timeline undo',
              description: `Could not undo move for ${movedIds.length} bars because the original range is occupied.`,
            });
            return;
          }

          suppressUndoRegistration = true;
          try {
            for (const original of previous) {
              const bar = findBar(original.id);
              if (bar) applyBarPlacement(bar, original.startTime, original.endTime, original.layer);
            }
          } finally {
            suppressUndoRegistration = false;
          }
          appState.setResourceSelection(movedIds.length === 1 ? { kind: 'bar', id: movedIds[0] } : { kind: 'bars', ids: movedIds });
          loadFromDb({ preserveTransport: true });
          renderTimeline?.(true);
          notifyBarPlacementPreview(previous);
          scheduleMovedBarsSync(movedIds, MOVE_SYNC_DELAY_MS);
        },
      });
    }
    scheduleMovedBarsSync(movedIds, MOVE_SYNC_DELAY_MS);
    return true;
  }

  function scheduleMovedBarSync(barId: number, delayMs: number): void {
    scheduleMovedBarsSync([barId], delayMs);
  }

  function scheduleMovedBarsSync(barIds: number[], delayMs: number): void {
    for (const barId of barIds) {
      pendingMovedBarIds.add(barId);
    }
    if (moveSyncTimeout !== null) {
      window.clearTimeout(moveSyncTimeout);
    }
    moveSyncTimeout = window.setTimeout(() => {
      moveSyncTimeout = null;
      const barsToSync = [...pendingMovedBarIds];
      pendingMovedBarIds.clear();
      for (const barToSync of barsToSync) {
        void syncMovedBarToPhoenix(barToSync);
      }
    }, delayMs);
  }

  function deferMovedBarsSyncForTransport(): void {
    if (moveSyncTimeout !== null && pendingMovedBarIds.size > 0) {
      scheduleMovedBarsSync([...pendingMovedBarIds], TRANSPORT_SYNC_GRACE_MS);
    }
  }

  async function syncMovedBarToPhoenix(barId: number): Promise<void> {
    const session = sessionRef.current;
    if (!session) return;

    if (!connection.isConnected()) {
      return;
    }

    try {
      await primePhoenixLogEvents(phoenixLogs);
      const result = await syncProjectBarToPhoenix(session.data, barId, phoenixSections);
      const logResult = await recordPhoenixLogsAsEvents(appState, phoenixLogs);
      applySingleBarSyncErrorState(barId, result.issues, logResult);
      recordSectionIssues(result.issues);
    } catch (err) {
      if (err instanceof ProjectSectionSyncError) {
        await recordPhoenixLogsAsEvents(appState, phoenixLogs);
        recordSectionIssues(err.issues);
        return;
      }

      await recordPhoenixLogsAsEvents(appState, phoenixLogs);
      appState.addEvent({
        severity: 'error',
        source: 'Phoenix section sync',
        subjectId: String(barId),
        description: err instanceof Error ? err.message : 'Could not sync moved timeline bar to Phoenix.',
      });
      appState.markSectionErrors([barId]);
    }
  }

  function recordSectionIssues(issues: ProjectSectionSyncError['issues']): void {
    if (issues.length === 0) return;
    appState.markSectionErrors(issues.map((issue) => issue.barId));
  }

  function applySingleBarSyncErrorState(
    barId: number,
    issues: ProjectSectionSyncError['issues'],
    logResult: Awaited<ReturnType<typeof recordPhoenixLogsAsEvents>>,
  ): void {
    const issueIds = new Set(issues.map((issue) => issue.barId));
    const logErrorIds = new Set(logResult.errorSubjectIds);
    if (logErrorIds.size > 0) {
      appState.markSectionErrors([...logErrorIds]);
    }

    const currentBarFailed =
      issueIds.has(barId) ||
      logErrorIds.has(barId) ||
      logResult.unassignedErrorCount > 0;

    if (currentBarFailed) {
      appState.markSectionErrors([barId]);
    } else {
      clearSectionErrors([barId]);
    }
  }

  function clearSectionErrors(barIds: number[]): void {
    appState.clearSectionErrors(barIds);
    appState.clearEventsForSubjects(
      barIds.map(String),
      ['Phoenix section sync', 'Phoenix asset impact', 'Phoenix log'],
    );
  }

  function suppressUpcomingClick(): void {
    suppressNextClick = true;
    if (suppressNextClickTimeout !== null) {
      window.clearTimeout(suppressNextClickTimeout);
    }
    suppressNextClickTimeout = window.setTimeout(() => {
      suppressNextClick = false;
      suppressNextClickTimeout = null;
    }, 200);
  }

  function consumeSuppressedClick(): boolean {
    if (!suppressNextClick) return false;
    suppressNextClick = false;
    if (suppressNextClickTimeout !== null) {
      window.clearTimeout(suppressNextClickTimeout);
      suppressNextClickTimeout = null;
    }
    return true;
  }

  return createContentRenderer((element) => {
    element.className = 'panel panel--timeline';
    element.tabIndex = 0;

    const updatePlayhead = (): void => {
      const playhead = element.querySelector<HTMLElement>('.timeline-panel__playhead');
      if (!playhead) {
        return;
      }
      playhead.hidden = false;

      const viewport = element.querySelector<HTMLElement>('.timeline-panel__viewport');
      const playheadLeft = state.transport.currentTime * state.viewport.pixelsPerSecond * state.viewport.zoom;
      playhead.style.left = `${playheadLeft}px`;
      if (viewport) {
        playhead.style.top = `${viewport.scrollTop}px`;
        playhead.style.height = `${viewport.clientHeight}px`;
      }

      const label = playhead.querySelector('span');
      if (label) {
        label.textContent = `${formatTime(state.transport.currentTime)}s`;
      }
    };

    const updateActiveClipStates = (): void => {
      const connected = connection.isConnected();
      const erroredBarIds = getErroredSectionBarIds();
      const clipsByBarId = new Map<number, { start: number; end: number }>();
      for (const clip of state.clips) {
        const dbId = typeof clip.metadata?.dbId === 'number' ? clip.metadata.dbId : null;
        if (dbId !== null) clipsByBarId.set(dbId, { start: clip.start, end: clip.end });
      }

      for (const clipElement of element.querySelectorAll<HTMLElement>('.timeline-panel__clip[data-bar-id]')) {
        const dbId = Number(clipElement.dataset.barId);
        const clip = Number.isInteger(dbId) ? clipsByBarId.get(dbId) : null;
        const isActive = Boolean(
          connected &&
          clip &&
          !erroredBarIds.has(dbId) &&
          state.transport.currentTime >= clip.start &&
          state.transport.currentTime < clip.end,
        );
        clipElement.classList.toggle('is-active', isActive);
      }
    };

    const updatePlaybackVisualState = (): void => {
      const panel = element.querySelector<HTMLElement>('.timeline-panel');
      panel?.classList.toggle('is-playing', state.transport.isPlaying);

      const playButton = element.querySelector<HTMLButtonElement>('[data-action="play"]');
      if (!playButton) {
        return;
      }

      const playTitle = state.transport.isPlaying ? 'Pause' : 'Play';
      playButton.title = playTitle;
      playButton.setAttribute('aria-label', playTitle);

      const icon = playButton.querySelector('svg');
      if (icon) {
        icon.innerHTML = state.transport.isPlaying
          ? '<path d="M6 5h4v14H6zM14 5h4v14h-4z" />'
          : '<path d="M7 5v14l11-7z" />';
      }
    };

    const render = (force = false): void => {
      const transportDisabled = !connection.isConnected();
      const connected = !transportDisabled;
      const snapshot = appState.getSnapshot();
      const selectedBarIds = getSelectedBarIds();
      const boxSelectedBarIds = new Set(boxSelectionState?.selectedIds ?? []);
      const selectionSignature = getSelectionSignature(selectedBarIds);
      const displayTimelineIds = snapshot.displayTimelineIds;
      const erroredBarIds = getErroredSectionBarIds();
      const errorSignature = [...erroredBarIds].sort((a, b) => a - b).join(',');
      const markerSignature = getMarkerSignature();
      if (
        !force &&
        state.transport.duration === lastRenderedDuration &&
        connected === lastRenderedConnected &&
        selectionSignature === lastRenderedSelectionSignature &&
        errorSignature === lastRenderedErrorSignature &&
        displayTimelineIds === lastRenderedDisplayTimelineIds &&
        snapshot.timelinePasteLayer === lastRenderedPasteLayer &&
        markerSignature === lastRenderedMarkerSignature
      ) {
        updatePlaybackVisualState();
        updatePlayhead();
        updateActiveClipStates();
        return;
      }

      lastRenderedDuration = state.transport.duration;
      lastRenderedConnected = connected;
      lastRenderedSelectionSignature = selectionSignature;
      lastRenderedErrorSignature = errorSignature;
      lastRenderedDisplayTimelineIds = displayTimelineIds;
      lastRenderedPasteLayer = snapshot.timelinePasteLayer;
      lastRenderedMarkerSignature = markerSignature;

      const effectivePixelsPerSecond = state.viewport.pixelsPerSecond * state.viewport.zoom;
      const markers = sessionRef.current?.data.markers ?? [];
      const playTitle = state.transport.isPlaying ? 'Pause' : 'Play';
      const previousViewport = element.querySelector<HTMLElement>('.timeline-panel__viewport');
      if (previousViewport) {
        ensureVisibleLayerSurface(previousViewport);
      }
      const previousScrollLeft = previousViewport?.scrollLeft ?? lastViewportScrollLeft;
      const previousScrollTop = previousViewport?.scrollTop ?? lastViewportScrollTop;
      const viewportWidth = previousViewport?.clientWidth ?? element.clientWidth;
      const playheadLeft = state.transport.currentTime * effectivePixelsPerSecond;
      const contentWidth = getTimelineContentEnd() * effectivePixelsPerSecond;
      const timelineWidth = Math.max(
        contentWidth + viewportWidth * TIMELINE_HORIZONTAL_TAIL_VIEWPORTS,
        viewportWidth,
      );
      const editingSurfaceDuration = timelineWidth / effectivePixelsPerSecond;
      const markerStep = getMarkerStep(effectivePixelsPerSecond);
      const markerCount = Math.floor(editingSurfaceDuration / markerStep) + 1;
      const activeLoop = state.transport.loop ? normalizeRange(state.transport.loop) : null;
      const loopLeft = activeLoop ? activeLoop.start * effectivePixelsPerSecond : 0;
      const loopWidth = activeLoop ? Math.max((activeLoop.end - activeLoop.start) * effectivePixelsPerSecond, 1) : 0;
      const lanesHeight = state.tracks.reduce((height, track) => height + track.height, 0);
      element.innerHTML = `
        <div class="timeline-panel ${state.transport.isPlaying ? 'is-playing' : ''}">
          <div class="timeline-panel__body">
            <div class="timeline-panel__viewport">
              <div class="timeline-panel__ruler" style="width:${timelineWidth}px">
                ${activeLoop
                  ? `<div class="timeline-panel__loop-range timeline-panel__loop-range--lower" style="left:${loopLeft}px;width:${loopWidth}px"></div>`
                  : ''}
                ${Array.from({ length: markerCount }, (_, index) => {
                  const time = index * markerStep;
                  const left = time * effectivePixelsPerSecond;
                  return `<span class="timeline-panel__marker" style="left:${left}px"><i>${formatTime(time)}s</i></span>`;
                }).join('')}
                ${markers.map((marker) => {
                  const left = marker.time * effectivePixelsPerSecond;
                  const title = marker.label.trim()
                    ? `${marker.label.trim()} (${formatTime(marker.time)}s)`
                    : `${formatTime(marker.time)}s`;
                  const label = marker.label.trim();
                  const isEnabled = marker.enabled !== false;
                  const isSelected = selectedMarkerId === marker.id;
                  const isDragging = markerDragState?.markerId === marker.id;
                  const isSnapTarget = resizeState?.snapMarkerId === marker.id;
                  return `<button type="button" class="timeline-panel__loop-marker ${isEnabled ? '' : 'is-disabled'} ${isSelected ? 'is-selected' : ''} ${isDragging ? 'is-dragging' : ''} ${isSnapTarget ? 'is-snap-target' : ''}" data-marker-id="${marker.id}" style="left:${left}px" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">${label ? `<span>${escapeHtml(label)}</span>` : ''}</button>`;
                }).join('')}
              </div>

              <div class="timeline-panel__grid" style="width:${timelineWidth}px;height:${lanesHeight}px">
                ${Array.from({ length: markerCount }, (_, index) => {
                  const left = index * markerStep * effectivePixelsPerSecond;
                  return `<span class="timeline-panel__grid-line" style="left:${left}px"></span>`;
                }).join('')}
                ${markers.map((marker) => {
                  const left = marker.time * effectivePixelsPerSecond;
                  const isEnabled = marker.enabled !== false;
                  const isSelected = selectedMarkerId === marker.id;
                  const isSnapTarget = resizeState?.snapMarkerId === marker.id;
                  return `<span class="timeline-panel__loop-guide ${isEnabled ? '' : 'is-disabled'} ${isSelected ? 'is-selected' : ''} ${isSnapTarget ? 'is-snap-target' : ''}" data-marker-guide-id="${marker.id}" style="left:${left}px"></span>`;
                }).join('')}
              </div>

              <div class="timeline-panel__playhead" style="left:${playheadLeft}px">
                <span>${formatTime(state.transport.currentTime)}s</span>
              </div>
              ${boxSelectionState?.hasMoved
                ? `<div class="timeline-panel__selection-box" style="${getBoxSelectionStyle()}"></div>`
                : ''}
              ${emptyBarCreationState?.hasMoved
                ? `<div class="timeline-panel__new-bar-preview" style="${getEmptyBarCreationStyle()}"></div>`
                : ''}

              <div class="timeline-panel__lanes" style="width:${timelineWidth}px">
                ${state.tracks
                  .map((track) => {
                    const trackClips = state.clips
                      .filter((clip) => clip.trackId === track.id)
                      .sort((a, b) => a.start - b.start);

                    return `
                      <div class="timeline-panel__lane ${snapshot.timelinePasteLayer === getLayerFromTrackId(track.id) ? 'is-paste-target is-layer-selected' : ''}" data-layer="${getLayerFromTrackId(track.id)}" style="height:${track.height}px">
                        ${trackClips
                          .map((clip) => {
                            const left = clip.start * state.viewport.pixelsPerSecond * state.viewport.zoom;
                            const rawWidth = Math.max((clip.end - clip.start) * state.viewport.pixelsPerSecond * state.viewport.zoom, 0);
                            const width = Math.max(rawWidth - 1, 1);
                            const isCompact = rawWidth < 8;
                            const dbId = typeof clip.metadata?.dbId === 'number' ? clip.metadata.dbId : null;
                            const isEnabled = clip.enabled;
                            const isBoxSelected = dbId !== null && boxSelectedBarIds.has(dbId);
                            const isSelected = dbId !== null && (selectedBarIds.has(dbId) || isBoxSelected);
                            const isMovable = dbId !== null && (
                              (snapshot.resourceSelection.kind === 'bar' && snapshot.resourceSelection.id === dbId) ||
                              (snapshot.resourceSelection.kind === 'bars' && snapshot.resourceSelection.ids.includes(dbId))
                            );
                            const hasError = dbId !== null && erroredBarIds.has(dbId);
                            const isActive =
                              connected &&
                              isEnabled &&
                              !hasError &&
                              state.transport.currentTime >= clip.start &&
                              state.transport.currentTime < clip.end;
                            const isResizing = dbId !== null && Boolean(resizeState?.originals.some((bar) => bar.id === dbId));
                            const isDragging = dbId !== null && (dragState?.barId === dbId || isResizing || groupDragState?.barIds.includes(dbId));
                            const isBlocked = isDragging && (dragState?.blocked || resizeState?.blocked || groupDragState?.blocked);
                            const isSnapped = isResizing && resizeState?.snapMarkerId !== null;
                            const label = displayTimelineIds && dbId !== null && clip.label ? `${dbId} ${clip.label}` : clip.label;

                            return `
                              <article class="timeline-panel__clip ${isActive ? 'is-active' : ''} ${isEnabled ? '' : 'is-disabled'} ${isCompact ? 'is-compact' : ''} ${isSelected ? 'is-selected' : ''} ${isBoxSelected ? 'is-box-selected' : ''} ${isMovable ? 'is-movable' : ''} ${hasError ? 'has-error' : ''} ${isDragging ? 'is-dragging' : ''} ${isBlocked ? 'is-blocked' : ''} ${isSnapped ? `is-snapped is-snapped-${resizeState?.edge}` : ''}" data-bar-id="${dbId ?? ''}" tabindex="0" style="left:${left}px;width:${width}px;border-color:${clip.color ?? CLIP_COLOR}">
                                <span class="timeline-panel__clip-resize-handle timeline-panel__clip-resize-handle--start" data-resize-edge="start" aria-hidden="true"></span>
                                <span class="timeline-panel__clip-label">${label}</span>
                                <span class="timeline-panel__clip-resize-handle timeline-panel__clip-resize-handle--end" data-resize-edge="end" aria-hidden="true"></span>
                              </article>
                            `;
                          })
                          .join('')}
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </div>
          </div>

          <footer class="timeline-panel__transport-bar">
            <button data-action="start" title="Go to beginning" aria-label="Go to beginning" ${transportDisabled ? 'disabled' : ''}>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M6 5h2v14H6zM18 5L8 12l10 7V5z" />
              </svg>
            </button>
            <button data-action="rewind" title="Rewind" aria-label="Rewind" ${transportDisabled ? 'disabled' : ''}>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M19 5 9 12l10 7V5zM11 5 1 12l10 7V5z" />
              </svg>
            </button>
            <button data-action="play" class="timeline-panel__transport-main" title="${playTitle}" aria-label="${playTitle}" ${transportDisabled ? 'disabled' : ''}>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                ${state.transport.isPlaying
                  ? '<path d="M6 5h4v14H6zM14 5h4v14h-4z" />'
                  : '<path d="M7 5v14l11-7z" />'}
              </svg>
            </button>
            <button data-action="forward" title="Forward" aria-label="Forward" ${transportDisabled ? 'disabled' : ''}>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M13 5 23 12 13 19V5zM5 5 15 12 5 19V5z" />
              </svg>
            </button>
            <button data-action="end" title="Go to end" aria-label="Go to end" ${transportDisabled ? 'disabled' : ''}>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M16 5h2v14h-2zM6 5v14l10-7z" />
              </svg>
            </button>
          </footer>
        </div>
      `;

      const nextViewport = element.querySelector<HTMLElement>('.timeline-panel__viewport');
      if (nextViewport) {
        nextViewport.scrollLeft = previousScrollLeft;
        nextViewport.scrollTop = previousScrollTop;
        lastViewportScrollLeft = previousScrollLeft;
        lastViewportScrollTop = previousScrollTop;
        timelineScrollMemory.left = previousScrollLeft;
        timelineScrollMemory.top = previousScrollTop;
        requestAnimationFrame(() => {
          const refreshedViewport = element.querySelector<HTMLElement>('.timeline-panel__viewport');
          if (!refreshedViewport) return;
          refreshedViewport.scrollLeft = timelineScrollMemory.left;
          refreshedViewport.scrollTop = timelineScrollMemory.top;
        });
      }
      updatePlayhead();
      updateActiveClipStates();
    };
    renderTimeline = render;

    const handleAction = (action: string): void => {
      deferMovedBarsSyncForTransport();

      if (!connection.isConnected()) {
        render();
        return;
      }

      if (action === 'play') {
        connection.send({ type: 'runtime.toggle' });
        return;
      }

      if (action === 'start') {
        const time = getTransportBeginningTime(state.transport.loop
          ? { startTime: state.transport.loop.start, endTime: state.transport.loop.end }
          : null);
        runtimeAnchorTime = time;
        runtimeAnchorTimestamp = performance.now();
        state.transport.currentTime = time;
        updatePlayhead();
        connection.send({ type: 'runtime.seek', time });
        return;
      }

      if (action === 'rewind') {
        const time = Math.max(state.transport.currentTime - TRANSPORT_STEP_SECONDS, 0);
        runtimeAnchorTime = time;
        runtimeAnchorTimestamp = performance.now();
        state.transport.currentTime = time;
        updatePlayhead();
        connection.send({ type: 'runtime.seek', time });
        return;
      }

      if (action === 'forward') {
        const time = Math.min(state.transport.currentTime + TRANSPORT_STEP_SECONDS, state.transport.duration);
        runtimeAnchorTime = time;
        runtimeAnchorTimestamp = performance.now();
        state.transport.currentTime = time;
        updatePlayhead();
        connection.send({ type: 'runtime.seek', time });
        return;
      }

      if (action === 'end') {
        runtimeAnchorTime = state.transport.duration;
        runtimeAnchorTimestamp = performance.now();
        state.transport.currentTime = state.transport.duration;
        updatePlayhead();
        connection.send({ type: 'runtime.seek', time: state.transport.duration });
      }
    };

    const tick = (): void => {
      if (connection.isConnected()) {
        if (state.transport.isPlaying) {
          const elapsedSeconds = (performance.now() - runtimeAnchorTimestamp) / 1000;
          const projectedTime = runtimeAnchorTime + elapsedSeconds * state.transport.playbackRate;
          state.transport.currentTime = state.transport.loop
            ? wrapTimeWithinLoop(projectedTime, {
                startTime: state.transport.loop.start,
                endTime: state.transport.loop.end,
              })
            : Math.min(Math.max(projectedTime, 0), state.transport.duration);
          updatePlayhead();
        }

        requestAnimationFrame(tick);
        return;
      }

      if (state.transport.isPlaying) {
        state.transport.isPlaying = false;
        runtimeAnchorTime = state.transport.currentTime;
        runtimeAnchorTimestamp = performance.now();
        render();
      }
      requestAnimationFrame(tick);
    };

    let lastDbStatus = dbState.getSnapshot().status;
    let lastDbFileName = dbState.getSnapshot().fileName;
    if (lastDbStatus === 'open') {
      loadFromDb();
    }
    dbState.subscribe((snapshot) => {
      const previousStatus = lastDbStatus;
      const fileChanged = snapshot.fileName !== lastDbFileName;
      lastDbStatus = snapshot.status;
      lastDbFileName = snapshot.fileName;

      if (snapshot.status === 'open') {
        if (fileChanged || (previousStatus !== 'open' && previousStatus !== 'saving')) {
          loadFromDb();
        }
        render(true);
        return;
      } else if (!isProjectReady()) {
        resetToEmptyProject();
        render(true);
        return;
      }
      render();
    });

    connection.subscribeRuntime((runtime) => {
      const duration = state.transport.duration;

      const boundedRuntimeTime = Math.min(Math.max(runtime.time, 0), Math.max(duration, 0));
      state.transport.currentTime = state.transport.loop
        ? wrapTimeWithinLoop(boundedRuntimeTime, {
            startTime: state.transport.loop.start,
            endTime: state.transport.loop.end,
          })
        : boundedRuntimeTime;
      runtimeAnchorTime = state.transport.currentTime;
      runtimeAnchorTimestamp = performance.now();

      if (runtime.playing !== null) {
        state.transport.isPlaying = runtime.playing;
        if (!runtime.playing) {
          runtimeAnchorTime = state.transport.currentTime;
          runtimeAnchorTimestamp = performance.now();
        }
      }

      render();
    });

    appState.subscribe((snapshot) => {
      state.transport.loop = snapshot.activeLoop
        ? { start: snapshot.activeLoop.startTime, end: snapshot.activeLoop.endTime }
        : null;
      if (selectedMarkerId !== null && hasSelectedTimelineBars(snapshot.resourceSelection)) {
        selectedMarkerId = null;
      }
      if (snapshot.connectionStatus !== 'connected' && state.transport.isPlaying) {
        state.transport.isPlaying = false;
        runtimeAnchorTime = state.transport.currentTime;
        runtimeAnchorTimestamp = performance.now();
      }
      const nextSignature = [
        snapshot.connectionStatus,
        snapshot.displayTimelineIds ? 'ids' : 'no-ids',
        snapshot.resourceSelection.kind === 'bar'
          ? `bar:${snapshot.resourceSelection.id}`
          : snapshot.resourceSelection.kind === 'bars'
            ? `bars:${[...snapshot.resourceSelection.ids].sort((a, b) => a - b).join(',')}`
            : 'none',
        snapshot.sectionErrorIds.join(','),
        snapshot.timelinePasteLayer === null ? 'no-paste-layer' : `paste-layer:${snapshot.timelinePasteLayer}`,
        snapshot.activeLoop ? `loop:${snapshot.activeLoop.startTime}:${snapshot.activeLoop.endTime}` : 'no-loop',
      ].join('|');
      if (nextSignature === lastAppTimelineSignature) return;
      lastAppTimelineSignature = nextSignature;
      render();
    });

    let surfaceResizeFrame: number | null = null;
    const reconcileVisibleLayerSurface = (): void => {
      surfaceResizeFrame = null;
      const viewport = element.querySelector<HTMLElement>('.timeline-panel__viewport');
      if (viewport && ensureVisibleLayerSurface(viewport)) {
        render(true);
      }
    };
    const scheduleVisibleLayerSurfaceReconciliation = (): void => {
      if (surfaceResizeFrame !== null) return;
      surfaceResizeFrame = window.requestAnimationFrame(reconcileVisibleLayerSurface);
    };
    const surfaceResizeObserver = new ResizeObserver(scheduleVisibleLayerSurfaceReconciliation);
    surfaceResizeObserver.observe(element);

    render();
    scheduleVisibleLayerSurfaceReconciliation();
    requestAnimationFrame(tick);

    function beginDrag(event: PointerEvent): void {
      if (event.button !== 0 || !isProjectReady()) {
        return;
      }

      const interactionTarget = event.target as HTMLElement | null;
      const interactionViewport = interactionTarget?.closest<HTMLElement>('.timeline-panel__viewport');
      if (
        interactionViewport
        && isTimelineViewportScrollbarInteraction(interactionViewport, event.clientX, event.clientY)
      ) {
        return;
      }

      if (interactionViewport) {
        appState.setActivePanel('timeline');
        // Timeline rendering replaces lane and bar nodes after selection. Keep
        // keyboard ownership on the stable panel root so Ctrl+C/Ctrl+V still
        // target the Timeline after an ordinary pointer click.
        element.focus({ preventScroll: true });
      }

      const markerElement = interactionTarget?.closest<HTMLElement>('[data-marker-id]');
      if (markerElement?.dataset.markerId) {
        const markerId = Number(markerElement.dataset.markerId);
        const marker = Number.isInteger(markerId) ? findMarker(markerId) : null;
        if (!marker) return;
        const now = performance.now();
        const isDoubleClick = lastMarkerPointerDown?.markerId === markerId
          && now - lastMarkerPointerDown.timestamp <= MARKER_DOUBLE_CLICK_MS;
        lastMarkerPointerDown = { markerId, timestamp: now };
        if (isDoubleClick) {
          selectedMarkerId = markerId;
          appState.clearResourceSelection();
          requestMarkersPanelSelection(markerId);
          render(true);
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        markerDragState = {
          pointerId: event.pointerId,
          markerId,
          startClientX: event.clientX,
          originTime: marker.time,
          currentTime: marker.time,
          hasMoved: false,
        };
        selectedMarkerId = markerId;
        markerElement.setPointerCapture(event.pointerId);
        render(true);
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      const clip = interactionTarget?.closest<HTMLElement>('[data-bar-id]');
      if (!clip?.dataset.barId) {
        if (event.shiftKey) {
          beginBoxSelection(event);
        } else {
          beginEmptyBarCreation(event);
        }
        return;
      }

      const barId = Number(clip.dataset.barId);
      const selection = appState.getSnapshot().resourceSelection;
      if (!Number.isInteger(barId)) {
        return;
      }

      const bar = findBar(barId);
      if (!bar) return;

      // A marker can remain selected internally after an earlier interaction.
      // Once a bar owns the selection, it must also own the Delete shortcut.
      selectedMarkerId = null;

      const resizeEdge = interactionTarget?.closest<HTMLElement>('[data-resize-edge]')?.dataset.resizeEdge;
      if (resizeEdge === 'start' || resizeEdge === 'end') {
        const resizingCurrentSelection = selection.kind === 'bars' && selection.ids.includes(barId);
        const selectedBars = resizingCurrentSelection
          ? selection.ids
            .map((id) => findBar(id))
            .filter((selectedBar): selectedBar is DbBar => Boolean(selectedBar))
          : [bar];
        const originals = selectedBars.map((selectedBar) => ({
          id: selectedBar.id,
          startTime: selectedBar.startTime,
          endTime: selectedBar.endTime,
          layer: selectedBar.layer,
        }));
        resizeState = {
          pointerId: event.pointerId,
          barId,
          edge: resizeEdge,
          startClientX: event.clientX,
          lastClientX: event.clientX,
          originStart: bar.startTime,
          originEnd: bar.endTime,
          originals,
          currentPlacements: originals.map((original) => ({ ...original })),
          snapEnabled: event.shiftKey,
          snapMarkerId: null,
          toggleSelection: event.shiftKey,
          hasMoved: false,
          blocked: false,
        };
        element.setPointerCapture(event.pointerId);
        if (!event.shiftKey && !resizingCurrentSelection && (selection.kind !== 'bar' || selection.id !== barId)) {
          appState.setResourceSelection({ kind: 'bar', id: barId });
        }
        if (event.shiftKey) recomputeBarResize(event.clientX, true, true);
        event.preventDefault();
        return;
      }

      if (selection.kind === 'bars' && selection.ids.includes(barId)) {
        const originals = selection.ids
          .map((id) => findBar(id))
          .filter((selectedBar): selectedBar is DbBar => Boolean(selectedBar))
          .map((selectedBar) => ({
            id: selectedBar.id,
            startTime: selectedBar.startTime,
            endTime: selectedBar.endTime,
            layer: selectedBar.layer,
          }));
        if (originals.length === 0) return;

        groupDragState = {
          pointerId: event.pointerId,
          primaryBarId: barId,
          barIds: originals.map((original) => original.id),
          startClientX: event.clientX,
          startClientY: event.clientY,
          originPointerLayer: bar.layer,
          currentTimeDelta: 0,
          currentLayerDelta: 0,
          lockTime: event.shiftKey,
          originals,
          hasMoved: false,
          blocked: false,
        };
        element.setPointerCapture(event.pointerId);
        return;
      }

      dragState = {
        pointerId: event.pointerId,
        barId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        originStart: bar.startTime,
        originEnd: bar.endTime,
        originLayer: bar.layer,
        duration: Math.max(bar.endTime - bar.startTime, 0),
        currentStart: bar.startTime,
        currentEnd: bar.endTime,
        currentLayer: bar.layer,
        lockTime: event.shiftKey,
        hasMoved: false,
        blocked: false,
      };
      element.setPointerCapture(event.pointerId);
      if (!event.shiftKey && (selection.kind !== 'bar' || selection.id !== barId)) {
        appState.setResourceSelection({ kind: 'bar', id: barId });
      }
    }

    function beginBoxSelection(event: PointerEvent): void {
      const target = event.target as HTMLElement | null;
      const viewport = target?.closest<HTMLElement>('.timeline-panel__viewport');
      if (!viewport || target?.closest('[data-action], .timeline-panel__ruler')) {
        return;
      }

      const point = getTimelineContentPoint(viewport, event.clientX, event.clientY);
      boxSelectionState = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startX: point.x,
        startY: point.y,
        currentX: point.x,
        currentY: point.y,
        selectedIds: [],
        hasMoved: false,
      };
      // The viewport is replaced while rendering the selection preview. Keep
      // pointer capture on the stable panel root so pointerup can commit it.
      element.setPointerCapture(event.pointerId);
    }

    function beginEmptyBarCreation(event: PointerEvent): void {
      const target = event.target as HTMLElement | null;
      const viewport = target?.closest<HTMLElement>('.timeline-panel__viewport');
      if (!viewport || target?.closest('[data-action], .timeline-panel__ruler')) {
        return;
      }

      const point = getTimelineContentPoint(viewport, event.clientX, event.clientY);
      emptyBarCreationState = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startX: point.x,
        currentX: point.x,
        layer: getLayerAtPoint(event.clientX, event.clientY, 0),
        hasMoved: false,
      };
      // The viewport is replaced while rendering the creation preview. Keep
      // pointer capture on the stable panel root so pointerup can commit it.
      element.setPointerCapture(event.pointerId);
      appState.clearResourceSelection();
    }

    function updateDrag(event: PointerEvent): void {
      if (markerDragState && event.pointerId === markerDragState.pointerId) {
        updateMarkerDrag(event);
        return;
      }

      if (boxSelectionState && event.pointerId === boxSelectionState.pointerId) {
        updateBoxSelection(event);
        return;
      }

      if (emptyBarCreationState && event.pointerId === emptyBarCreationState.pointerId) {
        updateEmptyBarCreation(event);
        return;
      }

      if (resizeState && event.pointerId === resizeState.pointerId) {
        updateBarResize(event);
        return;
      }

      if (groupDragState && event.pointerId === groupDragState.pointerId) {
        updateGroupDrag(event);
        return;
      }

      if (!dragState || event.pointerId !== dragState.pointerId) {
        return;
      }

      const deltaX = event.clientX - dragState.startClientX;
      const deltaY = event.clientY - dragState.startClientY;
      if (!dragState.hasMoved && Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD_PX) {
        return;
      }

      event.preventDefault();
      const effectivePixelsPerSecond = state.viewport.pixelsPerSecond * state.viewport.zoom;
      if (!Number.isFinite(effectivePixelsPerSecond) || effectivePixelsPerSecond <= 0 || dragState.duration <= 0) {
        return;
      }

      dragState.hasMoved = true;
      if (event.shiftKey) dragState.lockTime = true;
      const targetLayer = getLayerAtPoint(event.clientX, event.clientY, dragState.originLayer);
      let nextStart = dragState.lockTime
        ? dragState.originStart
        : dragState.originStart + deltaX / effectivePixelsPerSecond;
      nextStart = Math.max(0, nextStart);
      const nextEnd = nextStart + dragState.duration;

      if (wouldOverlap(dragState.barId, targetLayer, nextStart, nextEnd)) {
        dragState.blocked = true;
        render(true);
        return;
      }

      dragState.currentStart = nextStart;
      dragState.currentEnd = nextEnd;
      dragState.currentLayer = targetLayer;
      dragState.blocked = false;
      applyDragPreview(dragState);
      notifyBarPlacementPreview([{
        id: dragState.barId,
        startTime: dragState.currentStart,
        endTime: dragState.currentEnd,
      }]);
      render(true);
    }

    function updateBarResize(event: PointerEvent): void {
      if (!resizeState) return;
      if (recomputeBarResize(event.clientX, event.shiftKey, false)) event.preventDefault();
    }

    function recomputeBarResize(clientX: number, snapEnabled: boolean, force: boolean): boolean {
      if (!resizeState) return false;
      const deltaX = clientX - resizeState.startClientX;
      resizeState.lastClientX = clientX;
      resizeState.snapEnabled = snapEnabled;
      if (!force && !resizeState.hasMoved && Math.abs(deltaX) < DRAG_THRESHOLD_PX) return false;

      const effectivePixelsPerSecond = state.viewport.pixelsPerSecond * state.viewport.zoom;
      if (!Number.isFinite(effectivePixelsPerSecond) || effectivePixelsPerSecond <= 0) return false;

      const minimumDuration = 1 / effectivePixelsPerSecond;
      const pointerEndpoint = (resizeState.edge === 'start' ? resizeState.originStart : resizeState.originEnd)
        + deltaX / effectivePixelsPerSecond;
      const maxTimelineTime = Number.POSITIVE_INFINITY;
      const snapTarget = snapEnabled
        ? resolveTimelineMarkerSnap(
          sessionRef.current?.data.markers ?? [],
          pointerEndpoint,
          effectivePixelsPerSecond,
          0,
          maxTimelineTime,
        )
        : null;
      resizeState.snapMarkerId = snapTarget?.id ?? null;

      let endpoint: number;
      if (resizeState.edge === 'start') {
        const latestStart = Math.min(...resizeState.originals.map((bar) => bar.endTime - minimumDuration));
        endpoint = snapTarget?.time ?? Math.min(Math.max(pointerEndpoint, 0), latestStart);
      } else {
        const earliestEnd = Math.max(...resizeState.originals.map((bar) => bar.startTime + minimumDuration));
        endpoint = snapTarget?.time ?? Math.max(pointerEndpoint, earliestEnd);
      }

      const nextPlacements = buildTimelineEdgeResizePlacements(resizeState.originals, resizeState.edge, endpoint);
      const hasPointerMovement = Math.abs(deltaX) >= DRAG_THRESHOLD_PX;
      const hasPlacementChange = nextPlacements.some((placement, index) => (
        placement.startTime !== resizeState?.originals[index].startTime
        || placement.endTime !== resizeState?.originals[index].endTime
      ));
      if (!resizeState.hasMoved && !hasPointerMovement && !hasPlacementChange) {
        render(true);
        return false;
      }

      resizeState.hasMoved = true;
      if (!isValidTimelineResizePlacementSet(nextPlacements, maxTimelineTime) || wouldResizeSetOverlap(nextPlacements)) {
        resizeState.blocked = true;
        render(true);
        return true;
      }
      resizeState.currentPlacements = nextPlacements;
      resizeState.blocked = false;
      applyResizePreview(resizeState);
      notifyBarPlacementPreview(nextPlacements);
      render(true);
      return true;
    }

    function updateGroupDrag(event: PointerEvent): void {
      if (!groupDragState) return;

      const deltaX = event.clientX - groupDragState.startClientX;
      const deltaY = event.clientY - groupDragState.startClientY;
      if (!groupDragState.hasMoved && Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD_PX) {
        return;
      }

      event.preventDefault();
      const effectivePixelsPerSecond = state.viewport.pixelsPerSecond * state.viewport.zoom;
      if (!Number.isFinite(effectivePixelsPerSecond) || effectivePixelsPerSecond <= 0) {
        return;
      }

      const targetLayer = getLayerAtPoint(event.clientX, event.clientY, groupDragState.originPointerLayer);
      if (event.shiftKey) groupDragState.lockTime = true;
      const layerDelta = targetLayer - groupDragState.originPointerLayer;
      const minStart = Math.min(...groupDragState.originals.map((bar) => bar.startTime));
      let timeDelta = groupDragState.lockTime ? 0 : deltaX / effectivePixelsPerSecond;
      timeDelta = Math.max(timeDelta, -minStart);

      const nextBars = groupDragState.originals.map((bar) => ({
        id: bar.id,
        startTime: bar.startTime + timeDelta,
        endTime: bar.endTime + timeDelta,
        layer: bar.layer + layerDelta,
      }));

      groupDragState.hasMoved = true;
      groupDragState.currentTimeDelta = timeDelta;
      groupDragState.currentLayerDelta = layerDelta;
      if (!hasValidGroupLayers(nextBars) || wouldGroupOverlap(nextBars)) {
        groupDragState.blocked = true;
        render(true);
        return;
      }

      groupDragState.blocked = false;
      applyGroupDragPreview(groupDragState, timeDelta, layerDelta);
      notifyBarPlacementPreview(nextBars);
      render(true);
    }

    function updateBoxSelection(event: PointerEvent): void {
      if (!boxSelectionState) return;

      const viewport = element.querySelector<HTMLElement>('.timeline-panel__viewport');
      if (!viewport) return;

      const deltaX = event.clientX - boxSelectionState.startClientX;
      const deltaY = event.clientY - boxSelectionState.startClientY;
      if (!boxSelectionState.hasMoved && Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD_PX) {
        return;
      }

      event.preventDefault();
      const point = getTimelineContentPoint(viewport, event.clientX, event.clientY);
      boxSelectionState.currentX = point.x;
      boxSelectionState.currentY = point.y;
      boxSelectionState.hasMoved = true;
      boxSelectionState.selectedIds = collectBarsInSelectionRect(viewport, boxSelectionState);
      render(true);
    }

    function updateEmptyBarCreation(event: PointerEvent): void {
      if (!emptyBarCreationState) return;

      const viewport = element.querySelector<HTMLElement>('.timeline-panel__viewport');
      if (!viewport) return;

      const deltaX = event.clientX - emptyBarCreationState.startClientX;
      const deltaY = event.clientY - emptyBarCreationState.startClientY;
      if (!emptyBarCreationState.hasMoved && Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD_PX) {
        return;
      }

      event.preventDefault();
      const point = getTimelineContentPoint(viewport, event.clientX, event.clientY);
      emptyBarCreationState.currentX = Math.max(0, point.x);
      emptyBarCreationState.hasMoved = true;
      render(true);
    }

    function updateMarkerDrag(event: PointerEvent): void {
      if (!markerDragState) return;
      const deltaX = event.clientX - markerDragState.startClientX;
      if (!markerDragState.hasMoved && Math.abs(deltaX) < DRAG_THRESHOLD_PX) {
        return;
      }

      const effectivePixelsPerSecond = state.viewport.pixelsPerSecond * state.viewport.zoom;
      if (!Number.isFinite(effectivePixelsPerSecond) || effectivePixelsPerSecond <= 0) {
        return;
      }

      markerDragState.hasMoved = true;
      markerDragState.currentTime = Math.min(
        Math.max(markerDragState.originTime + deltaX / effectivePixelsPerSecond, 0),
        state.transport.duration,
      );
      const marker = findMarker(markerDragState.markerId);
      if (marker) {
        marker.time = markerDragState.currentTime;
      }
      event.preventDefault();
      render(true);
    }

    function endDrag(event: PointerEvent): void {
      if (markerDragState && event.pointerId === markerDragState.pointerId) {
        endMarkerDrag();
        return;
      }

      if (boxSelectionState && event.pointerId === boxSelectionState.pointerId) {
        endBoxSelection();
        return;
      }

      if (emptyBarCreationState && event.pointerId === emptyBarCreationState.pointerId) {
        endEmptyBarCreation();
        return;
      }

      if (resizeState && event.pointerId === resizeState.pointerId) {
        endBarResize();
        return;
      }

      if (groupDragState && event.pointerId === groupDragState.pointerId) {
        endGroupDrag();
        return;
      }

      if (!dragState || event.pointerId !== dragState.pointerId) {
        return;
      }

      const finishedDrag = dragState;
      dragState = null;
      if (!finishedDrag.hasMoved) {
        if (finishedDrag.lockTime) {
          suppressUpcomingClick();
          toggleBarSelection(finishedDrag.barId);
        }
        return;
      }

      suppressUpcomingClick();
      const committed = commitBarMove(finishedDrag);
      if (!committed) {
        restoreDragPreview(finishedDrag);
      }
      loadFromDb({ preserveTransport: true });
      render(true);
      notifyBarPlacementPreview([{
        id: finishedDrag.barId,
        startTime: committed ? finishedDrag.currentStart : finishedDrag.originStart,
        endTime: committed ? finishedDrag.currentEnd : finishedDrag.originEnd,
      }]);
    }

    function endBarResize(): void {
      const finishedResize = resizeState;
      resizeState = null;
      if (!finishedResize?.hasMoved) {
        if (finishedResize?.toggleSelection) {
          suppressUpcomingClick();
          toggleBarSelection(finishedResize.barId);
        }
        return;
      }

      suppressUpcomingClick();
      const committed = commitBarResize(finishedResize);
      loadFromDb({ preserveTransport: true });
      render(true);
      notifyBarPlacementPreview((committed ? finishedResize.currentPlacements : finishedResize.originals).map((bar) => ({
        id: bar.id,
        startTime: bar.startTime,
        endTime: bar.endTime,
      })));
    }

    function endMarkerDrag(): void {
      const finishedDrag = markerDragState;
      markerDragState = null;
      if (!finishedDrag) return;

      const marker = findMarker(finishedDrag.markerId);
      if (!finishedDrag.hasMoved) {
        if (marker) marker.time = finishedDrag.originTime;
        render(true);
        return;
      }

      if (marker) marker.time = finishedDrag.originTime;
      suppressUpcomingClick();
      commitMarkerMove(finishedDrag);
      render(true);
    }

    function endGroupDrag(): void {
      const finishedDrag = groupDragState;
      groupDragState = null;
      if (!finishedDrag?.hasMoved) {
        if (finishedDrag?.lockTime) {
          suppressUpcomingClick();
          toggleBarSelection(finishedDrag.primaryBarId);
        }
        return;
      }

      suppressUpcomingClick();
      const committed = commitGroupBarMove(finishedDrag);
      if (!committed) {
        restoreGroupDragPreview(finishedDrag);
      }
      loadFromDb({ preserveTransport: true });
      render(true);
      notifyBarPlacementPreview(finishedDrag.originals.map((bar) => ({
        id: bar.id,
        startTime: committed ? bar.startTime + finishedDrag.currentTimeDelta : bar.startTime,
        endTime: committed ? bar.endTime + finishedDrag.currentTimeDelta : bar.endTime,
      })));
    }

    function endBoxSelection(): void {
      const finishedSelection = boxSelectionState;
      if (!finishedSelection?.hasMoved) {
        boxSelectionState = null;
        return;
      }

      const viewport = element.querySelector<HTMLElement>('.timeline-panel__viewport');
      if (!viewport) {
        boxSelectionState = null;
        return;
      }

      suppressUpcomingClick();
      const selectedIds = finishedSelection.selectedIds.length > 0
        ? finishedSelection.selectedIds
        : collectBarsInSelectionRect(viewport, finishedSelection);
      boxSelectionState = null;
      if (selectedIds.length === 0) {
        appState.clearResourceSelection();
      } else if (selectedIds.length === 1) {
        appState.setResourceSelection({ kind: 'bar', id: selectedIds[0] });
      } else {
        appState.setResourceSelection({ kind: 'bars', ids: selectedIds });
      }
      render(true);
    }

    function endEmptyBarCreation(): void {
      const finishedCreation = emptyBarCreationState;
      emptyBarCreationState = null;
      if (!finishedCreation) {
        return;
      }

      const effectivePixelsPerSecond = state.viewport.pixelsPerSecond * state.viewport.zoom;
      if (!Number.isFinite(effectivePixelsPerSecond) || effectivePixelsPerSecond <= 0) {
        render(true);
        return;
      }
      if (!finishedCreation.hasMoved) {
        const clickedTime = Math.max(finishedCreation.startX / effectivePixelsPerSecond, 0);
        appState.setTimelinePasteLayer(finishedCreation.layer);
        state.transport.currentTime = clickedTime;
        runtimeAnchorTime = clickedTime;
        runtimeAnchorTimestamp = performance.now();
        if (connection.isConnected()) {
          connection.send({ type: 'runtime.seek', time: clickedTime });
        }
        render(true);
        return;
      }

      const left = Math.max(0, Math.min(finishedCreation.startX, finishedCreation.currentX));
      const right = Math.max(0, Math.max(finishedCreation.startX, finishedCreation.currentX));
      const startTime = left / effectivePixelsPerSecond;
      const endTime = right / effectivePixelsPerSecond;
      if (endTime <= startTime || wouldOverlap(-1, finishedCreation.layer, startTime, endTime)) {
        render(true);
        return;
      }

      const session = sessionRef.current;
      if (!session) {
        render(true);
        return;
      }

      const bar = session.insertTimelineBar({
        layer: finishedCreation.layer,
        startTime,
        endTime,
        type: '',
        script: '',
      });
      suppressUpcomingClick();
      appState.setResourceSelection({ kind: 'bar', id: bar.id });
      loadFromDb({ preserveTransport: true });
      render(true);
    }

    element.addEventListener('pointerdown', beginDrag);
    element.addEventListener('pointermove', updateDrag);
    element.addEventListener('pointerup', endDrag);
    element.addEventListener('pointercancel', (event) => {
      if (resizeState && event.pointerId === resizeState.pointerId) {
        const cancelled = resizeState;
        resizeState = null;
        loadFromDb({ preserveTransport: true });
        notifyBarPlacementPreview(cancelled.originals);
        render(true);
        return;
      }
      endDrag(event);
    });
    element.addEventListener('lostpointercapture', (event) => {
      if (!resizeState || event.pointerId !== resizeState.pointerId) return;
      const cancelled = resizeState;
      resizeState = null;
      loadFromDb({ preserveTransport: true });
      notifyBarPlacementPreview(cancelled.originals);
      render(true);
    });
    element.addEventListener('keydown', (event) => {
      if (event.key === 'Shift' && resizeState) {
        recomputeBarResize(resizeState.lastClientX, true, true);
        return;
      }
      if (
        (event.key === ' ' || event.key === 'Spacebar') &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        !isEditableOrButtonTarget(event.target)
      ) {
        event.preventDefault();
        event.stopPropagation();
        handleAction('play');
        return;
      }

      if (event.key !== 'Delete' && event.key !== 'Backspace') return;
      if (deleteSelectedMarker()) {
        event.preventDefault();
        event.stopPropagation();
      }
    });
    element.addEventListener('keyup', (event) => {
      if (event.key === 'Shift' && resizeState) {
        recomputeBarResize(resizeState.lastClientX, false, true);
      }
    });

    const handleDeleteAction = (event: Event): void => {
      if (deleteSelectedMarker()) {
        event.preventDefault();
      }
    };
    window.addEventListener('cacablu:edit-delete', handleDeleteAction);

    const handleBarsChanged = (): void => {
      loadFromDb({ preserveTransport: true });
      render(true);
    };
    window.addEventListener('cacablu:timeline-bars-changed', handleBarsChanged);

    const handleDemoSettingsChanged = (): void => {
      loadFromDb({ preserveTransport: true });
      render(true);
    };
    window.addEventListener('cacablu:demo-settings-changed', handleDemoSettingsChanged);

    const handleTimelineClipboardPaste = (event: Event): void => {
      const detail = event instanceof CustomEvent
        ? event.detail as { payload?: BarClipboardPayload }
        : null;
      if (!detail?.payload) return;

      const session = sessionRef.current;
      const targetLayer = appState.getSnapshot().timelinePasteLayer;
      if (!session || targetLayer === null) {
        appState.addEvent({
          severity: 'error',
          source: 'Timeline clipboard',
          description: 'Select a Timeline layer before pasting bars.',
        });
        return;
      }

      try {
        const wasDirty = dbState.getSnapshot().isDirty;
        const inputs = preparePastedTimelineBars(
          detail.payload,
          state.transport.currentTime,
          targetLayer,
          session.data.bars,
        );
        const pasted = session.insertTimelineBars(inputs).map((bar) => ({ ...bar }));
        const pastedIds = pasted.map((bar) => bar.id);
        appState.addEvent({
          severity: 'info',
          source: 'Timeline clipboard',
          description: `Pasted ${pasted.length} Timeline ${pasted.length === 1 ? 'bar' : 'bars'} with Ctrl+V.`,
        });
        dbState.setDirty();
        appState.setResourceSelection(
          pastedIds.length === 1
            ? { kind: 'bar', id: pastedIds[0] }
            : { kind: 'bars', ids: pastedIds },
        );
        undoManager.push({
          label: `Paste ${pasted.length} Timeline ${pasted.length === 1 ? 'bar' : 'bars'}`,
          undo: async () => {
            assertPastedBarsUnchanged(session.data.bars, pasted);
            session.deleteTimelineBars(pastedIds);
            if (wasDirty) dbState.setDirty();
            else dbState.setSaved();
            appState.clearResourceSelection();
            loadFromDb({ preserveTransport: true });
            render(true);
            if (connection.isConnected()) {
              try {
                await phoenixSections.deleteMany(pastedIds.map(String));
                appState.clearSectionErrors(pastedIds);
                appState.clearEventsForSubjects(pastedIds.map(String), ['Phoenix section sync']);
              } catch (error) {
                appState.addEvents(pastedIds.map((id) => ({
                  severity: 'error',
                  source: 'Phoenix section sync',
                  subjectId: String(id),
                  description: error instanceof Error
                    ? error.message
                    : `Could not remove pasted Timeline bar ${id} from Phoenix.`,
                })));
                appState.markSectionErrors(pastedIds);
              }
            }
          },
        });
        loadFromDb({ preserveTransport: true });
        render(true);
        element.focus({ preventScroll: true });
        for (const id of pastedIds) void syncMovedBarToPhoenix(id);
      } catch (error) {
        appState.addEvent({
          severity: 'error',
          source: 'Timeline clipboard',
          description: error instanceof Error ? error.message : 'Could not paste Timeline bars.',
        });
      }
    };
    window.addEventListener('cacablu:timeline-clipboard-paste', handleTimelineClipboardPaste);

    const handleMarkersChanged = (event: Event): void => {
      if (resizeState?.snapMarkerId !== null && resizeState?.snapMarkerId !== undefined && !findMarker(resizeState.snapMarkerId)) {
        const cancelled = resizeState;
        resizeState = null;
        loadFromDb({ preserveTransport: true });
        notifyBarPlacementPreview(cancelled.originals);
        render(true);
      } else if (resizeState) {
        recomputeBarResize(resizeState.lastClientX, resizeState.snapEnabled, true);
      } else {
        render(true);
      }
      const detail = event instanceof CustomEvent
        ? event.detail as { reconcileActiveLoop?: unknown } | undefined
        : undefined;
      if (detail?.reconcileActiveLoop === true) {
        void reconcileActiveLoopWithMarkers();
      }
    };
    window.addEventListener('cacablu:timeline-markers-changed', handleMarkersChanged);

    const revealBar = (barId: number): void => {
      render(true);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const viewport = element.querySelector<HTMLElement>('.timeline-panel__viewport');
          const clip = element.querySelector<HTMLElement>(`.timeline-panel__clip[data-bar-id="${barId}"]`);
          if (!viewport || !clip) return;

          const margin = 24;
          const viewportRect = viewport.getBoundingClientRect();
          const clipRect = clip.getBoundingClientRect();
          let nextLeft = viewport.scrollLeft;
          let nextTop = viewport.scrollTop;

          if (clipRect.left < viewportRect.left + margin) {
            nextLeft -= viewportRect.left + margin - clipRect.left;
          } else if (clipRect.right > viewportRect.right - margin) {
            nextLeft += clipRect.right - (viewportRect.right - margin);
          }

          if (clipRect.top < viewportRect.top + margin) {
            nextTop -= viewportRect.top + margin - clipRect.top;
          } else if (clipRect.bottom > viewportRect.bottom - margin) {
            nextTop += clipRect.bottom - (viewportRect.bottom - margin);
          }

          nextLeft = Math.max(0, Math.min(nextLeft, viewport.scrollWidth - viewport.clientWidth));
          nextTop = Math.max(0, Math.min(nextTop, viewport.scrollHeight - viewport.clientHeight));

          viewport.scrollLeft = nextLeft;
          viewport.scrollTop = nextTop;
          lastViewportScrollLeft = nextLeft;
          lastViewportScrollTop = nextTop;
          timelineScrollMemory.left = nextLeft;
          timelineScrollMemory.top = nextTop;
          updatePlayhead();
        });
      });
    };

    const handleRevealBar = (event: Event): void => {
      const detail = event instanceof CustomEvent ? event.detail as { barId?: unknown } : null;
      const barId = Number(detail?.barId);
      if (!Number.isInteger(barId)) return;
      revealBar(barId);
    };
    window.addEventListener('cacablu:timeline-reveal-bar', handleRevealBar);

    const handleTimelineScroll = (event: Event): void => {
      if ((event.target as HTMLElement | null)?.classList.contains('timeline-panel__viewport')) {
        const viewport = event.target as HTMLElement;
        lastViewportScrollLeft = viewport.scrollLeft;
        lastViewportScrollTop = viewport.scrollTop;
        timelineScrollMemory.left = viewport.scrollLeft;
        timelineScrollMemory.top = viewport.scrollTop;
        updatePlayhead();
      }
    };
    element.addEventListener('scroll', handleTimelineScroll, true);

    element.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
      if (!target) {
        return;
      }

      handleAction(target.dataset.action ?? '');
    });

    element.addEventListener('click', (event) => {
      if (consumeSuppressedClick()) {
        event.stopImmediatePropagation();
        return;
      }

      if ((event.target as HTMLElement | null)?.closest('[data-action]')) {
        return;
      }

      const lane = (event.target as HTMLElement | null)?.closest<HTMLElement>('.timeline-panel__lane');
      const clip = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-bar-id]');
      if (lane?.dataset.layer) {
        const layer = Number(lane.dataset.layer);
        if (Number.isInteger(layer)) appState.setTimelinePasteLayer(layer);
        if (!clip) {
          const viewport = element.querySelector<HTMLElement>('.timeline-panel__viewport');
          if (viewport) {
            const nextTime = getTimelineTimeAtClientX(viewport, event.clientX);
            state.transport.currentTime = nextTime;
            runtimeAnchorTime = nextTime;
            runtimeAnchorTimestamp = performance.now();
            if (connection.isConnected()) {
              connection.send({ type: 'runtime.seek', time: nextTime });
            }
          }
        }
      }
      if (clip?.dataset.barId) {
        const barId = Number(clip.dataset.barId);
        if (Number.isInteger(barId)) {
          if (event.shiftKey) {
            toggleBarSelection(barId);
          } else {
            appState.setResourceSelection({ kind: 'bar', id: barId });
          }
        }
        element.focus({ preventScroll: true });
        return;
      }

      if ((event.target as HTMLElement | null)?.closest('.timeline-panel__viewport')) {
        appState.clearResourceSelection();
        element.focus({ preventScroll: true });
      }
    });

    element.addEventListener(
      'wheel',
      (event) => {
        if (!event.shiftKey) {
          return;
        }

        const viewport = element.querySelector<HTMLElement>('.timeline-panel__viewport');
        if (!viewport) {
          return;
        }

        event.preventDefault();

        const zoomFactor = event.deltaY > 0 ? 1 / 1.12 : 1.12;
        const nextZoom = state.viewport.zoom * zoomFactor;

        if (!Number.isFinite(nextZoom) || nextZoom <= 0 || nextZoom === state.viewport.zoom) {
          return;
        }

        const before = (viewport.scrollLeft + event.clientX - viewport.getBoundingClientRect().left) /
          (state.viewport.pixelsPerSecond * state.viewport.zoom);

        state.viewport.zoom = nextZoom;
        render(true);

        requestAnimationFrame(() => {
          const refreshedViewport = element.querySelector<HTMLElement>('.timeline-panel__viewport');
          if (!refreshedViewport) {
            return;
          }

          refreshedViewport.scrollLeft =
            before * state.viewport.pixelsPerSecond * state.viewport.zoom -
            (event.clientX - refreshedViewport.getBoundingClientRect().left);
          timelineScrollMemory.left = refreshedViewport.scrollLeft;
          timelineScrollMemory.top = refreshedViewport.scrollTop;
          lastViewportScrollLeft = refreshedViewport.scrollLeft;
          lastViewportScrollTop = refreshedViewport.scrollTop;
        });
      },
      { passive: false },
    );

    element.addEventListener('click', (event) => {
      const ruler = (event.target as HTMLElement | null)?.closest<HTMLElement>('.timeline-panel__ruler');
      if (!ruler) {
        return;
      }

      const markerElement = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-marker-id]');
      if (markerElement?.dataset.markerId) {
        const markerId = Number(markerElement.dataset.markerId);
        if (Number.isInteger(markerId)) {
          selectedMarkerId = markerId;
          appState.clearResourceSelection();
          render(true);
          if (event.detail >= 2) {
            requestMarkersPanelSelection(markerId);
          }
        }
        return;
      }

      const viewport = element.querySelector<HTMLElement>('.timeline-panel__viewport');
      if (!viewport) {
        return;
      }

      const nextTime = getTimelineTimeAtClientX(viewport, event.clientX);
      if (event.shiftKey) {
        const marker = createMarkerAt(nextTime);
        if (marker) {
          appState.clearResourceSelection();
          render(true);
        }
        return;
      }

      if (isLowerRulerZone(ruler, event.clientY)) {
        void applyActiveLoopFromTime(nextTime);
        return;
      }

      state.transport.currentTime = nextTime;
      runtimeAnchorTime = nextTime;
      runtimeAnchorTimestamp = performance.now();
      if (connection.isConnected()) {
        connection.send({ type: 'runtime.seek', time: nextTime });
      }
      render();
    });

    element.addEventListener('dblclick', (event) => {
      const markerElement = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-marker-id]');
      if (!markerElement?.dataset.markerId) {
        return;
      }

      const markerId = Number(markerElement.dataset.markerId);
      if (!Number.isInteger(markerId)) {
        return;
      }

      selectedMarkerId = markerId;
      appState.clearResourceSelection();
      render(true);
      requestMarkersPanelSelection(markerId);
      event.preventDefault();
      event.stopPropagation();
    });

    return () => {
      const viewport = element.querySelector<HTMLElement>('.timeline-panel__viewport');
      if (viewport) {
        timelineScrollMemory.left = viewport.scrollLeft;
        timelineScrollMemory.top = viewport.scrollTop;
      }
      if (moveSyncTimeout !== null) {
        window.clearTimeout(moveSyncTimeout);
        moveSyncTimeout = null;
      }
      if (suppressNextClickTimeout !== null) {
        window.clearTimeout(suppressNextClickTimeout);
        suppressNextClickTimeout = null;
      }
      surfaceResizeObserver.disconnect();
      if (surfaceResizeFrame !== null) {
        window.cancelAnimationFrame(surfaceResizeFrame);
        surfaceResizeFrame = null;
      }
      pendingMovedBarIds.clear();
      window.removeEventListener('cacablu:edit-delete', handleDeleteAction);
      window.removeEventListener('cacablu:timeline-bars-changed', handleBarsChanged);
      window.removeEventListener('cacablu:demo-settings-changed', handleDemoSettingsChanged);
      window.removeEventListener('cacablu:timeline-clipboard-paste', handleTimelineClipboardPaste);
      window.removeEventListener('cacablu:timeline-markers-changed', handleMarkersChanged);
      window.removeEventListener('cacablu:timeline-reveal-bar', handleRevealBar);
      element.removeEventListener('scroll', handleTimelineScroll, true);
      renderTimeline = null;
    };
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
