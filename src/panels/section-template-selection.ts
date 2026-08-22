export function getOnlySectionTemplate<T>(templates: readonly T[]): T | null {
  return templates.length === 1 ? templates[0] : null;
}
