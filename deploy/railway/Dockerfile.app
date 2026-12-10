# Railway: API and worker in one service, because Railway volumes cannot be
# shared and both processes read and write /srv/files. The VPS stack
# (deploy/docker-compose.prod.yml) keeps them as separate containers.
FROM node:26.14.0-bookworm-slim AS deps
WORKDIR /app
RUN npm install --global pnpm@10.34.9
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY packages/adapters/package.json packages/adapters/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --prod --no-optional --ignore-scripts \
    --filter @crusherdesk/api... --filter @crusherdesk/worker...

FROM node:26.14.0-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/opt/playwright \
    HOST=:: PORT=3000 FILES_ROOT=/srv/files SUPPORT_ROOT=/srv/support
COPY --from=deps /usr/local/lib/node_modules/pnpm /usr/local/lib/node_modules/pnpm
RUN ln -s ../lib/node_modules/pnpm/bin/pnpm.cjs /usr/local/bin/pnpm
COPY --from=deps /app ./
RUN node apps/worker/node_modules/playwright/cli.js install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/*
COPY apps/api/src apps/api/src
COPY apps/worker/src apps/worker/src
COPY packages/adapters/src packages/adapters/src
COPY packages/db/src packages/db/src
COPY packages/db/migrations packages/db/migrations
COPY packages/shared/src packages/shared/src
COPY deploy/railway/start.sh deploy/railway/migrate.sh deploy/railway/
EXPOSE 3000
# Starts as root only to take ownership of the Railway volume, then drops to node.
CMD ["bash", "deploy/railway/start.sh"]
