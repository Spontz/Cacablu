import { describe, expect, it } from 'vitest';

import type { DbBar } from '../../src/db/db-schema';
import {
  buildDemoSettingsPayload,
  demoSettingsFromProject,
  validateDemoSettingsDraft,
  type DemoSettingsDraft,
} from '../../src/services/demo-settings';

function bar(id: number, endTime: number): DbBar {
  return {
    id,
    name: `Bar ${id}`,
    type: 'scene',
    layer: 0,
    startTime: 0,
    endTime,
    enabled: true,
    selected: false,
    script: '',
    srcBlending: '',
    dstBlending: '',
    blendingEQ: '',
    srcAlpha: '',
    dstAlpha: '',
  };
}

function draft(demoEnd: number): DemoSettingsDraft {
  return {
    demoName: 'Manual duration',
    demoEnd,
    loop: true,
    sound: true,
    debugGrid: false,
    logDetail: 2,
  };
}

describe('Demo Settings duration', () => {
  it('reads the manually configured end even when sections extend past it', () => {
    const settings = demoSettingsFromProject({
      variables: new Map([['endTime', '12.5']]),
      bars: [bar(1, 40)],
    });

    expect(settings.demoEnd).toBe(12.5);
    expect(buildDemoSettingsPayload(settings).demoEnd).toBe(12.5);
  });

  it('uses the latest section end only as a legacy fallback when endTime is absent', () => {
    const settings = demoSettingsFromProject({
      variables: new Map(),
      bars: [bar(1, 8), bar(2, 23.75)],
    });

    expect(settings.demoEnd).toBe(23.75);
  });

  it('treats malformed stored endTime as legacy data', () => {
    const settings = demoSettingsFromProject({
      variables: new Map([['endTime', '12 seconds']]),
      bars: [bar(1, 18)],
    });

    expect(settings.demoEnd).toBe(18);
  });

  it('rejects a negative or non-finite manual end', () => {
    expect(validateDemoSettingsDraft(draft(-1)).map((error) => error.path)).toContain('demoEnd');
    expect(validateDemoSettingsDraft(draft(Number.NaN)).map((error) => error.path)).toContain('demoEnd');
    expect(validateDemoSettingsDraft(draft(0))).toEqual([]);
  });
});

describe('Demo Settings tempo', () => {
  it('sends the stored BPM and omits it when the project has none, so Phoenix keeps its own', () => {
    const stored = demoSettingsFromProject({ variables: new Map([['demoBpm', '145']]), bars: [] });
    const missing = demoSettingsFromProject({ variables: new Map(), bars: [] });

    expect(buildDemoSettingsPayload(stored).demoBpm).toBe(145);
    expect(buildDemoSettingsPayload(missing)).not.toHaveProperty('demoBpm');
  });

  it('rejects a tempo that is not positive', () => {
    expect(validateDemoSettingsDraft({ ...draft(10), demoBpm: 0 }).map((error) => error.path)).toContain('demoBpm');
  });

  it('sends the loading screen of the project with its section header', () => {
    const stored = demoSettingsFromProject({ variables: new Map([['loaderCode', 'id loader']]), bars: [] });

    expect(atob(buildDemoSettingsPayload(stored).loaderBase64 ?? '')).toBe(':::loading\r\nid loader');
    expect(buildDemoSettingsPayload(draft(10))).not.toHaveProperty('loaderBase64');
  });
});
