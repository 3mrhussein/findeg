# syntax=docker/dockerfile:1

FROM node:24-alpine AS base
RUN apk add --no-cache libc6-compat \
  && corepack enable \
  && corepack prepare pnpm@11.24.0 --activate
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch --frozen-lockfile

FROM base AS builder
COPY --from=deps /pnpm/store /pnpm/store
COPY . .
RUN pnpm install --offline --frozen-lockfile

ARG DATABASE_URL
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_DEPLOYMENT_ID
ARG GIT_SHA
ARG SERVER_ACTIONS_ALLOWED_ORIGINS

ENV DATABASE_URL="$DATABASE_URL" \
    NEXT_PUBLIC_APP_URL="$NEXT_PUBLIC_APP_URL" \
    NEXT_PUBLIC_SITE_URL="$NEXT_PUBLIC_SITE_URL" \
    NEXT_DEPLOYMENT_ID="$NEXT_DEPLOYMENT_ID" \
    GIT_SHA="$GIT_SHA" \
    SERVER_ACTIONS_ALLOWED_ORIGINS="$SERVER_ACTIONS_ALLOWED_ORIGINS" \
    NEXT_TELEMETRY_DISABLED="1" \
    NODE_ENV="production"

RUN --mount=type=secret,id=next_server_actions_key,required=false \
  mkdir -p /app/frontend/storefront/public \
  && if [ -s /run/secrets/next_server_actions_key ]; then \
       export NEXT_SERVER_ACTIONS_ENCRYPTION_KEY="$(cat /run/secrets/next_server_actions_key)"; \
     fi \
  && pnpm --filter @findeg/storefront build

FROM node:24-alpine AS runner
RUN apk add --no-cache libc6-compat \
  && addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

WORKDIR /app
ENV NODE_ENV="production" \
    NEXT_TELEMETRY_DISABLED="1" \
    HOSTNAME="0.0.0.0" \
    PORT="3000"

COPY --from=builder --chown=nextjs:nodejs /app/frontend/storefront/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/frontend/storefront/.next/static ./frontend/storefront/.next/static
COPY --from=builder --chown=nextjs:nodejs /app/frontend/storefront/public ./frontend/storefront/public

USER nextjs
EXPOSE 3000
CMD ["node", "frontend/storefront/server.js"]
