import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

function fontFile(pkg: string, file: string): string {
  const dir = dirname(require.resolve(`${pkg}/package.json`));
  return readFileSync(join(dir, "files", file)).toString("base64");
}

let css: string | null = null;

/**
 * Noto Sans (Latin) and Noto Sans Devanagari (Marathi/Hindi, and the rupee sign), embedded as
 * data URIs: a PDF renders the same on any server, with no font installed and no network.
 * The browser falls through per glyph, so Latin text uses Noto Sans and Devanagari the other.
 */
export function fontCss(): string {
  if (css) return css;
  const face = (family: string, weight: number, pkg: string, file: string) =>
    `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;` +
    `src:url(data:font/woff2;base64,${fontFile(pkg, file)}) format('woff2');}`;
  css = [
    face("CD Latin", 400, "@fontsource/noto-sans", "noto-sans-latin-400-normal.woff2"),
    face("CD Latin", 700, "@fontsource/noto-sans", "noto-sans-latin-700-normal.woff2"),
    face(
      "CD Devanagari",
      400,
      "@fontsource/noto-sans-devanagari",
      "noto-sans-devanagari-devanagari-400-normal.woff2",
    ),
    face(
      "CD Devanagari",
      700,
      "@fontsource/noto-sans-devanagari",
      "noto-sans-devanagari-devanagari-700-normal.woff2",
    ),
  ].join("\n");
  return css;
}
