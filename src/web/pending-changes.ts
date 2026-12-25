/**
 * Where some of the values the Settings panel shows are kept (the server, for the Settings; this device, for its own
 * choices): which values, and how to store changes of them, together.
 */
export interface ValueStore<V, K extends keyof V = keyof V> {
  readonly keys: readonly K[];
  /**
   * Stores these changes, given with its own values in force (a store may only take its values whole), and answers once
   * they are in force, with the values it now holds in force where it tells them (the server may keep a value otherwise
   * than asked). Fails with the reason they couldn't be stored.
   */
  store(changes: Partial<Pick<V, K>>, inForce: Partial<Pick<V, K>>): Promise<Partial<V> | undefined>;
}

/** How two values of each kind are compared, where being identical won't do. */
export type Sameness<V> = { [K in keyof V]?: (a: V[K], b: V[K]) => boolean };

/** What the Settings panel shows of its values. */
export interface PendingState<V> {
  /** The values in force, as far as they are known. */
  readonly inForce: Partial<V>;
  /** The Pending Changes: each value changed and not yet applied, as it was changed to. */
  readonly changes: Partial<V>;
  /** Whether the Pending Changes are being applied: meanwhile, no value can be changed. */
  readonly applying: boolean;
  /** Why the Pending Changes last applied couldn't all be, a reason per store that failed: to tell until dismissed. */
  readonly failures: readonly unknown[];
}

/** The Pending Changes of the Settings panel's values. */
export interface PendingChanges<V> {
  readonly state: PendingState<V>;
  /** Learns values in force: a Pending Change of one stays, unless it now equals it. */
  know(values: Partial<V>): void;
  /** The user changed a value: it is pending, unless it equals the value in force. */
  change<K extends keyof V>(key: K, value: V[K]): void;
  /** Undoes the Pending Change of a value. */
  undo(key: keyof V): void;
  /** Drops every Pending Change, and forgets the failures told. */
  discard(): void;
  /** Stores every Pending Change, each store's together, and answers once every store has answered. */
  apply(): Promise<void>;
  /** The Settings panel was opened. */
  opened(): void;
  /** The Settings panel was closed, in any way: what is pending is dropped, unless it is being applied. */
  closed(): void;
}

/**
 * Keeps the Pending Changes of the Settings panel's values, kept in `stores`, and tells `onChange` each change of them.
 *
 * A value changed is only pending until applied, and stops being so once it equals the value in force again, as `same`
 * compares them. Applying asks each store holding a Pending Change to store its own, at once: what one stores is in
 * force, and what one fails to store stays pending, with the reason, to retry or discard. A failure arriving with the
 * panel closed drops what failed instead, and is told when the panel is next opened.
 */
export function startPendingChanges<V extends object>(options: {
  stores: readonly ValueStore<V>[];
  same?: Sameness<V>;
  onChange?: () => void;
}): PendingChanges<V> {
  const { stores, onChange = () => undefined } = options;
  const same: Sameness<V> = options.same ?? {};
  let inForce: Partial<V> = {};
  let changes: Partial<V> = {};
  let applying = false;
  let failures: readonly unknown[] = [];
  let open = false;

  const equal = <K extends keyof V>(key: K, a: V[K], b: V[K]): boolean => {
    const sameness: ((a: V[K], b: V[K]) => boolean) | undefined = same[key];
    return sameness ? sameness(a, b) : Object.is(a, b);
  };

  /** The Pending Changes, with `key`'s as `value`: none if that equals the value in force, or is unknown. */
  const changedTo = <K extends keyof V>(key: K, value: V[K] | undefined): Partial<V> => {
    const { [key]: _dropped, ...others } = changes;
    const current = inForce[key];
    if (value === undefined || current === undefined || equal(key, value, current as V[K])) return others as Partial<V>;
    return { ...others, [key]: value } as Partial<V>;
  };

  /** Those of `values` that `store` keeps. */
  const keptIn = (store: ValueStore<V>, values: Partial<V>): Partial<V> => {
    const own: Partial<V> = {};
    for (const key of store.keys) if (key in values) own[key] = values[key];
    return own;
  };

  /** Asks `store` to store its Pending Changes, and puts in force what it did, or tells why it couldn't. */
  const storeIn = async (store: ValueStore<V>, own: Partial<V>): Promise<void> => {
    const keys = Object.keys(own) as (keyof V)[];
    try {
      const answered = await store.store(own, keptIn(store, inForce));
      inForce = { ...inForce, ...own, ...(answered ?? {}) };
      for (const key of keys) changes = changedTo(key, undefined);
    } catch (reason) {
      failures = [...failures, reason];
      if (!open) for (const key of keys) changes = changedTo(key, undefined);
    }
    onChange();
  };

  return {
    get state() {
      return { inForce, changes, applying, failures };
    },
    know(values) {
      inForce = { ...inForce, ...values };
      for (const key of Object.keys(values) as (keyof V)[]) changes = changedTo(key, changes[key]);
      onChange();
    },
    change(key, value) {
      if (applying || inForce[key] === undefined) return;
      changes = changedTo(key, value);
      onChange();
    },
    undo(key) {
      if (applying) return;
      changes = changedTo(key, undefined);
      onChange();
    },
    discard() {
      if (applying) return;
      changes = {};
      failures = [];
      onChange();
    },
    async apply() {
      if (applying) return;
      const asked = stores.map((store) => ({ store, own: keptIn(store, changes) }));
      const storing = asked.filter(({ own }) => Object.keys(own).length > 0);
      if (storing.length === 0) return;
      applying = true;
      failures = [];
      onChange();
      await Promise.all(storing.map(({ store, own }) => storeIn(store, own)));
      applying = false;
      onChange();
    },
    opened() {
      open = true;
      onChange();
    },
    closed() {
      open = false;
      if (!applying) {
        changes = {};
        failures = [];
      }
      onChange();
    },
  };
}
