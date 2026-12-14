# The images of a server installation. See docs/SERVER.md.
FROM node:22-bookworm-slim AS base
# Prisma needs OpenSSL.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

FROM base AS build
RUN npm ci
COPY . .
RUN cd apps/api && npx prisma generate
# The server's proxy sends /api to the API itself, so the web app needs no address for it.
RUN NEXT_STANDALONE=1 npm run build

# Changes the database to the new version, then stops.
FROM build AS migrate
WORKDIR /app/apps/api
CMD ["npx", "prisma", "migrate", "deploy"]

FROM base AS api
RUN npm ci --omit=dev -w apps/api && npm cache clean --force
COPY --from=build /app/node_modules/.prisma node_modules/.prisma
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/api/assets apps/api/assets
# A new volume gets this owner, so the app can write to it without being root.
RUN mkdir -p /data/receipts && chown -R node:node /data
ENV NODE_ENV=production RECEIPT_STORAGE_DIR=/data/receipts PORT=3001
USER node
WORKDIR /app/apps/api
EXPOSE 3001
CMD ["node", "dist/main.js"]

FROM node:22-bookworm-slim AS web
WORKDIR /app
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static apps/web/.next/static
COPY --from=build /app/apps/web/public apps/web/public
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]

# The same major version as the database, or pg_dump refuses to work.
FROM postgres:16-alpine AS backup
RUN apk add --no-cache rsync
COPY infra/backup.sh /usr/local/bin/backup
RUN chmod +x /usr/local/bin/backup
ENTRYPOINT []
CMD ["backup", "loop"]
