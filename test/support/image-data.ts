/**
 * The browser's `ImageData`, as far as the Skin's images need it, for tests, which run without a browser: made from its
 * size, or from pixels and a width.
 */
export class StubImageData {
  /** The pixels, four values each: red, green, blue and opacity. */
  data: Uint8ClampedArray;
  /** The size, in pixels. */
  width: number;
  height: number;
  /** An image of `width` by `height` transparent pixels, or of these pixels, `width` wide. */
  constructor(first: Uint8ClampedArray | number, second: number, third?: number) {
    if (typeof first === "number") {
      this.data = new Uint8ClampedArray(first * second * 4);
      [this.width, this.height] = [first, second];
    } else {
      this.data = first;
      [this.width, this.height] = [second, third ?? first.length / 4 / second];
    }
  }
}
