import type { DbSessionRef } from '../db/db-session';
import type { DbState } from '../state/db-state';
import { demoSettingsFromProject } from '../services/demo-settings';
import {
  RECORDING_FRAME_RATES,
  createRecordingDraft,
  createRecordingFileName,
  validateRecordingDraft,
  withFormatExtension,
  type RecordingDraft,
  type RecordingValidationError,
} from '../services/recording';
import type { RecordingController, RecordingSnapshot } from '../services/recording-controller';
import type { ConnectionController } from '../ws/connection';
import type { RecordingFormat, RecordingStatus } from '../ws/messages';
import { createContentRenderer } from './base-panel';

/** Field values, kept while the panel is closed. Untouched fields follow their defaults. */
export interface RecordingDraftStore {
  draft: RecordingDraft | null;
  touched: Set<keyof RecordingDraft>;
}

export function createRecordingDraftStore(): RecordingDraftStore {
  return { draft: null, touched: new Set() };
}

export function createRecordingPanel(
  recording: RecordingController,
  connection: ConnectionController,
  dbState: DbState,
  sessionRef: DbSessionRef,
  store: RecordingDraftStore,
) {
  return createContentRenderer((element) => {
    element.className = 'panel panel--recording';

    let engineEnd = connection.getRuntimeState()?.endTime ?? null;
    const projectEnd = () => demoSettingsFromProject(sessionRef.current?.data ?? null).demoEnd;
    const demoEnd = () => (sessionRef.current ? projectEnd() : engineEnd ?? 0);
    store.draft ??= createRecordingDraft(demoEnd(), new Date());
    const draft = store.draft;

    const startInput = numberInput('Start time (s)');
    const endInput = numberInput('End time (s)');
    const fpsSelect = select(RECORDING_FRAME_RATES.map((fps) => ({ value: String(fps), label: `${fps} fps` })));
    const formatSelect = select([
      { value: 'mp4', label: 'MP4 (H.264 + AAC)' },
      { value: 'avi', label: 'AVI (uncompressed)' },
    ]);
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'graphics-dialog__control';
    nameInput.spellcheck = false;

    const stateLine = document.createElement('div');
    stateLine.className = 'recording-panel__state';
    stateLine.setAttribute('role', 'status');
    const progress = document.createElement('progress');
    progress.className = 'recording-panel__progress';
    progress.max = 1;
    const percent = document.createElement('span');
    percent.className = 'recording-panel__percent';
    const progressRow = document.createElement('div');
    progressRow.className = 'recording-panel__progress-row';
    progressRow.append(progress, percent);

    const startButton = button('Start Recording', 'graphics-dialog__ok');
    const cancelButton = button('Cancel');
    const hint = document.createElement('div');
    hint.className = 'recording-panel__hint';
    const actions = document.createElement('div');
    actions.className = 'graphics-dialog__footer recording-panel__actions';
    actions.append(startButton, cancelButton);

    const output = document.createElement('textarea');
    output.className = 'recording-panel__output';
    output.readOnly = true;
    output.spellcheck = false;
    output.setAttribute('aria-label', 'Recording output');
    output.placeholder = 'Messages of Phoenix appear here.';

    const fields = document.createElement('div');
    fields.className = 'recording-panel__fields';
    fields.append(
      labeled('Start time (s)', startInput),
      labeled('End time (s)', endInput),
      labeled('Frame rate', fpsSelect),
      labeled('Format', formatSelect),
      labeled('File name', nameInput),
    );
    element.replaceChildren(fields, stateLine, progressRow, hint, actions, output);

    function showDraft(): void {
      setValue(startInput, formatNumber(draft.startTime));
      setValue(endInput, formatNumber(draft.endTime));
      setValue(fpsSelect, String(draft.fps));
      setValue(formatSelect, draft.format);
      setValue(nameInput, draft.fileName);
    }

    function applyDefaults(): void {
      if (!store.touched.has('endTime')) draft.endTime = demoEnd();
      showDraft();
      refresh();
    }

    function refresh(): void {
      const snapshot = recording.getSnapshot();
      const errors = validateRecordingDraft(draft);
      for (const [path, input] of [['startTime', startInput], ['endTime', endInput], ['fileName', nameInput]] as const) {
        input.classList.toggle('graphics-dialog__invalid', errors.some((error) => error.path === path));
      }
      for (const input of [startInput, endInput, fpsSelect, formatSelect, nameInput]) {
        input.disabled = snapshot.active;
      }
      startButton.disabled = snapshot.active || !snapshot.connected || errors.length > 0;
      cancelButton.disabled = !snapshot.active || !snapshot.connected;
      hint.textContent = disabledReason(snapshot, errors);
      hint.hidden = hint.textContent === '';

      const status = snapshot.status;
      // The bar stays empty until frames are recorded
      progress.value = status?.progress ?? 0;
      percent.textContent = `${Math.floor((status?.progress ?? 0) * 100)} %`;
      stateLine.textContent = describeState(snapshot);
      stateLine.dataset.state = snapshot.active ? status?.state ?? 'pending' : status?.state ?? 'idle';
    }

    let shownEntries = 0;
    let lastEntry: unknown = null;
    function refreshOutput(): void {
      const entries = recording.getSnapshot().output;
      if (entries.length === shownEntries && entries.at(-1) === lastEntry) return;
      shownEntries = entries.length;
      lastEntry = entries.at(-1);
      output.value = entries
        .map((entry) => `[${new Date(entry.time).toLocaleTimeString()}] ${entry.severity.toUpperCase()} ${entry.text}`)
        .join('\n');
      output.scrollTop = output.scrollHeight;
    }

    function edit<Key extends keyof RecordingDraft>(key: Key, value: RecordingDraft[Key]): void {
      draft[key] = value;
      store.touched.add(key);
      refresh();
    }

    startInput.addEventListener('input', () => edit('startTime', parseNumber(startInput)));
    endInput.addEventListener('input', () => edit('endTime', parseNumber(endInput)));
    fpsSelect.addEventListener('change', () => edit('fps', Number(fpsSelect.value)));
    nameInput.addEventListener('input', () => edit('fileName', nameInput.value));
    formatSelect.addEventListener('change', () => {
      draft.format = formatSelect.value as RecordingFormat;
      draft.fileName = withFormatExtension(draft.fileName, draft.format);
      showDraft();
      refresh();
    });
    startButton.addEventListener('click', () => {
      // A default name gets the time of this recording, so it never repeats
      if (!store.touched.has('fileName')) draft.fileName = createRecordingFileName(new Date(), draft.format);
      showDraft();
      recording.start({ ...draft });
    });
    cancelButton.addEventListener('click', () => recording.cancel());

    const unsubscribeRecording = recording.subscribe(() => {
      refresh();
      refreshOutput();
    });
    const unsubscribeProject = dbState.subscribe(applyDefaults);
    const unsubscribeRuntime = connection.subscribeRuntime((runtime) => {
      if (runtime.endTime === engineEnd) return;
      engineEnd = runtime.endTime;
      applyDefaults();
    });
    window.addEventListener('cacablu:demo-settings-changed', applyDefaults);

    applyDefaults();
    refreshOutput();

    return () => {
      unsubscribeRecording();
      unsubscribeProject();
      unsubscribeRuntime();
      window.removeEventListener('cacablu:demo-settings-changed', applyDefaults);
    };
  });
}

function disabledReason(snapshot: RecordingSnapshot, errors: RecordingValidationError[]): string {
  if (!snapshot.connected) return 'Phoenix is not connected (it must run in slave mode).';
  if (snapshot.active) return 'Phoenix is recording: editing and playback are locked.';
  return errors.map((error) => error.message).join(' ');
}

export function describeState(snapshot: RecordingSnapshot): string {
  const status: RecordingStatus | null = snapshot.status;
  if (!status) return snapshot.active ? 'Waiting for Phoenix...' : 'Ready';
  switch (status.state) {
    case 'preparing':
      return status.message.startsWith('Preparing') ? status.message : 'Preparing...';
    case 'recording':
      return `Recording frame ${status.frame} of ${status.totalFrames} (${status.time.toFixed(2)} s) - ${status.width}x${status.height}`;
    case 'finalizing':
      return 'Finishing the file...';
    case 'completed':
      return `Completed: ${status.fileName}`;
    case 'cancelled':
      return 'Cancelled';
    case 'failed':
      return 'Failed';
    default:
      return 'Ready';
  }
}

function labeled(text: string, control: HTMLElement): HTMLElement {
  const label = document.createElement('label');
  label.className = 'recording-panel__field';
  const span = document.createElement('span');
  span.textContent = text;
  label.append(span, control);
  return label;
}

function numberInput(name: string): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'number';
  input.className = 'graphics-dialog__control';
  input.min = '0';
  input.step = 'any';
  input.setAttribute('aria-label', name);
  return input;
}

function select(options: Array<{ value: string; label: string }>): HTMLSelectElement {
  const element = document.createElement('select');
  element.className = 'graphics-dialog__control';
  for (const option of options) {
    element.add(new Option(option.label, option.value));
  }
  return element;
}

function button(text: string, className?: string): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

// Keeps what the user is typing (e.g. "1.") while the panel refreshes
function setValue(input: HTMLInputElement | HTMLSelectElement, value: string): void {
  if (document.activeElement !== input && input.value !== value) input.value = value;
}

function parseNumber(input: HTMLInputElement): number {
  return input.value.trim() === '' ? Number.NaN : input.valueAsNumber;
}

function formatNumber(value: number): string {
  return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : '';
}
