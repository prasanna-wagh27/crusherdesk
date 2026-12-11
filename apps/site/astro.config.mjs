import { defineConfig } from "astro/config";

// Static site: Cloudflare Pages serves dist/ as plain files.
export default defineConfig({
  site: "https://crusherdesk.com",
  trailingSlash: "ignore",
  build: { format: "directory" },
});
