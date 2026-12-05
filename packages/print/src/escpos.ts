import { type PrinterProfile, SAFE_PRINTER } from "./profiles.ts";
import type { Bitmap } from "./raster.ts";

export function encodeEscPos(bitmap: Bitmap, profile: PrinterProfile = SAFE_PRINTER): Uint8Array {
  const { width, height, bytes } = bitmap;
  const stride = width / 8;
  if (
    width !== profile.width ||
    ![384, 576].includes(width) ||
    !Number.isInteger(height) ||
    height < 1 ||
    stride * height !== bytes.length
  )
    throw new RangeError("Bitmap does not fit printer profile");
  if (!Number.isInteger(profile.bandRows) || profile.bandRows < 1 || profile.bandRows > 256)
    throw new RangeError("Invalid raster band height");
  const density = profile.densityCommand ?? [];
  if (density.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 255))
    throw new RangeError("Invalid printer density command");
  const bands = Math.ceil(height / profile.bandRows);
  const result = new Uint8Array(2 + density.length + 8 * bands + bytes.length + 3 + (profile.cutter ? 4 : 0));
  result.set([0x1b, 0x40], 0); // ESC @
  result.set(density, 2);
  let offset = 2 + density.length;
  for (let y = 0; y < height; y += profile.bandRows) {
    const rows = Math.min(profile.bandRows, height - y);
    result.set([0x1d, 0x76, 0x30, 0, stride, 0, rows & 255, rows >> 8], offset); // GS v 0
    offset += 8;
    const band = bytes.subarray(y * stride, (y + rows) * stride);
    result.set(band, offset);
    offset += band.length;
  }
  result.set([0x1b, 0x64, 4], offset); // ESC d 4 line feed
  if (profile.cutter) result.set([0x1d, 0x56, 66, 0], offset + 3); // GS V 66 partial cut
  return result;
}

export function* sppChunks(data: Uint8Array, profile: PrinterProfile = SAFE_PRINTER) {
  if (!Number.isInteger(profile.chunkBytes) || profile.chunkBytes < 1 || profile.chunkBytes > 512)
    throw new RangeError("Invalid SPP chunk size");
  for (let offset = 0; offset < data.length; offset += profile.chunkBytes)
    yield data.subarray(offset, offset + profile.chunkBytes);
}

export async function sendSpp(
  data: Uint8Array,
  write: (chunk: Uint8Array) => Promise<void>,
  wait: (ms: number) => Promise<void>,
  profile: PrinterProfile = SAFE_PRINTER,
) {
  let first = true;
  for (const chunk of sppChunks(data, profile)) {
    if (!first) await wait(profile.chunkDelayMs);
    await write(chunk);
    first = false;
  }
}
