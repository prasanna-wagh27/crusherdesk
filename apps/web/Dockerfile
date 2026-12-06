FROM node:26.14.0-bookworm-slim AS build
WORKDIR /app
RUN npm install --global pnpm@10.34.9
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/api-client/package.json packages/api-client/
COPY packages/db/package.json packages/db/
COPY packages/i18n/package.json packages/i18n/
COPY packages/print/package.json packages/print/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --ignore-scripts --filter @crusherdesk/web...
COPY tsconfig.base.json ./
COPY apps/web apps/web
COPY packages/api-client/src packages/api-client/src
COPY packages/i18n/src packages/i18n/src
COPY packages/print/src packages/print/src
COPY packages/shared/src packages/shared/src
RUN pnpm --filter @crusherdesk/web exec vite build

FROM caddy:2-alpine AS runtime
COPY apps/web/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv/web
USER 1000:1000
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -q -O /dev/null http://127.0.0.1:8080/
