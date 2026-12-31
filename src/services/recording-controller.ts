import type { RecordingSignal } from '../ws/connection';
import type { PhoenixTransportCommand, RecordingState, RecordingStatus } from '../ws/messages';
import type { RecordingDraft } from './recording';

const START_TIMEOUT_MS = 10_000;
const STATUS_TIMEOUT_MS = 60_000;
const OUTPUT_LIMIT = 200;
const ACTIVE_STATES = new Set<RecordingState>(['preparing', 'recording', 'finalizing']);

export type RecordingSeverity = 'info' | 'warning' | 'error';

export interface RecordingOutputEntry {
  time: number;
  severity: RecordingSeverity;
  text: string;
}

export interface RecordingSnapshot {
  connected: boolean;
  /** A start request is pending or Phoenix is recording. */
  active: boolean;
  /** Last status of the tracked recording. */
  status: RecordingStatus | null;
  output: readonly RecordingOutputEntry[];
}

export interface RecordingController {
  getSnapshot(): RecordingSnapshot;
  subscribe(listener: () => void): () => void;
  start(draft: RecordingDraft): void;
  cancel(): void;
  receive(message: RecordingSignal): void;
  setConnected(connected: boolean): void;
  /** Resolves when no recording is active. */
  whenIdle(signal?: AbortSignal): Promise<void>;
  /** True once after Phoenix refused project changes, so the project has to be synchronized again. */
  consumeResyncNeeded(): boolean;
}

export interface RecordingControllerOptions {
  send(command: PhoenixTransportCommand): boolean;
  /** Errors, warnings and results, to be listed with the application events. */
  onEvent?(severity: RecordingSeverity, description: string): void;
  createRequestId?(): string;
}

/**
 * State of the demo recording of Phoenix. It lives as long as the application, so the recording
 * continues (and can be reviewed) while the panel is closed.
 */
export function createRecordingController(options: RecordingControllerOptions): RecordingController {
  const createRequestId = options.createRequestId
    ?? (() => `recording-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  const listeners = new Set<() => void>();
  let connected = false;
  let requestId: string | null = null;
  let status: RecordingStatus | null = null;
  let pending = false;
  let cancelRequested = false;
  let resyncNeeded = false;
  let output: RecordingOutputEntry[] = [];
  let watchdog: ReturnType<typeof setTimeout> | null = null;

  const isActive = () => pending || (status !== null && ACTIVE_STATES.has(status.state));

  function notify(): void {
    for (const listener of [...listeners]) listener();
  }

  function log(severity: RecordingSeverity, text: string, publish = severity !== 'info'): void {
    output = [...output, { time: Date.now(), severity, text }].slice(-OUTPUT_LIMIT);
    if (publish) options.onEvent?.(severity, text);
  }

  function clearWatchdog(): void {
    if (watchdog !== null) clearTimeout(watchdog);
    watchdog = null;
  }

  // Failure detected by Cacablu: the engine status (if any) is replaced
  function fail(code: string, message: string): void {
    clearWatchdog();
    pending = false;
    status = {
      ...(status ?? {
        requestId: requestId ?? '', progress: 0, frame: 0, totalFrames: 0, time: 0, fps: 0,
        format: '', width: 0, height: 0, fileName: '', path: '',
      }),
      state: 'failed',
      code,
      message,
    };
    log('error', message);
  }

  function armWatchdog(timeout: number): void {
    clearWatchdog();
    watchdog = setTimeout(() => {
      watchdog = null;
      const message = pending
        ? `Timeout: Phoenix did not answer the recording request in ${START_TIMEOUT_MS / 1000} s.`
        : `Timeout: no recording status from Phoenix for ${STATUS_TIMEOUT_MS / 1000} s.`;
      options.send({ type: 'recording.cancel', ...(requestId ? { requestId } : {}) });
      fail('timeout', message);
      notify();
    }, timeout);
  }

  function apply(next: RecordingStatus): void {
    const previous = status?.state;
    status = next;
    pending = false;
    if (ACTIVE_STATES.has(next.state)) armWatchdog(STATUS_TIMEOUT_MS);
    else clearWatchdog();
    if (previous === next.state) return;

    switch (next.state) {
      case 'completed':
        log('info', next.message, true);
        break;
      case 'cancelled':
        log(cancelRequested ? 'info' : 'warning', next.message);
        break;
      case 'failed':
        log('error', next.code ? `${next.message} [${next.code}]` : next.message);
        break;
      default:
        if (next.message) log('info', next.message);
    }
  }

  function receiveStatus(next: RecordingStatus): void {
    if (next.requestId === requestId) {
      apply(next);
    } else if (!pending && ACTIVE_STATES.has(next.state)) {
      // Started elsewhere (or before reloading the page): follow it, it can be cancelled
      requestId = next.requestId;
      status = null;
      cancelRequested = false;
      log('info', `Phoenix is recording ${next.fileName}.`);
      apply(next);
    } else if (next.state === 'idle' && isActive()) {
      fail('engine-restarted', 'Phoenix was restarted: the recording did not finish.');
    } else {
      return;
    }
    notify();
  }

  return {
    getSnapshot: () => ({ connected, active: isActive(), status, output }),

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    start(draft) {
      if (isActive()) return;
      requestId = createRequestId();
      status = null;
      cancelRequested = false;
      if (!options.send({ type: 'recording.start', requestId, ...draft })) {
        fail('disconnected', 'Phoenix is not connected: the recording was not started.');
      } else {
        pending = true;
        log('info', `Recording ${draft.startTime} s to ${draft.endTime} s at ${draft.fps} fps as ${draft.fileName}...`);
        armWatchdog(START_TIMEOUT_MS);
      }
      notify();
    },

    cancel() {
      if (!isActive()) return;
      cancelRequested = true;
      if (options.send({ type: 'recording.cancel', ...(requestId ? { requestId } : {}) })) {
        log('info', 'Cancelling the recording...');
      } else {
        log('error', 'Phoenix is not connected: the recording could not be cancelled.');
      }
      notify();
    },

    receive(message) {
      if (message.type === 'recording.status') {
        receiveStatus(message.status);
      } else if (message.type === 'recording.warning') {
        if (message.code === 'change-rejected') resyncNeeded = true;
        // Several changes can be refused in a row: report them once
        if (output.at(-1)?.text !== message.message) log('warning', message.message);
        notify();
      } else if (pending && (message.code === 'recording-unavailable' || message.message.includes('recording.'))) {
        fail('unsupported', `This Phoenix cannot record: ${message.message}`);
        notify();
      }
    },

    setConnected(next) {
      if (connected === next) return;
      connected = next;
      if (!connected && isActive()) {
        if (pending) {
          fail('disconnected', 'Connection to Phoenix lost: the recording did not start.');
        } else {
          clearWatchdog();
          log('warning', 'Connection to Phoenix lost during the recording. Its state is checked again after reconnecting.');
        }
      } else if (connected && isActive()) {
        options.send({ type: 'recording.query' });
        armWatchdog(STATUS_TIMEOUT_MS);
      }
      notify();
    },

    whenIdle(signal) {
      if (signal?.aborted) return Promise.reject(signal.reason);
      if (!isActive()) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const finish = () => {
          listeners.delete(check);
          signal?.removeEventListener('abort', abort);
        };
        const check = () => {
          if (isActive()) return;
          finish();
          resolve();
        };
        const abort = () => {
          finish();
          reject(signal?.reason);
        };
        listeners.add(check);
        signal?.addEventListener('abort', abort, { once: true });
      });
    },

    consumeResyncNeeded() {
      const needed = resyncNeeded;
      resyncNeeded = false;
      return needed;
    },
  };
}
