FROM node:26.14.0-bookworm-slim AS deps
WORKDIR /app
RUN npm install --global pnpm@10.34.9
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/adapters/package.json packages/adapters/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --prod --no-optional --ignore-scripts --filter @crusherdesk/api...

FROM node:26.14.0-bookworm-slim AS base
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app ./
COPY apps/api/src apps/api/src
COPY packages/adapters/src packages/adapters/src
COPY packages/db/src packages/db/src
COPY packages/shared/src packages/shared/src

FROM base AS ops
COPY --from=deps /usr/local/lib/node_modules/pnpm /usr/local/lib/node_modules/pnpm
RUN ln -s ../lib/node_modules/pnpm/bin/pnpm.cjs /usr/local/bin/pnpm
COPY packages/db/migrations packages/db/migrations
USER node
CMD ["sh", "-ec", "pnpm db:migrate && pnpm db:roles"]

FROM base AS runtime
RUN install -d -o node -g node /srv/files
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>{if(!r.ok)process.exitCode=1}).catch(()=>{process.exitCode=1})"]
CMD ["node", "apps/api/src/server.ts"]
