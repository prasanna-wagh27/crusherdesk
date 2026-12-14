import { ApiError } from "@crusherdesk/api-client";
import { translator } from "@crusherdesk/i18n";
import { expect, it } from "vitest";
import { errorText } from "../src/lib/errors.ts";
import { fitPhoto, type PhotoCodec, PROOF_MAX_BYTES } from "../src/screens/proof.tsx";

const MB = 1024 * 1024;
const fileOf = (bytes: number, type: string, name = "IMG_1.jpg") =>
  new File([new Uint8Array(bytes)], name, { type });
type Image = { width: number; height: number; closed?: boolean; close: () => void };

/** Fake codec: the JPEG size grows with pixel count and quality, like a real camera photo. */
function codec(width: number, height: number, bytesPerPixel = 0.4) {
  const calls: { width: number; height: number; quality: number }[] = [];
  const image: Image = { width, height, close: () => (image.closed = true) };
  const fake: PhotoCodec<Image> = {
    decode: async () => image,
    encode: async (_image, w, h, quality) => {
      calls.push({ width: w, height: h, quality });
      return new Blob([new Uint8Array(Math.round(w * h * bytesPerPixel * quality))]);
    },
  };
  return { fake, calls, image };
}

const reason = (error: unknown) => (error instanceof ApiError ? error.details.keys : undefined);

it("leaves a photo that is already small and in a server format untouched", async () => {
  const { fake, calls } = codec(4000, 3000);
  const photo = fileOf(1.5 * MB, "image/jpeg");
  expect(await fitPhoto(photo, fake)).toBe(photo);
  expect(calls).toEqual([]);
  const exact = fileOf(PROOF_MAX_BYTES, "image/png");
  expect(await fitPhoto(exact, fake)).toBe(exact);
});

it("shrinks a 5 MB camera photo to a JPEG under 2 MB, keeping its shape", async () => {
  const { fake, calls, image } = codec(4000, 3000);
  const out = await fitPhoto(fileOf(5 * MB, "image/jpeg", "IMG_2041.JPG"), fake);
  expect(out.type).toBe("image/jpeg");
  expect(out.name).toBe("IMG_2041.jpg");
  expect(out.size).toBeGreaterThan(0);
  expect(out.size).toBeLessThanOrEqual(PROOF_MAX_BYTES);
  // never redrawn bigger than 2560 px on the long side, and the aspect ratio is kept
  expect(calls[0]).toMatchObject({ width: 2560, height: 1920 });
  const last = calls.at(-1)!;
  expect(last.width / last.height).toBeCloseTo(4 / 3, 2);
  expect(image.closed).toBe(true);
});

it("keeps lowering size and quality for a huge photo and gives up with a clear reason", async () => {
  const { fake, calls, image } = codec(12000, 9000, 50);
  const error = await fitPhoto(fileOf(40 * MB, "image/jpeg"), fake).catch((e: unknown) => e);
  expect(reason(error)).toEqual(["photo_too_large"]);
  expect(calls.length).toBe(15);
  expect(calls.at(-1)).toMatchObject({ width: 1024, quality: 0.6 });
  expect(image.closed).toBe(true);
  expect(errorText(translator("en"), error)).toContain("too large");
});

it("converts a small HEIC the browser can read, and names an unreadable one specifically", async () => {
  const { fake } = codec(1000, 800);
  const converted = await fitPhoto(fileOf(MB, "image/heic", "IMG.HEIC"), fake);
  expect(converted).toMatchObject({ type: "image/jpeg", name: "IMG.jpg" });

  const broken: PhotoCodec = {
    decode: () =>
      Promise.reject(new DOMException("The source image could not be decoded.", "InvalidStateError")),
    encode: async () => null,
  };
  const error = await fitPhoto(fileOf(3 * MB, "image/heic"), broken).catch((e: unknown) => e);
  expect(reason(error)).toEqual(["photo_unreadable"]);
  expect(error).toMatchObject({ details: { fields: ["proof"] } });
  for (const lang of ["en", "mr", "hi"] as const)
    expect(errorText(translator(lang), error)).not.toBe(translator(lang)("web.error.validation"));
  expect(errorText(translator("en"), error)).toContain("can't be opened");
});

it("refuses an empty file and a canvas that cannot encode", async () => {
  const empty = await fitPhoto(fileOf(0, "image/jpeg"), codec(10, 10).fake).catch((e: unknown) => e);
  expect(reason(empty)).toEqual(["photo_unreadable"]);
  const noCanvas: PhotoCodec = { decode: async () => ({ width: 10, height: 10 }), encode: async () => null };
  const error = await fitPhoto(fileOf(3 * MB, "image/png"), noCanvas).catch((e: unknown) => e);
  expect(reason(error)).toEqual(["photo_too_large"]);
});
