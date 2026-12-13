// Bundles dist/ into one Worker module with every file embedded.
// Uploading a single script needs only the account API token, which is why we
// skip Workers/Pages static-asset uploads (they use a separate upload JWT).
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";

const DIST = new URL("../dist/", import.meta.url).pathname;
const OUT = new URL("../.worker/", import.meta.url).pathname;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".pdf": "application/pdf",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
const TEXT = new Set([".html", ".css", ".js", ".svg", ".txt", ".xml"]);

const walk = (dir) =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

const files = {};
for (const p of walk(DIST)) {
  const ext = extname(p).toLowerCase();
  const type = TYPES[ext];
  if (!type) throw new Error(`No content type for ${p}`);
  const data = readFileSync(p);
  const text = TEXT.has(ext);
  files[`/${relative(DIST, p).split(sep).join("/")}`] = {
    t: type,
    b64: !text,
    d: text ? data.toString("utf8") : data.toString("base64"),
    e: createHash("sha1").update(data).digest("hex").slice(0, 16),
  };
}

const runtime = `
const SEC = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};
const decoded = new Map();
function body(f) {
  if (!f.b64) return f.d;
  let b = decoded.get(f);
  if (!b) {
    const s = atob(f.d);
    b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    decoded.set(f, b);
  }
  return b;
}
export default {
  async fetch(req) {
    const url = new URL(req.url);
    if (url.hostname === "www.crusherdesk.com") {
      url.hostname = "crusherdesk.com";
      return Response.redirect(url.toString(), 301);
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
    }
    const p = url.pathname;
    // One URL per page: /pune and /mr/pune redirect to their trailing-slash form.
    if (!p.endsWith("/") && FILES[p + "/index.html"]) {
      url.pathname = p + "/";
      return Response.redirect(url.toString(), 301);
    }
    let f = FILES[p] || FILES[p.endsWith("/") ? p + "index.html" : p + "/index.html"];
    let status = 200;
    if (!f) {
      f = FILES["/404.html"];
      status = 404;
    }
    const h = new Headers(SEC);
    h.set("content-type", f.t);
    h.set("etag", '"' + f.e + '"');
    h.set("cache-control", p.startsWith("/_astro/") ? "public, max-age=31536000, immutable" : "public, max-age=300, must-revalidate");
    if (status === 200 && req.headers.get("if-none-match") === '"' + f.e + '"') {
      return new Response(null, { status: 304, headers: h });
    }
    return new Response(req.method === "HEAD" ? null : body(f), { status, headers: h });
  },
};
`;

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "worker.js"), `const FILES = ${JSON.stringify(files)};\n${runtime}`);
console.log(`Bundled ${Object.keys(files).length} files into .worker/worker.js`);
