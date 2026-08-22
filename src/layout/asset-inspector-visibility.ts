export function shouldAutoOpenAssetInspector(fileName: string): boolean {
  const normalizedName = fileName.trim().toLowerCase();
  return !normalizedName.endsWith('.cam') && !normalizedName.endsWith('.glsl');
}
