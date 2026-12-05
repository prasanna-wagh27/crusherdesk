import os, sys, json, base64
root, outp = sys.argv[1], sys.argv[2]   # root = out/ (served under /demo)
TYPES = {"html":"text/html; charset=utf-8","js":"application/javascript; charset=utf-8","css":"text/css; charset=utf-8",
 "txt":"text/plain; charset=utf-8","json":"application/json; charset=utf-8","webmanifest":"application/manifest+json",
 "svg":"image/svg+xml","png":"image/png","ico":"image/x-icon","woff2":"font/woff2","woff":"font/woff","map":"application/json"}
TEXT = {"html","js","css","txt","json","webmanifest","svg","map"}
files = {}
for dp, _, fs in os.walk(root):
    for f in fs:
        p = os.path.join(dp, f); rel = "/demo/" + os.path.relpath(p, root).replace(os.sep, "/")
        ext = f.rsplit(".", 1)[-1] if "." in f else ""
        data = open(p, "rb").read()
        if ext in TEXT:
            files[rel] = [TYPES.get(ext, "application/octet-stream"), 0, data.decode("utf-8")]
        else:
            files[rel] = [TYPES.get(ext, "application/octet-stream"), 1, base64.b64encode(data).decode()]
js = "const FILES = " + json.dumps(files, separators=(",", ":")) + ";\n" + r'''
const cache = new Map();
function body(e) {
  if (!e[1]) return e[2];
  let b = cache.get(e);
  if (!b) { const s = atob(e[2]); b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); cache.set(e, b); }
  return b;
}
function headers(path, type) {
  const h = new Headers({ "content-type": type, "x-robots-tag": "noindex, nofollow", "x-content-type-options": "nosniff" });
  if (path.startsWith("/demo/_next/static/")) h.set("cache-control", "public, max-age=31536000, immutable");
  else if (path === "/demo/sw.js") { h.set("cache-control", "no-cache"); h.set("service-worker-allowed", "/demo/"); }
  else if (path.startsWith("/demo/icons/")) h.set("cache-control", "public, max-age=86400");
  else h.set("cache-control", "public, max-age=0, must-revalidate");
  return h;
}
export default {
  async fetch(req) {
    const url = new URL(req.url);
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    let p = decodeURIComponent(url.pathname);
    if (p === "/" || p === "/demo") return Response.redirect(url.origin + "/demo/" + url.search, 302);
    let e = FILES[p], key = p;
    if (!e && p.endsWith("/")) { key = p + "index.html"; e = FILES[key]; }
    if (!e && !p.endsWith("/") && FILES[p + "/index.html"]) return Response.redirect(url.origin + p + "/" + url.search, 308);
    let status = 200;
    if (!e) { key = "/demo/404.html"; e = FILES[key]; status = 404; }
    const h = headers(key, e[0]);
    return new Response(req.method === "HEAD" ? null : body(e), { status, headers: h });
  }
};
'''
open(outp, "w").write(js)
print(len(files), "files,", len(js)//1024, "KB worker")
