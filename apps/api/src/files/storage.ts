import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, rm, stat } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { type Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

/** A path under `root`, or null when the key tries to leave it (no `..`, no absolute paths). */
export function insideRoot(root: string, key: string): string | null {
  const base = resolve(root);
  const full = resolve(base, key);
  return full.startsWith(base + sep) ? full : null;
}

/** Thrown while streaming when the body outgrows the limit; the route maps it to 413. */
export class TooLargeError extends Error {
  constructor() {
    super("file_too_large");
    this.name = "TooLargeError";
  }
}

/**
 * Stream into a private file next to the final path. The caller validates, publishes and
 * removes it. On a failed stream, this function removes the partial file itself.
 */
export async function writeStream(
  path: string,
  body: Readable,
  maxBytes: number,
): Promise<{ temporary: string; bytes: number }> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.part`;
  let bytes = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      bytes += chunk.length;
      if (bytes > maxBytes) cb(new TooLargeError());
      else cb(null, chunk);
    },
  });
  const abort = (error?: Error) => counter.destroy(error ?? new Error("Upload aborted"));
  const onClose = () => {
    if (!body.readableEnded) abort();
  };
  body.once("error", abort);
  body.once("close", onClose);
  try {
    // `body` is only piped, never handed to pipeline(): a failure must not destroy the request
    // (the socket), or the client would see a reset instead of the 413 that follows.
    const writing = pipeline(counter, createWriteStream(temporary, { flags: "wx" }));
    if (body.destroyed && !body.readableEnded) abort();
    else body.pipe(counter);
    await writing;
    return { temporary, bytes };
  } catch (err) {
    await rm(temporary, { force: true });
    throw err;
  } finally {
    body.unpipe(counter);
    body.off("error", abort);
    body.off("close", onClose);
  }
}

/** First bytes of a file, for the magic-number check. */
export async function head(path: string, n = 16): Promise<Buffer> {
  const fh = await open(path, "r");
  try {
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fh.read(buf, 0, n, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

export const sizeOf = async (path: string): Promise<number | null> =>
  stat(path).then(
    (s) => s.size,
    () => null,
  );

export const readStream = (path: string) => createReadStream(path);
export const remove = (path: string) => rm(path, { force: true });

/** Does the content start like the type the client declared? */
export function matchesMime(mime: string, first: Buffer): boolean {
  const ascii = (from: number, to: number) => first.subarray(from, to).toString("latin1");
  switch (mime) {
    case "image/jpeg":
      return first[0] === 0xff && first[1] === 0xd8 && first[2] === 0xff;
    case "image/png":
      return first[0] === 0x89 && ascii(1, 4) === "PNG";
    case "image/webp":
      return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
    case "application/pdf":
      return ascii(0, 5) === "%PDF-";
    default:
      return false;
  }
}

export const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};
