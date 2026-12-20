import type { LatLon } from "./lat-lon.ts";

/** What `watchCurrentPosition` tells as the device learns where it is, or stops being allowed to. */
export interface CurrentPositionListener {
  /** The Current Position is known, or has changed. */
  known(position: LatLon): void;
  /** The user took back the permission: there is no Current Position any longer. */
  lost(): void;
}

/**
 * Tells the listener the Current Position as the device learns it, and again each time it changes, while the app is
 * open. Browsers give a position only in a secure context (HTTPS, or localhost), and only with the user's permission:
 * elsewhere, or when the device can't tell, it is never known, and the app goes on without one.
 */
export function watchCurrentPosition(listener: CurrentPositionListener): void {
  if (!window.isSecureContext || !("geolocation" in navigator)) return;
  navigator.geolocation.watchPosition(
    ({ coords }) => {
      listener.known({ lat: coords.latitude, lon: coords.longitude });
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
