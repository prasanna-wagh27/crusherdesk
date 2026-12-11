# Outgrid console (admin.crusherdesk.com). Its own image and bundle: nothing here ships in apps/web.
FROM node:26.14.0-bookworm-slim AS build
WORKDIR /app
RUN npm install --global pnpm@10.34.9
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/admin/package.json apps/admin/
COPY apps/web/package.json apps/web/
COPY packages/api-client/package.json packages/api-client/
COPY packages/db/package.json packages/db/
COPY packages/i18n/package.json packages/i18n/
COPY packages/print/package.json packages/print/
COPY packages/shared/package.json packages/shared/
# apps/web's dependencies are installed too: the console reuses its UI kit (apps/web/src/components/ui).
RUN pnpm install --frozen-lockfile --ignore-scripts --filter @crusherdesk/admin... --filter @crusherdesk/web...
COPY tsconfig.base.json ./
COPY apps/admin apps/admin
COPY apps/web/src apps/web/src
COPY packages/api-client/src packages/api-client/src
COPY packages/i18n/src packages/i18n/src
COPY packages/shared/src packages/shared/src
RUN pnpm --filter @crusherdesk/admin exec vite build

FROM caddy:2-alpine AS runtime
COPY deploy/admin/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/admin/dist /srv/admin
USER 1000:1000
EXPOSE 8081
HEALTHCHECK --interval=30s --timeout=5s CMD wget -q -O /dev/null http://127.0.0.1:8081/
