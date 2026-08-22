import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  applyRuntimeLoopAndStartPlayback,
  createPhoenixRuntimeLoopClient,
} from '../../src/phoenix/runtime-loop-client';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Phoenix runtime loop client', () => {
  it('applies a restored loop before seeking to its start and starting playback', async () => {
    const operations: string[] = [];
    const client = {
      putLoop: vi.fn(async () => {
        operations.push('put-loop');
        return { requestId: 'loop-1', ok: true as const, startTime: 12.5, endTime: 20 };
      }),
      clearLoop: vi.fn(),
    };
    const transport = {
      send: vi.fn((command: { type: string; time?: number }) => {
        operations.push(command.type === 'runtime.seek' ? `seek:${command.time}` : command.type);
        return true;
      }),
    };

    await applyRuntimeLoopAndStartPlayback(
      client,
      transport,
      { startTime: 12.5, endTime: 20 },
    );

    expect(operations).toEqual(['put-loop', 'seek:12.5', 'runtime.play']);
  });

  it('does not send transport commands when restoring the loop fails', async () => {
    const client = {
      putLoop: vi.fn().mockRejectedValue(new Error('loop failed')),
      clearLoop: vi.fn(),
    };
    const transport = { send: vi.fn(() => true) };

    await expect(applyRuntimeLoopAndStartPlayback(
      client,
      transport,
      { startTime: 12.5, endTime: 20 },
    )).rejects.toThrow('loop failed');
    expect(transport.send).not.toHaveBeenCalled();
  });

  it('clears the active runtime loop with DELETE', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"ok":true}', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const client = createPhoenixRuntimeLoopClient('http://phoenix.test/');
    await expect(client.clearLoop()).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledWith('http://phoenix.test/api/runtime/loop', {
      method: 'DELETE',
      signal: undefined,
    });
  });

  it('rejects an unsuccessful clear response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"message":"No loop"}', {
      status: 409,
      headers: { 'Content-Type': 'application/json' },
    })));

    await expect(createPhoenixRuntimeLoopClient().clearLoop()).rejects.toThrow('No loop');
  });
});
