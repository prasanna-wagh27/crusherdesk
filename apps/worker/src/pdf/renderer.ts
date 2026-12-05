import { type Browser, chromium } from "playwright";

export interface PdfRenderer {
  /** HTML (self-contained: fonts and styles inline) → PDF bytes. */
  render(html: string, opts?: { landscape?: boolean }): Promise<Buffer>;
  close(): Promise<void>;
}

/**
 * One headless Chromium for the whole worker, one page at a time (Tech Doc §20): a queue of
 * renders waits its turn instead of opening a browser each. The browser starts on the first
 * render and is started again if it ever dies. Pages never reach the network: the HTML carries
 * its own fonts, and requests are refused.
 */
export function createPdfRenderer(opts: { executablePath?: string | undefined } = {}): PdfRenderer {
  let browser: Browser | null = null;
  let tail: Promise<unknown> = Promise.resolve();

  async function ensure(): Promise<Browser> {
    if (browser?.isConnected()) return browser;
    browser = await chromium.launch({
      headless: true,
      ...(opts.executablePath ? { executablePath: opts.executablePath } : {}),
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    return browser;
  }

  async function renderOne(html: string, o: { landscape?: boolean }): Promise<Buffer> {
    const b = await ensure();
    const context = await b.newContext({ offline: true });
    try {
      const page = await context.newPage();
      await page.route("**/*", (route) => route.abort());
      await page.setContent(html, { waitUntil: "load" });
      await page.evaluate("document.fonts.ready").catch(() => {});
      return await page.pdf({
        format: "A4",
        landscape: o.landscape ?? false,
        printBackground: true,
        margin: { top: "14mm", right: "12mm", bottom: "14mm", left: "12mm" },
        preferCSSPageSize: false,
      });
    } finally {
      await context.close();
    }
  }

  return {
    render(html, o = {}) {
      const run = tail.then(() => renderOne(html, o));
      tail = run.catch(() => {}); // one failed render must not stop the next
      return run;
    },
    async close() {
      await tail;
      const b = browser;
      browser = null;
      await b?.close();
    },
  };
}
