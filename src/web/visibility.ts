/** Whether the app is in view, as the modules that act only while it is are told. */
export interface Visibility {
  /** Whether the app is in view. */
  visible(): boolean;
  /** Calls `listener` each time the app goes out of view or comes back into it. */
  onChange(listener: () => void): void;
}
