import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAppState } from '../../src/state/app-state';
import { createConnectionController } from '../../src/ws/connection';

type SocketListener = (event: { data?: string }) => void;

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;

  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  readonly sent: string[] = [];
  private readonly listeners = new Map<string, SocketListener[]>();

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: SocketListener): void {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  send(message: string): void {
    this.sent.push(message);
  }

  close(): void {
    this.readyState = FakeWebSocket.CLOSED;
  }

  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.emit('open');
  }

  receive(message: unknown): void {
    this.emit('message', { data: JSON.stringify(message) });
  }

  private emit(type: string, event: { data?: string } = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

afterEach(() => {
  FakeWebSocket.instances = [];
  vi.unstubAllGlobals();
});

describe('Phoenix connection runtime initialization', () => {
  it('seeks Phoenix to the active loop start and starts playback as soon as the runtime connects', () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const state = createAppState();
    state.setActiveLoop({ startTime: 12.5, endTime: 20 });
    const connection = createConnectionController(state);

    connection.syncStatusLabel();
    const socket = FakeWebSocket.instances[0];
    socket.open();
    socket.receive({ type: 'runtime.state', time: 0, playing: true });

    expect(socket.sent.map((message) => JSON.parse(message))).toEqual([
      { type: 'runtime.seek', time: 12.5 },
      { type: 'runtime.play' },
    ]);
    expect(state.getSnapshot().connectionStatus).toBe('connected');
  });

  it('does not seek on connection without a loop or on later runtime updates', () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const state = createAppState();
    const connection = createConnectionController(state);

    connection.syncStatusLabel();
    const socket = FakeWebSocket.instances[0];
    socket.open();
    socket.receive({ type: 'runtime.state', time: 0, playing: true });
    state.setActiveLoop({ startTime: 10, endTime: 20 });
    socket.receive({ type: 'runtime.state', time: 1, playing: true });

    expect(socket.sent).toEqual([]);
  });

  it('seeks and plays on the first runtime state of a replacement socket even if the old state was connected', () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const state = createAppState();
    state.setActiveLoop({ startTime: 10, endTime: 20 });
    const connection = createConnectionController(state);

    connection.syncStatusLabel();
    const firstSocket = FakeWebSocket.instances[0];
    firstSocket.open();
    firstSocket.receive({ type: 'runtime.state', time: 0, playing: true });

    connection.cycleDemoState();
    const replacementSocket = FakeWebSocket.instances[1];
    replacementSocket.open();
    replacementSocket.receive({ type: 'runtime.state', time: 0, playing: true });

    expect(replacementSocket.sent.map((message) => JSON.parse(message))).toEqual([
      { type: 'runtime.seek', time: 10 },
      { type: 'runtime.play' },
    ]);
  });
});
