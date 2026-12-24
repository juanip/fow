/**
 * Keeping the screen on: while the app is in view and this device's switch is on, the phone doesn't turn its screen
 * off nor lock by itself. Pure logic over a device that `main.ts` gives it: it knows nothing of the browser.
 */

/** A lock that keeps the screen on, as the browser grants it (`WakeLockSentinel`): it may be taken back at any time. */
export interface ScreenLock {
  /** Whether the screen is no longer kept on by it. */
  readonly released: boolean;
  addEventListener(type: "release", listener: () => void): void;
  release(): Promise<void>;
}

/** What the keeper needs of the device. */
export interface ScreenDevice {
  /** Asks for the screen to be kept on: rejects when the device refuses. */
  keepScreenOn(): Promise<ScreenLock>;
  visibility: {
    /** Whether the app is in view. */
    visible(): boolean;
    /** Calls `listener` each time the app goes out of view or comes back into it. */
    onChange(listener: () => void): void;
  };
  /** Calls `listener` each time the user touches the app. */
  onTouch(listener: () => void): void;
}

/** The keeper, started. */
export interface ScreenKeeper {
  /** The user switched keeping the screen on, or off. */
  turn(on: boolean): void;
}

/**
 * Keeps the screen on while the app is in view and the switch is on: asked for at once, and again each time the app
 * comes back into view. After a refusal, or a release while in view, it is asked for again only on the next touch or
 * return to view, never on a timer. At most one lock is held or requested at a time.
 */
export function startScreenKeeper(device: ScreenDevice, initiallyOn: boolean): ScreenKeeper {
  let on = initiallyOn;
  let held: ScreenLock | null = null;
  let pending = false;
  /**
   * The app came back into view, or was switched on again, while a request was pending: if that request comes to
   * nothing, the screen is asked for again.
   */
  let owed = false;

  const ask = (): void => {
    if (!on || !device.visibility.visible() || held || pending) return;
    pending = true;
    owed = false;
    device.keepScreenOn().then(
      (lock) => {
        pending = false;
        if (lock.released) {
          if (owed) ask();
        } else if (!on) {
          release(lock);
        } else {
          held = lock;
          lock.addEventListener("release", () => {
            if (held === lock) held = null;
          });
        }
      },
      () => {
        pending = false;
        if (owed) ask();
      },
    );
  };

  const release = (lock: ScreenLock): void => {
    lock.release().catch(console.error);
  };

  /** Asks now or, with a request pending, once that one comes to nothing. */
  const askAnew = (): void => {
    if (pending) owed = true;
    ask();
  };

  device.visibility.onChange(askAnew);
  device.onTouch(ask);
  ask();

  return {
    turn(nowOn) {
      on = nowOn;
      if (on) {
        askAnew();
      } else if (held) {
        release(held);
        held = null;
      }
    },
  };
}

/** Where browser storage keeps this device's switch. */
const CHOICE_KEY = "fow.keepScreenOn";

/** Whether this device keeps the screen on, as its switch says. */
export interface ScreenChoice {
  read(): boolean;
  keep(on: boolean): void;
}

/**
 * This device's choice, kept in browser storage: on until switched off. Without storage, or with storage that won't
 * take it, the choice lasts until the app closes.
 */
export function screenChoiceIn(storage: Pick<Storage, "getItem" | "setItem"> | undefined): ScreenChoice {
  let choice = storage?.getItem(CHOICE_KEY) !== "off";
  return {
    read: () => choice,
    keep(on) {
      choice = on;
      try {
        storage?.setItem(CHOICE_KEY, on ? "on" : "off");
      } catch (error) {
        console.error(error);
      }
    },
  };
}
