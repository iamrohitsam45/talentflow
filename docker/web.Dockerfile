# Static web app behind Caddy, which also proxies the API and handles HTTPS certificates.
# Used by the single-server deployment. The full AWS deployment serves the same files from S3 and CloudFront.
FROM node:22-bookworm-slim AS build
WORKDIR /app
ARG VITE_AUTH_MODE=clerk
ARG VITE_CLERK_PUBLISHABLE_KEY=
ENV VITE_AUTH_MODE=$VITE_AUTH_MODE VITE_CLERK_PUBLISHABLE_KEY=$VITE_CLERK_PUBLISHABLE_KEY
COPY . .
RUN npm ci --ignore-scripts && npm run build -w @talentflow/web

FROM caddy:2-alpine
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
