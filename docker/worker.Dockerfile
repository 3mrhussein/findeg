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

FROM base AS runner
RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 worker

COPY --from=deps /pnpm/store /pnpm/store
COPY --chown=worker:nodejs . .
RUN pnpm install --offline --frozen-lockfile \
  && chown -R worker:nodejs /app/node_modules

ENV NODE_ENV="production"
USER worker

# Release reset runs this image with:
#   APP_ENV=staging pnpm --filter @findeg/db db:reset-synthetic
CMD ["pnpm", "--filter", "@findeg/backend", "worker:start"]
