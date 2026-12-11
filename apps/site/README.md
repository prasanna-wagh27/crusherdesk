# CrusherDesk marketing site

Static Astro site for crusherdesk.com. English lives at `/` and Marathi at `/mr/`. Copy is in `src/content/copy.ts`; the Pune and Pimpri-Chinchwad page (`/pune/`, `/mr/pune/`) has its own copy in `src/content/pune.ts`.

## Adding a page

List the English/Marathi pair in `src/content/routes.ts`. That one entry drives the page's canonical and hreflang tags and its entries in `/sitemap.xml` (built by `src/pages/sitemap.xml.ts`). Bump `updated` when a page's content changes meaningfully.

## Develop

```sh
pnpm --filter @crusherdesk/site dev      # http://localhost:4321
pnpm --filter @crusherdesk/site build    # writes dist/
```

## Deploy

The site runs as the Cloudflare Worker `crusherdesk-site`. All of `dist/` is embedded in a single script (`scripts/bundle-worker.mjs`), so a deploy is one script upload with the account API token. Custom domains: `crusherdesk.com`, plus `www`, which redirects to the apex.

```sh
pnpm --filter @crusherdesk/site run deploy   # build + bundle + wrangler deploy
```

Keep `dist/` well under the Worker size limit (3 MiB gzipped on the free plan). Fonts are woff2 only, and images are webp at two widths.

The `Deploy site` workflow runs the same deploy after CI passes on `main`. It needs the repository secret `CLOUDFLARE_API_TOKEN` (and `CLOUDFLARE_ACCOUNT_ID` if the token reaches more than one account); without it the job skips with a notice.

## Screenshots

The screens in `src/assets/screens/` come from the real web app, running against a throwaway database seeded with fictional data. To regenerate them, start local Postgres 16 and Redis, then run:

```sh
TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres \
TEST_WEB_VALKEY_URL=redis://localhost:6379/13 \
CHROMIUM_PATH=/path/to/chromium \
node apps/web/scripts/marketing-screenshots.ts /tmp/shots
```

Convert the PNGs you need to webp and copy them into `src/assets/screens/`. The hero challans (`src/content/slip-en.json`, `slip-mr.json`) are written by the same run, using `packages/print`.
