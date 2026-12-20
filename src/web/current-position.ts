import type { HeadingReading } from "./camera.ts";
import type { LatLon } from "./lat-lon.ts";

/** Slower than this, in metres per second, the device isn't moving: the heading its GPS reports is noise. */
const MOVING_SPEED = 0.5;

/** What `watchCurrentPosition` tells as the device learns where it is, or stops being allowed to. */
export interface CurrentPositionListener {
  /** The Current Position is known, or has changed; and whether, and which way, the device is moving. */
  known(position: LatLon, movement: HeadingReading): void;
  /** The user took back the permission: there is no Current Position any longer. */
  lost(): void;
}

/**
 * Whether the browser can give this device's position at all: only in a secure context (HTTPS, or localhost), and only
 * where it offers geolocation. Even then the user may not allow it.
 */
export const positionAvailable = (): boolean => window.isSecureContext && "geolocation" in navigator;

/**
 * Tells the listener the Current Position as the device learns it, and again each time it changes, while the app is
 * open. Browsers give a position only in a secure context (HTTPS, or localhost), and only with the user's permission:
 * elsewhere, or when the device can't tell, it is never known, and the app goes on without one.
 */
export function watchCurrentPosition(listener: CurrentPositionListener): void {
  if (!positionAvailable()) return;
  navigator.geolocation.watchPosition(
    ({ coords }) => {
      listener.known({ lat: coords.latitude, lon: coords.longitude }, movementOf(coords));
    },
    (error) => {
      // Denied, unavailable or too slow: the app goes on without a Current Position.
      console.info(`No Current Position: ${error.message}`);
      if (error.code === error.PERMISSION_DENIED) listener.lost();
    },
    // A fix from the GPS where there is one; one a few seconds old is good enough to open the map on.
    { enableHighAccuracy: true, maximumAge: 10_000 },
  );
}

/**
 * Which way the device is moving, as its GPS reports it: `still` when it can't tell, which it can't standing still,
 * nor on a device without GPS.
 */
function movementOf({ heading, speed }: GeolocationCoordinates): HeadingReading {
  if (heading === null || !Number.isFinite(heading)) return "still";
  if (speed !== null && speed < MOVING_SPEED) return "still";
  return { movement: heading };
}
