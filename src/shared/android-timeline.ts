/** The name of the Source of Android Timeline exports: what an upload asks for, and what the History records. */
export const ANDROID_TIMELINE_SOURCE = "android-timeline";

/**
 * The arrays of a `Timeline.json` that its Source Reader takes entries from: a file without `semanticSegments` as a
 * list isn't one.
 */
export const TIMELINE_ARRAYS: readonly string[] = ["semanticSegments", "rawSignals"];

/** The array of a `Timeline.json`'s semantic segments, without which a file isn't one. */
export const TIMELINE_SEGMENTS = "semanticSegments";
