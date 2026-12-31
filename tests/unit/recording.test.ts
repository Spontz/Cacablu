import { describe, expect, it } from 'vitest';

import {
  createRecordingDraft,
  createRecordingFileName,
  isValidRecordingFileName,
  validateRecordingDraft,
  withFormatExtension,
} from '../../src/services/recording';

describe('recording draft', () => {
  const date = new Date(2026, 11, 31, 9, 5, 7);

  it('records the whole demo at 60 fps to a timestamped MP4 by default', () => {
    expect(createRecordingDraft(120, date)).toEqual({
      startTime: 0,
      endTime: 120,
      fps: 60,
      format: 'mp4',
      fileName: 'cacablu-20261231-090507.mp4',
    });
    expect(createRecordingFileName(date, 'avi')).toBe('cacablu-20261231-090507.avi');
  });

  it('follows the format with the file extension', () => {
    expect(withFormatExtension('demo.MP4', 'avi')).toBe('demo.avi');
    expect(withFormatExtension('demo v1.2', 'mp4')).toBe('demo v1.2.mp4');
  });

  it('accepts only plain file names that Phoenix accepts', () => {
    expect(isValidRecordingFileName('Demo (final) #1.MP4', 'mp4')).toBe(true);
    expect(isValidRecordingFileName('vídeo ñ 日本.mp4', 'mp4')).toBe(true);
    for (const name of ['', '.mp4', '../a.mp4', 'a\\b.mp4', 'C:a.mp4', 'a?.mp4', 'con.mp4', 'LPT1.mp4', 'a.avi',
      `${'é'.repeat(100)}.mp4`]) {
      expect(isValidRecordingFileName(name, 'mp4'), name).toBe(false);
    }
  });

  it('reports the fields to correct', () => {
    const draft = createRecordingDraft(10, date);
    expect(validateRecordingDraft(draft)).toEqual([]);
    expect(validateRecordingDraft({ ...draft, startTime: -1, endTime: Number.NaN, fileName: 'a.avi' })
      .map((error) => error.path)).toEqual(['startTime', 'endTime', 'fileName']);
    expect(validateRecordingDraft({ ...draft, startTime: 5, endTime: 5 }).map((error) => error.path)).toEqual(['endTime']);
  });
});
