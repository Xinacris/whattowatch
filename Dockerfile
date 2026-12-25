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
# The two apps' fetch caches share 1 GB of disk (packages/ui/src/server/fetch-cache-handler.cjs).
ENV PORT=3000 FETCH_CACHE_MAX_MB=800
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD wget -qO- http://127.0.0.1:3000/ >/dev/null || exit 1
CMD ["node", "apps/web/server.js"]

FROM runtime AS match
COPY --from=build --chown=app:app /repo/apps/match/.next/standalone ./
COPY --from=build --chown=app:app /repo/apps/match/.next/static ./apps/match/.next/static
USER app
ENV PORT=3001 FETCH_CACHE_MAX_MB=200
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD wget -qO- http://127.0.0.1:3001/match/api/status >/dev/null || exit 1
CMD ["node", "apps/match/server.js"]

# The router: Caddy with the geoip2 plugin and deploy/Caddyfile baked in.
# It sets X-Vercel-IP-Country from the visitor's IP, the header the apps read on Vercel.
# v1.4.0 accepts a fixed list of database types; ip-location-db's file has GeoLite2's
# layout but its own type name, so that name is added to the list before building.
FROM caddy:2-builder-alpine AS router-build
RUN apk add --no-cache git \
 && git clone --depth 1 --branch v1.4.0 https://github.com/zhangjiayin/caddy-geoip2 /src/caddy-geoip2 \
 && sed -i 's/"GeoLite2-Country":/"GeoLite2-Country", "Country (compat=GeoLite2-Country)":/' /src/caddy-geoip2/replacer/replacer.go \
 && grep -q 'Country (compat=GeoLite2-Country)' /src/caddy-geoip2/replacer/replacer.go \
 && xcaddy build --with github.com/zhangjiayin/caddy-geoip2=/src/caddy-geoip2

# IP to country: ip-location-db "user-country" (PDDL, public domain; no attribution needed),
# https://github.com/sapics/ip-location-db. Updated daily upstream; a rebuild refreshes it.
FROM alpine:3 AS geodb
RUN wget -qO /user-country.mmdb https://github.com/sapics/ip-location-db/releases/download/latest/user-country.mmdb \
 && test -s /user-country.mmdb

FROM caddy:2-alpine AS router
COPY --from=router-build /usr/bin/caddy /usr/bin/caddy
COPY --from=geodb /user-country.mmdb /geoip/user-country.mmdb
COPY deploy/Caddyfile /etc/caddy/Caddyfile
