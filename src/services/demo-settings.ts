import type { ProjectDatabase } from '../db/db-schema';
import { LOG_DETAIL_OPTIONS, type DemoSettings, type LogDetail } from '../phoenix/demo-settings-client';

export interface DemoSettingsDraft {
  demoName: string;
  demoEnd: number;
  loop: boolean;
  sound: boolean;
  debugGrid: boolean;
  logDetail: LogDetail;
  /** Tempo of the "beatPhase" variable; undefined keeps the one Phoenix has. */
  demoBpm?: number;
  /** Loading screen script of the project (config/loader.spo); undefined keeps the one Phoenix has. */
  loader?: string;
}

export interface DemoSettingsValidationError {
  path: string;
  message: string;
}

export function demoSettingsFromProject(
  db: (Pick<ProjectDatabase, 'variables'> & Partial<Pick<ProjectDatabase, 'bars'>>) | null,
): DemoSettingsDraft {
  const variables = db?.variables ?? new Map<string, string>();
  const rawDemoEnd = variables.get('endTime')?.trim() ?? '';
  const storedDemoEnd = rawDemoEnd === '' ? Number.NaN : Number(rawDemoEnd);
  return {
    demoName: readString(variables, ['demoName', 'demo_name'], 'Phoenix demo engine'),
    demoEnd: Number.isFinite(storedDemoEnd) && storedDemoEnd >= 0
      ? storedDemoEnd
      : calculateDemoEnd(db?.bars ? { bars: db.bars } : null),
    loop: readBoolean(variables, ['demoLoop', 'loop'], true),
    sound: readBoolean(variables, ['demoSound', 'sound'], true),
    debugGrid: readBoolean(variables, ['debugEnableGrid'], true),
    logDetail: readLogDetail(variables, ['logDetail', 'log_detail'], 1),
    ...readBpm(variables),
    ...readLoader(variables),
  };
}

function readLoader(variables: ReadonlyMap<string, string>): { loader?: string } {
  const code = variables.get('loaderCode')?.trimStart() ?? '';
  if (code === '') return {};
  return { loader: code.startsWith(':::loading') ? code : `:::loading\r\n${code}` };
}

function toBase64(value: string): string {
  return btoa(Array.from(new TextEncoder().encode(value), (byte) => String.fromCharCode(byte)).join(''));
}

function readBpm(variables: ReadonlyMap<string, string>): { demoBpm?: number } {
  const value = Number(variables.get('demoBpm') ?? variables.get('demo_bpm') ?? '');
  return Number.isFinite(value) && value > 0 ? { demoBpm: value } : {};
}

export function calculateDemoEnd(db: Pick<ProjectDatabase, 'bars'> | null): number {
  if (!db || db.bars.length === 0) return 0;
  return db.bars.reduce((max, bar) => (
    Number.isFinite(bar.endTime) && bar.endTime > max ? bar.endTime : max
  ), 0);
}

export function buildDemoSettingsPayload(draft: DemoSettingsDraft): DemoSettings {
  return {
    demoName: draft.demoName.trim(),
    loop: draft.loop,
    sound: draft.sound,
    debugFloor: draft.debugGrid,
    logDetail: draft.logDetail,
    demoEnd: draft.demoEnd,
    ...(draft.demoBpm === undefined ? {} : { demoBpm: draft.demoBpm }),
    ...(draft.loader === undefined ? {} : { loaderBase64: toBase64(draft.loader) }),
  };
}

export function validateDemoSettingsDraft(draft: DemoSettingsDraft): DemoSettingsValidationError[] {
  const errors: DemoSettingsValidationError[] = [];
  if (draft.demoName.trim().length === 0) {
    errors.push({ path: 'demoName', message: 'Demo title is required.' });
  }
  if (!Number.isFinite(draft.demoEnd) || draft.demoEnd < 0) {
    errors.push({ path: 'demoEnd', message: 'Demo end must be a finite time greater than or equal to 0.' });
  }
  if (draft.demoBpm !== undefined && !(draft.demoBpm > 0 && draft.demoBpm <= 1000)) {
    errors.push({ path: 'demoBpm', message: 'Demo BPM must be between 1 and 1000, or empty.' });
  }
  if (!LOG_DETAIL_OPTIONS.some((option) => option.value === draft.logDetail)) {
    errors.push({ path: 'logDetail', message: 'Log detail is not supported.' });
  }
  return errors;
}

export function cloneDemoSettingsDraft(draft: DemoSettingsDraft): DemoSettingsDraft {
  return { ...draft };
}

function readString(variables: ReadonlyMap<string, string>, keys: readonly string[], fallback: string): string {
  for (const key of keys) {
    const value = variables.get(key);
    if (value && value.trim().length > 0) return value;
  }
  return fallback;
}

function readBoolean(variables: ReadonlyMap<string, string>, keys: readonly string[], fallback: boolean): boolean {
  for (const key of keys) {
    const raw = variables.get(key);
    if (raw !== undefined && raw !== '') return raw === '1' || raw.toLowerCase() === 'true';
  }
  return fallback;
}

function readLogDetail(variables: ReadonlyMap<string, string>, keys: readonly string[], fallback: LogDetail): LogDetail {
  for (const key of keys) {
    const value = Number.parseInt(variables.get(key) ?? '', 10);
    const normalized = value === 4 ? 3 : value;
    if (LOG_DETAIL_OPTIONS.some((option) => option.value === normalized)) return normalized as LogDetail;
  }
  return fallback;
}
