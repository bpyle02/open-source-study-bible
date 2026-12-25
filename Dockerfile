# syntax=docker/dockerfile:1

# Matches the Node version used locally (node:sqlite is built in).
FROM node:24-bookworm-slim AS base
WORKDIR /app

# Install workspace dependencies once, with only the package manifests copied
# so source changes do not invalidate the npm layer.
FROM base AS deps
COPY package.json package-lock.json ./
COPY packages/domain/package.json packages/domain/
COPY packages/search/package.json packages/search/
COPY packages/content-pipeline/package.json packages/content-pipeline/
COPY packages/api/package.json packages/api/
COPY packages/client/package.json packages/client/
RUN npm ci

FROM deps AS build
COPY tsconfig.base.json ./
COPY packages ./packages
RUN npm run build

# API and content-import runtime.
FROM base AS api
ENV NODE_ENV=production
COPY package.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY docker/import-bundle.sh /usr/local/bin/import-bundle.sh
RUN chmod +x /usr/local/bin/import-bundle.sh
EXPOSE 3000
CMD ["node", "packages/api/dist/cli.js", "serve"]

# Static client served by nginx, which proxies /api to the API service.
FROM nginx:1.27-alpine AS client
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/packages/client/dist /usr/share/nginx/html
EXPOSE 80
