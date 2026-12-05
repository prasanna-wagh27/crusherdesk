export interface ImagePixels {
  width: 384 | 576;
  height: number;
  /** Unpremultiplied, row-major RGBA. Transparent pixels are composited on white. */
  data: Uint8ClampedArray | Uint8Array;
}
export interface Bitmap {
  width: 384 | 576;
  height: number;
  /** Eight pixels per byte, leftmost pixel at the most significant bit. A set bit is black. */
  bytes: Uint8Array;
}
export const BLACK_THRESHOLD = 160;

export function rasterize(
  image: ImagePixels,
  options: { threshold?: number; dither?: boolean } = {},
): Bitmap {
  const { width, height, data } = image;
  const threshold = options.threshold ?? BLACK_THRESHOLD;
  if (
    ![384, 576].includes(width) ||
    !Number.isInteger(height) ||
    height < 1 ||
    data.length !== width * height * 4
  )
    throw new RangeError("Invalid print raster dimensions");
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 255)
    throw new RangeError("Invalid threshold");
  const stride = width / 8;
  const bytes = new Uint8Array(stride * height);
  let current = new Float32Array(width + 2);
  let next = new Float32Array(width + 2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const alpha = data[p + 3]! / 255;
      const light =
        alpha * (data[p]! * 0.299 + data[p + 1]! * 0.587 + data[p + 2]! * 0.114) + (1 - alpha) * 255;
      const pos = x + 1;
      const value = light + current[pos]!;
      const black = value < threshold;
      if (black) {
        const address = y * stride + (x >> 3);
        bytes[address] = bytes[address]! | (128 >> (x & 7));
      }
      if (options.dither) {
        const error = (value - (black ? 0 : 255)) / 16;
        current[pos + 1] = current[pos + 1]! + error * 7;
        next[pos - 1] = next[pos - 1]! + error * 3;
        next[pos] = next[pos]! + error * 5;
        next[pos + 1] = next[pos + 1]! + error;
      }
    }
    [current, next] = [next, current];
    next.fill(0);
  }
  return { width, height, bytes };
}
