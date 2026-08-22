export interface SectionBlendValues {
  srcBlending: string;
  dstBlending: string;
  blendingEQ: string;
}

export function getChangedSectionBlendValues(
  current: SectionBlendValues,
  next: SectionBlendValues,
): SectionBlendValues | null {
  if (
    current.srcBlending === next.srcBlending
    && current.dstBlending === next.dstBlending
    && current.blendingEQ === next.blendingEQ
  ) {
    return null;
  }

  return { ...next };
}
