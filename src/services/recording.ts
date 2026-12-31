import type { RecordingFormat } from '../ws/messages';

export const RECORDING_FRAME_RATES = [24, 25, 30, 50, 60] as const;
const DEFAULT_FRAME_RATE = 60;
// Phoenix rejects longer names (in UTF-8 bytes)
const MAX_FILE_NAME_BYTES = 200;

export interface RecordingDraft {
  startTime: number;
  endTime: number;
  fps: number;
  format: RecordingFormat;
  fileName: string;
}

export interface RecordingValidationError {
  path: 'startTime' | 'endTime' | 'fileName';
  message: string;
}

export function createRecordingDraft(demoEnd: number, date: Date): RecordingDraft {
  return {
    startTime: 0,
    endTime: demoEnd,
    fps: DEFAULT_FRAME_RATE,
    format: 'mp4',
    fileName: createRecordingFileName(date, 'mp4'),
  };
}

/** `cacablu-YYYYMMDD-HHMMSS.ext` in local time. */
export function createRecordingFileName(date: Date, format: RecordingFormat): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `cacablu-${day}-${time}.${format}`;
}

export function withFormatExtension(fileName: string, format: RecordingFormat): string {
  return `${fileName.replace(/\.(mp4|avi)$/i, '')}.${format}`;
}

/** Same rules as Phoenix: a plain Windows file name with the extension of the format. */
export function isValidRecordingFileName(name: string, format: RecordingFormat): boolean {
  const extension = `.${format}`;
  if (name.length <= extension.length || new TextEncoder().encode(name).length > MAX_FILE_NAME_BYTES) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f<>:"/\\|?*]/.test(name) || /[ .]$/.test(name)) return false;
  if (!name.toLowerCase().endsWith(extension)) return false;
  const stem = name.slice(0, name.indexOf('.')).toLowerCase();
  return stem !== '' && !/^(con|prn|aux|nul|com\d|lpt\d)$/.test(stem);
}

export function validateRecordingDraft(draft: RecordingDraft): RecordingValidationError[] {
  const errors: RecordingValidationError[] = [];
  if (!Number.isFinite(draft.startTime) || draft.startTime < 0) {
    errors.push({ path: 'startTime', message: 'Start time must be a time of 0 or more.' });
  }
  if (!Number.isFinite(draft.endTime) || draft.endTime <= (Number.isFinite(draft.startTime) ? draft.startTime : 0)) {
    errors.push({ path: 'endTime', message: 'End time must be greater than the start time.' });
  }
  if (!isValidRecordingFileName(draft.fileName, draft.format)) {
    errors.push({
      path: 'fileName',
      message: `File name must be a plain name ending in .${draft.format}, without folders or reserved characters.`,
    });
  }
  return errors;
}
