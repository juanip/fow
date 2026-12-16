/** A Point whose accuracy is worse than this is an Imprecise Point. */
export const IMPRECISE_ACCURACY_METERS = 200;

/** Whether an accuracy, as a Source reports it, is that of an Imprecise Point. One that wasn't reported isn't. */
export function isImprecise(accuracyMeters: number | null): boolean {
  return accuracyMeters !== null && accuracyMeters > IMPRECISE_ACCURACY_METERS;
}
