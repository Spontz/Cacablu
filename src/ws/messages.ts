import type { EngineMessageType } from '../app/types';

export interface EngineMessageEnvelope {
  type: EngineMessageType;
  timestamp: number;
  payload: unknown;
}

const VALID_MESSAGE_TYPES = new Set<EngineMessageType>([
  'status',
  'resource',
  'timeline',
  'event',
]);

export function isEngineMessageType(value: string): value is EngineMessageType {
  return VALID_MESSAGE_TYPES.has(value as EngineMessageType);
}

export function normalizeEngineMessage(input: unknown): EngineMessageEnvelope | null {
  if (!input || typeof input !== 'object') {
    return null;
  }

  const candidate = input as Record<string, unknown>;
  if (typeof candidate.type !== 'string' || !isEngineMessageType(candidate.type)) {
    return null;
  }

  return {
    type: candidate.type,
    timestamp: typeof candidate.timestamp === 'number' ? candidate.timestamp : Date.now(),
    payload: candidate.payload ?? null,
  };
}

export interface PhoenixRuntimeState {
  time: number;
  playing: boolean | null;
  fps: number | null;
  startTime: number | null;
  endTime: number | null;
  receivedAt: number;
}

export type RecordingFormat = 'mp4' | 'avi';

const RECORDING_STATES = ['idle', 'preparing', 'recording', 'finalizing', 'completed', 'cancelled', 'failed'] as const;
export type RecordingState = (typeof RECORDING_STATES)[number];

// Status of a demo recording (specs/034-engine-recording-panel/contracts/phoenix-recording.md)
export interface RecordingStatus {
  requestId: string;
  state: RecordingState;
  progress: number;
  frame: number;
  totalFrames: number;
  time: number;
  fps: number;
  format: string;
  width: number;
  height: number;
  fileName: string;
  path: string;
  code: string;
  message: string;
}

export type PhoenixIncomingMessage =
  | {
      type: 'runtime.state';
      state: PhoenixRuntimeState;
    }
  | {
      type: 'recording.status';
      status: RecordingStatus;
    }
  | {
      type: 'recording.warning';
      requestId: string;
      code: string;
      message: string;
    }
  | {
      type: 'webrtc.answer';
      sessionId?: number;
      sdp: string;
    }
  | {
      type: 'webrtc.offer';
      sessionId: number;
      sdp: string;
    }
  | {
      type: 'webrtc.ice-candidate';
      sessionId?: number;
      candidate: string;
      sdpMid: string | null;
      sdpMLineIndex: number | null;
    }
  | {
      type: 'webrtc.state';
      state: string;
    }
  | {
      type: 'asset.changed';
      requestId: string | null;
      operation: string;
      path: string;
      entry: unknown;
    }
  | {
      type: 'section.changed';
      requestId: string | null;
      operation: string;
      count: number;
    }
  | {
      type: 'error';
      code: string;
      message: string;
      requestId?: string | null;
    };

export type PhoenixTransportCommand =
  | {
      type: 'recording.start';
      requestId: string;
      startTime: number;
      endTime: number;
      fps: number;
      format: RecordingFormat;
      fileName: string;
    }
  | {
      type: 'recording.cancel';
      requestId?: string;
    }
  | {
      type: 'recording.query';
    }
  | {
      type: 'runtime.play';
    }
  | {
      type: 'runtime.pause';
    }
  | {
      type: 'runtime.toggle';
    }
  | {
      type: 'runtime.seek';
      time: number;
    }
  | {
      type: 'input.mouse.move';
      x: number;
      y: number;
    }
  | {
      type: 'input.mouse.down';
      x: number;
      y: number;
      button: number;
    }
  | {
      type: 'input.mouse.up';
      x: number;
      y: number;
      button: number;
    }
  | {
      type: 'input.mouse.wheel';
      x: number;
      y: number;
      deltaX: number;
      deltaY: number;
    }
  | {
      type: 'input.key.down';
      key: number;
      scancode: number;
      mods: number;
      repeat: boolean;
    }
  | {
      type: 'input.key.up';
      key: number;
      scancode: number;
      mods: number;
    }
  | {
      type: 'webrtc.offer';
      sdp: string;
    }
  | {
      type: 'webrtc.enable';
    }
  | {
      type: 'webrtc.disable';
    }
  | {
      type: 'webrtc.request';
    }
  | {
      type: 'webrtc.answer';
      sessionId: number;
      sdp: string;
    }
  | {
      type: 'webrtc.ice-candidate';
      sessionId: number;
      candidate: string;
      sdpMid?: string | null;
      sdpMLineIndex?: number | null;
    };

export function normalizePhoenixMessage(input: unknown): PhoenixIncomingMessage | null {
  if (!input || typeof input !== 'object') {
    return null;
  }

  const candidate = input as Record<string, unknown>;

  if (candidate.type === 'runtime.state') {
    if (typeof candidate.time !== 'number' || !Number.isFinite(candidate.time)) {
      return null;
    }

    return {
      type: 'runtime.state',
      state: {
        time: Math.max(candidate.time, 0),
        playing: typeof candidate.playing === 'boolean' ? candidate.playing : null,
        fps: finiteOrNull(candidate.fps),
        startTime: finiteOrNull(candidate.startTime),
        endTime: finiteOrNull(candidate.endTime),
        receivedAt: Date.now(),
      },
    };
  }

  if (candidate.type === 'recording.status') {
    const state = RECORDING_STATES.find((value) => value === candidate.state);
    if (!state || typeof candidate.requestId !== 'string') {
      return null;
    }

    return {
      type: 'recording.status',
      status: {
        requestId: candidate.requestId,
        state,
        progress: Math.min(Math.max(finiteOrNull(candidate.progress) ?? 0, 0), 1),
        frame: finiteOrNull(candidate.frame) ?? 0,
        totalFrames: finiteOrNull(candidate.totalFrames) ?? 0,
        time: finiteOrNull(candidate.time) ?? 0,
        fps: finiteOrNull(candidate.fps) ?? 0,
        format: stringOrEmpty(candidate.format),
        width: finiteOrNull(candidate.width) ?? 0,
        height: finiteOrNull(candidate.height) ?? 0,
        fileName: stringOrEmpty(candidate.fileName),
        path: stringOrEmpty(candidate.path),
        code: stringOrEmpty(candidate.code),
        message: stringOrEmpty(candidate.message),
      },
    };
  }

  if (candidate.type === 'recording.warning') {
    return {
      type: 'recording.warning',
      requestId: stringOrEmpty(candidate.requestId),
      code: stringOrEmpty(candidate.code),
      message: stringOrEmpty(candidate.message),
    };
  }

  if (candidate.type === 'error') {
    return {
      type: 'error',
      code: typeof candidate.code === 'string' ? candidate.code : 'unknown',
      message: typeof candidate.message === 'string' ? candidate.message : 'Unknown Phoenix error',
      requestId: typeof candidate.requestId === 'string' ? candidate.requestId : null,
    };
  }

  if (candidate.type === 'asset.changed') {
    return typeof candidate.operation === 'string' && typeof candidate.path === 'string'
      ? {
          type: 'asset.changed',
          requestId: typeof candidate.requestId === 'string' ? candidate.requestId : null,
          operation: candidate.operation,
          path: candidate.path,
          entry: candidate.entry ?? null,
        }
      : null;
  }

  if (candidate.type === 'section.changed') {
    return typeof candidate.operation === 'string'
      ? {
          type: 'section.changed',
          requestId: typeof candidate.requestId === 'string' ? candidate.requestId : null,
          operation: candidate.operation,
          count: typeof candidate.count === 'number' ? candidate.count : 0,
        }
      : null;
  }

  if (candidate.type === 'webrtc.answer') {
    return typeof candidate.sdp === 'string'
      ? {
          type: 'webrtc.answer',
          sessionId: typeof candidate.sessionId === 'number' ? candidate.sessionId : undefined,
          sdp: candidate.sdp,
        }
      : null;
  }

  if (candidate.type === 'webrtc.offer') {
    return typeof candidate.sdp === 'string' && typeof candidate.sessionId === 'number'
      ? {
          type: 'webrtc.offer',
          sessionId: candidate.sessionId,
          sdp: candidate.sdp,
        }
      : null;
  }

  if (candidate.type === 'webrtc.ice-candidate') {
    return typeof candidate.candidate === 'string'
      ? {
          type: 'webrtc.ice-candidate',
          sessionId: typeof candidate.sessionId === 'number' ? candidate.sessionId : undefined,
          candidate: candidate.candidate,
          sdpMid: typeof candidate.sdpMid === 'string' ? candidate.sdpMid : null,
          sdpMLineIndex: typeof candidate.sdpMLineIndex === 'number' ? candidate.sdpMLineIndex : null,
        }
      : null;
  }

  if (candidate.type === 'webrtc.state') {
    return typeof candidate.state === 'string'
      ? {
          type: 'webrtc.state',
          state: candidate.state,
        }
      : null;
  }

  return null;
}

export function createPhoenixCommand(command: PhoenixTransportCommand): string {
  return JSON.stringify(command);
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringOrEmpty(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
