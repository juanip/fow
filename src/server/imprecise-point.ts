/**
 * Whether an accuracy, as a Source reports it, is that of an Imprecise Point: worse than the threshold. One that wasn't
 * reported isn't.
 */
export function isImprecise(accuracyMeters: number | null, thresholdMeters: number): boolean {
  return accuracyMeters !== null && accuracyMeters > thresholdMeters;
}
