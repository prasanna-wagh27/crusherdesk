# Cloudflare Pages deploy

The demo is served by a Pages `_worker.js` that embeds every file from `out/`
under `/demo/`, with noindex headers, caching rules and a `/` → `/demo/` redirect.

```sh
pnpm build
python3 scripts/cloudflare/build_worker.py out /tmp/_worker.js
python3 scripts/cloudflare/upload_worker.py /tmp/_worker.js   # needs a Cloudflare token with Pages: Edit
```

Project: `crusherdesk` (crusherdesk.pages.dev). Custom domain: crusherdesk.outgridlabs.com.
`upload_worker.py` expects the Authorization header to be injected; to run it
locally, add `headers={"Authorization": "Bearer " + os.environ["CLOUDFLARE_API_TOKEN"]}`
to the request, or use `npx wrangler pages deploy` on a folder with the worker.
