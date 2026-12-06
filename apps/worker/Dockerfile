FROM node:26.14.0-bookworm-slim AS deps
WORKDIR /app
RUN npm install --global pnpm@10.34.9
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/worker/package.json apps/worker/
COPY packages/adapters/package.json packages/adapters/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --prod --no-optional --ignore-scripts --filter @crusherdesk/worker...

FROM node:26.14.0-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/opt/playwright
COPY --from=deps /app ./
# Pull the shell matching the locked Playwright version and its OS libraries.
# The locked Fontsource packages supply the Latin and Devanagari WOFF2s used by the renderer.
RUN node apps/worker/node_modules/playwright/cli.js install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node /srv/files /srv/support
COPY apps/worker/src apps/worker/src
COPY packages/adapters/src packages/adapters/src
COPY packages/db/src packages/db/src
COPY packages/shared/src packages/shared/src
USER node
CMD ["node", "apps/worker/src/worker.ts"]
