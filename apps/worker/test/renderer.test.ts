import type { Browser } from "playwright";
import { describe, expect, it, vi } from "vitest";
import { createPdfRenderer } from "../src/pdf/renderer.ts";

// The shared Chromium with a fake browser: a stuck render times out, closes its browser and
// lets the next render start on a fresh one.

type PdfFn = () => Promise<Buffer>;

function fakeBrowsers(pdfs: PdfFn[]) {
  const browsers: { close: ReturnType<typeof vi.fn>; connected: boolean }[] = [];
  let n = 0;
  const launch = vi.fn(async () => {
    const state = { connected: true, close: vi.fn(async () => {}) };
    let hang: (() => void) | null = null;
    state.close.mockImplementation(async () => {
      state.connected = false;
      hang?.(); // a closed browser fails its pending page calls
    });
    browsers.push(state);
    return {
      isConnected: () => state.connected,
      close: state.close,
      newContext: async () => ({
        close: async () => {
          if (!state.connected) throw new Error("browser closed");
        },
        newPage: async () => ({
          route: async () => {},
          setContent: async () => {},
          evaluate: async () => {},
          pdf: () => {
            const next = pdfs[n++]!;
            return new Promise<Buffer>((resolve, reject) => {
              hang = () => reject(new Error("Target closed"));
              next().then(resolve, reject);
            });
          },
        }),
      }),
    } as unknown as Browser;
  });
  return { launch, browsers };
}

const ok = (s: string) => async () => Buffer.from(s);
const never: PdfFn = () => new Promise(() => {});

describe("pdf renderer", () => {
  it("reuses one browser for renders that finish in time", async () => {
    const { launch, browsers } = fakeBrowsers([ok("a"), ok("b")]);
    const r = createPdfRenderer({ launch, timeoutMs: 1_000 });
    expect(String(await r.render("<p>1</p>"))).toBe("a");
    expect(String(await r.render("<p>2</p>"))).toBe("b");
    expect(launch).toHaveBeenCalledTimes(1);
    await r.close();
    expect(browsers[0]!.close).toHaveBeenCalledTimes(1);
  });

  it("fails a stuck render at the timeout, closes its browser, and the queued render goes on", async () => {
    const { launch, browsers } = fakeBrowsers([never, ok("next")]);
    const r = createPdfRenderer({ launch, timeoutMs: 30 });
    const stuck = r.render("<p>stuck</p>");
    const queued = r.render("<p>next</p>"); // waits behind the stuck one
    await expect(stuck).rejects.toThrow("pdf_render_timeout");
    expect(String(await queued)).toBe("next");
    expect(browsers[0]!.close).toHaveBeenCalled();
    expect(launch).toHaveBeenCalledTimes(2);
    await r.close();
  });

  it("does not relaunch for an ordinary failure", async () => {
    const { launch } = fakeBrowsers([() => Promise.reject(new Error("bad html")), ok("fine")]);
    const r = createPdfRenderer({ launch, timeoutMs: 1_000 });
    await expect(r.render("<p>x</p>")).rejects.toThrow("bad html");
    expect(String(await r.render("<p>y</p>"))).toBe("fine");
    expect(launch).toHaveBeenCalledTimes(1);
    await r.close();
  });
});
