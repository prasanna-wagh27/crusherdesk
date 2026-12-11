import type { APIRoute } from "astro";
import { ROUTES } from "../content/routes.ts";

// One <url> per language version, each listing every version (itself included) plus x-default,
// as Google asks for hreflang in sitemaps.
export const GET: APIRoute = ({ site }) => {
  const abs = (p: string) => new URL(p, site).href;
  const urls = Object.values(ROUTES).flatMap((r) => {
    const alts = [
      `<xhtml:link rel="alternate" hreflang="en-IN" href="${abs(r.en)}"/>`,
      `<xhtml:link rel="alternate" hreflang="mr" href="${abs(r.mr)}"/>`,
      `<xhtml:link rel="alternate" hreflang="x-default" href="${abs(r.en)}"/>`,
    ].join("\n    ");
    return [r.en, r.mr].map(
      (p) => `  <url>\n    <loc>${abs(p)}</loc>\n    <lastmod>${r.updated}</lastmod>\n    ${alts}\n  </url>`,
    );
  });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.join("\n")}
</urlset>
`;
  return new Response(xml, { headers: { "content-type": "application/xml; charset=utf-8" } });
};
