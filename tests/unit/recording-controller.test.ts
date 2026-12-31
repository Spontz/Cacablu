import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRecordingDraft } from '../../src/services/recording';
import { createRecordingController } from '../../src/services/recording-controller';
import { normalizePhoenixMessage, type PhoenixTransportCommand, type RecordingState, type RecordingStatus } from '../../src/ws/messages';

const draft = createRecordingDraft(5, new Date(2026, 0, 1));

function setup(sendResult = true) {
  const sent: PhoenixTransportCommand[] = [];
  const events: string[] = [];
  let ids = 0;
  const controller = createRecordingController({
    send: (command) => {
      sent.push(command);
      return sendResult;
    },
    onEvent: (severity, description) => events.push(`${severity}: ${description}`),
    createRequestId: () => `r${(ids += 1)}`,
  });
  controller.setConnected(true);
  return { controller, sent, events };
}

function status(requestId: string, state: RecordingState, extra: Partial<RecordingStatus> = {}) {
  const message = normalizePhoenixMessage({ type: 'recording.status', requestId, state, ...extra });
  if (message?.type !== 'recording.status') throw new Error('invalid status');
  return message;
}

describe('recording controller', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('follows a recording from the request to the file', () => {
    const { controller, sent, events } = setup();
    controller.start(draft);
    expect(sent[0]).toEqual({ type: 'recording.start', requestId: 'r1', ...draft });
    expect(controller.getSnapshot().active).toBe(true);

    controller.receive(status('r1', 'recording', { progress: 0.5 }));
    expect(controller.getSnapshot().status?.progress).toBe(0.5);

    controller.receive(status('r1', 'completed', { progress: 1, message: 'Video saved' }));
    expect(controller.getSnapshot().active).toBe(false);
    expect(events).toEqual(['info: Video saved']);
    vi.advanceTimersByTime(120_000);
    expect(controller.getSnapshot().status?.state).toBe('completed');
  });

  it('reports engine errors with their code', () => {
    const { controller, events } = setup();
    controller.start(draft);
    controller.receive(status('r1', 'failed', { code: 'file-exists', message: 'The file already exists' }));
    expect(controller.getSnapshot().active).toBe(false);
    expect(events).toEqual(['error: The file already exists [file-exists]']);
  });

  it('cancels and reports the cancellation asked by the user as information', () => {
    const { controller, sent, events } = setup();
    controller.start(draft);
    controller.receive(status('r1', 'preparing'));
    controller.cancel();
    expect(sent.at(-1)).toEqual({ type: 'recording.cancel', requestId: 'r1' });
    controller.receive(status('r1', 'cancelled', { message: 'Recording cancelled' }));
    expect(controller.getSnapshot().active).toBe(false);
    expect(events).toEqual([]);
  });

  it('times out when Phoenix does not answer or stops sending status', () => {
    const { controller, sent, events } = setup();
    controller.start(draft);
    vi.advanceTimersByTime(10_000);
    expect(controller.getSnapshot().active).toBe(false);
    expect(controller.getSnapshot().status).toMatchObject({ state: 'failed', code: 'timeout' });
    expect(sent.at(-1)).toEqual({ type: 'recording.cancel', requestId: 'r1' });

    controller.start(draft);
    controller.receive(status('r2', 'recording'));
    vi.advanceTimersByTime(59_999);
    expect(controller.getSnapshot().active).toBe(true);
    vi.advanceTimersByTime(1);
    expect(controller.getSnapshot().status).toMatchObject({ state: 'failed', code: 'timeout' });
    expect(events).toHaveLength(2);
  });

  it('keeps following the recording across a lost connection and notices a restarted engine', () => {
    const { controller, sent } = setup();
    controller.start(draft);
    controller.receive(status('r1', 'recording'));
    controller.setConnected(false);
    vi.advanceTimersByTime(120_000);
    expect(controller.getSnapshot().active).toBe(true);

    controller.receive(status('', 'idle'));
    expect(controller.getSnapshot().active).toBe(false);
    controller.setConnected(true);
    expect(sent.filter((command) => command.type === 'recording.query')).toHaveLength(0);
  });

  it('adopts a recording started elsewhere and ignores old results', () => {
    const { controller, sent } = setup();
    controller.receive(status('old', 'completed', { message: 'Video saved' }));
    expect(controller.getSnapshot().status).toBeNull();

    controller.receive(status('other', 'recording', { fileName: 'other.mp4' }));
    expect(controller.getSnapshot().active).toBe(true);
    controller.cancel();
    expect(sent.at(-1)).toEqual({ type: 'recording.cancel', requestId: 'other' });
  });

  it('explains a Phoenix that cannot record', () => {
    const { controller, events } = setup();
    controller.start(draft);
    controller.receive({ type: 'error', code: 'unsupported-message', message: 'Unsupported message type: recording.start' });
    expect(controller.getSnapshot().active).toBe(false);
    expect(events[0]).toContain('cannot record');
  });

  it('asks for a new synchronization after refused changes and waits for the end', async () => {
    const { controller } = setup();
    controller.start(draft);
    controller.receive(status('r1', 'recording'));
    let idle = false;
    const waiting = controller.whenIdle().then(() => { idle = true; });
    controller.receive({ type: 'recording.warning', requestId: 'r1', code: 'change-rejected', message: 'Refused' });
    await Promise.resolve();
    expect(idle).toBe(false);

    controller.receive(status('r1', 'completed'));
    await waiting;
    expect(controller.consumeResyncNeeded()).toBe(true);
    expect(controller.consumeResyncNeeded()).toBe(false);

    controller.start(draft);
    const abort = new AbortController();
    const aborted = controller.whenIdle(abort.signal);
    abort.abort(new Error('superseded'));
    await expect(aborted).rejects.toThrow('superseded');
  });
});
