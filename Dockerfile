# One file, but a separate image for each target, so every component is deployed on its own.
FROM node:24.24.0-bookworm-slim AS base
WORKDIR /app
ENV NODE_ENV=production
# npm needs every package.json to check the lock file, but installs only what a target asks for.
COPY package.json package-lock.json .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY infra/package.json infra/
COPY packages/core/package.json packages/core/
COPY packages/platform/package.json packages/platform/

FROM base AS setup
RUN npm ci --omit=dev --workspace @expenses/infra --no-audit --no-fund
COPY packages packages
COPY infra/src infra/src
USER node
CMD ["node", "infra/src/setup.ts"]

FROM base AS api
RUN npm ci --omit=dev --workspace @expenses/api --no-audit --no-fund
COPY packages packages
COPY apps/api/src apps/api/src
USER node
EXPOSE 3000
CMD ["node", "apps/api/src/server.ts"]

FROM base AS worker
RUN npm ci --omit=dev --workspace @expenses/worker --no-audit --no-fund
COPY packages packages
COPY apps/worker/src apps/worker/src
USER node
CMD ["node", "apps/worker/src/main.ts"]
