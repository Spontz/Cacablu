import { describe, expect, it } from 'vitest';

import { shouldAutoOpenAssetInspector } from '../../src/layout/asset-inspector-visibility';

describe('shouldAutoOpenAssetInspector', () => {
  it('does not auto-open the Inspector for CAM or GLSL editor assets', () => {
    expect(shouldAutoOpenAssetInspector('camera.cam')).toBe(false);
    expect(shouldAutoOpenAssetInspector('CAMERA.CAM')).toBe(false);
    expect(shouldAutoOpenAssetInspector('shader.glsl')).toBe(false);
    expect(shouldAutoOpenAssetInspector('SHADER.GLSL')).toBe(false);
  });

  it('keeps automatic inspection for other files and exact extension matches only', () => {
    expect(shouldAutoOpenAssetInspector('texture.png')).toBe(true);
    expect(shouldAutoOpenAssetInspector('camera.cam.backup')).toBe(true);
    expect(shouldAutoOpenAssetInspector('shader.glsl.txt')).toBe(true);
  });
});
