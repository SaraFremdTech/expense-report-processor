FROM node:24.24.0-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY packages/platform/package.json packages/platform/
COPY packages/core/package.json packages/core/
COPY infra/package.json infra/
RUN npm ci --omit=dev --no-audit --no-fund
COPY packages/core/src packages/core/src
COPY packages/platform/src packages/platform/src
COPY infra/src infra/src
USER node
CMD ["node", "infra/src/setup.ts"]
