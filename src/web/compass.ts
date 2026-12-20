/**
 * The device's compass: which way the device's top points, in degrees clockwise from north, where the browser tells.
 * Android's browsers tell it without asking (`deviceorientationabsolute`); Safari on iOS tells it only once the user
 * allowed the motion sensors, which it asks for only from a tap. Elsewhere it is never told.
 */

import { normalized } from "./camera.ts";

/** What iOS Safari adds to the orientation event: the compass's heading, clockwise from north. */
interface WebKitOrientationEvent extends DeviceOrientationEvent {
  webkitCompassHeading?: number | null;
}

/** iOS Safari's way to ask for the motion sensors, from a tap. */
interface WithPermissionRequest {
  requestPermission?: () => Promise<"granted" | "denied">;
}

/**
 * How far the screen is turned from the device's natural orientation, in degrees clockwise. Safari before 16.4 tells it
 * only the old way, counter-clockwise.
 */
const screenAngle = (): number =>
  (screen.orientation as ScreenOrientation | undefined)?.angle ??
  normalized(-((window as { orientation?: number }).orientation ?? 0));

/** Where the top of the screen points, from the orientation's alpha: it turns counter-clockwise, from north. */
const fromAlpha = (alpha: number): number => normalized(screenAngle() - alpha);

/**
 * Tells the listener which way the explorer faces each time the compass moves, while the app is open: where the top
 * of the screen points, as the screen is held. On iOS, a tap on the page asks for the motion sensors, until the user
 * answers.
 */
export function watchCompass(listener: (heading: number) => void): void {
  if (!window.isSecureContext || !("DeviceOrientationEvent" in window)) return;

  // The window's type declares the event everywhere; only some browsers have it.
  if ("ondeviceorientationabsolute" in (window as object)) {
    window.addEventListener("deviceorientationabsolute", (event) => {
      if (event.alpha !== null) listener(fromAlpha(event.alpha));
    });
    return;
  }

  window.addEventListener("deviceorientation", (event: WebKitOrientationEvent) => {
    if (typeof event.webkitCompassHeading === "number" && event.webkitCompassHeading >= 0) {
      listener(normalized(event.webkitCompassHeading + screenAngle()));
    } else if (event.absolute && event.alpha !== null) {
      listener(fromAlpha(event.alpha));
    }
  });

  const withPermission = DeviceOrientationEvent as WithPermissionRequest;
  if (!withPermission.requestPermission) return;
  const ask = (): void => {
    withPermission
      .requestPermission?.()
      .then(() => {
        // Allowed or not, the user answered: Safari keeps the answer, and asking again shows nothing.
        document.removeEventListener("click", ask);
      })
      .catch((error: unknown) => {
        console.info("No compass yet:", error);
      });
  };
  document.addEventListener("click", ask);
}
