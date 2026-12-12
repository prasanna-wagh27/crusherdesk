import react from "@astrojs/react";
import { defineConfig } from "astro/config";

// Static site: Cloudflare Pages serves dist/ as plain files.
export default defineConfig({
  site: "https://crusherdesk.com",
  // React only for the shadcn dropdown island on the brass calculator.
  integrations: [react()],
  trailingSlash: "ignore",
  build: { format: "directory" },
});
