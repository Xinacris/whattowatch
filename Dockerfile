# Self-hosting on Coolify (Oracle ARM64). Vercel ignores this file.
# One build stage makes both Next apps; the `web` and `match` targets each run one of them.
# deploy/docker-compose.yml puts Caddy in front to do what Vercel microfrontends routing does.
FROM node:24-alpine AS build
WORKDIR /repo
RUN corepack enable
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_OUTPUT=standalone
COPY . .
# apps/mobile (Expo) is left out.
RUN pnpm install --frozen-lockfile --filter "whattowatch-web..." --filter "whattowatch-match..."
ARG SITE_URL
ENV SITE_URL=$SITE_URL
RUN pnpm --filter whattowatch-web --filter whattowatch-match build

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0
RUN addgroup -S app && adduser -S app -G app

FROM runtime AS web
COPY --from=build --chown=app:app /repo/apps/web/.next/standalone ./
COPY --from=build --chown=app:app /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=app:app /repo/apps/web/public ./apps/web/public
USER app
ENV PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD wget -qO- http://127.0.0.1:3000/ >/dev/null || exit 1
CMD ["node", "apps/web/server.js"]

FROM runtime AS match
COPY --from=build --chown=app:app /repo/apps/match/.next/standalone ./
COPY --from=build --chown=app:app /repo/apps/match/.next/static ./apps/match/.next/static
USER app
ENV PORT=3001
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD wget -qO- http://127.0.0.1:3001/match/api/status >/dev/null || exit 1
CMD ["node", "apps/match/server.js"]

# The router: Caddy with deploy/Caddyfile baked in.
FROM caddy:2-alpine AS router
COPY deploy/Caddyfile /etc/caddy/Caddyfile
