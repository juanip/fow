/** A time the test lets go by: frames come only when it does, every 10 ms of it. */
export class FakeTime {
  now = 0;
  private next = 0;
  private readonly frames = new Map<number, () => void>();

  /** The time, as the code under test takes it: its clock, and its frames. */
  readonly time = {
    now: () => this.now,
    nextFrame: (callback: () => void) => {
      const id = ++this.next;
      this.frames.set(id, callback);
      return () => {
        this.frames.delete(id);
      };
    },
  };

  /** Lets `ms` milliseconds go by. */
  pass(ms: number): void {
    const end = this.now + ms;
    while (this.now < end) {
      this.now = Math.min(end, this.now + 10);
      const due = [...this.frames.values()];
      this.frames.clear();
      for (const frame of due) frame();
    }
  }

  /** How many frames are asked for and not yet come. */
  get waiting(): number {
    return this.frames.size;
  }
}
