# API and worker images. Build from the repository root:
#   docker build -f docker/node.Dockerfile --build-arg APP=api -t talentflow-api .
FROM node:22-bookworm-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/config/package.json packages/config/
COPY packages/server-core/package.json packages/server-core/
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/ui/package.json packages/ui/
COPY packages/validation/package.json packages/validation/

FROM manifests AS build
ARG APP
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build -w @talentflow/${APP}

FROM manifests AS production-deps
ARG APP
RUN npm ci --omit=dev --ignore-scripts -w @talentflow/${APP}

FROM node:22-bookworm-slim
ARG APP
ENV NODE_ENV=production
WORKDIR /app
COPY --from=production-deps /app ./
COPY --from=build /app/apps/${APP}/dist ./apps/${APP}/dist
WORKDIR /app/apps/${APP}
USER node
EXPOSE 4000
# Node runs as PID 1 so it receives SIGTERM and can shut down cleanly.
CMD ["node", "--enable-source-maps", "dist/main.js"]
