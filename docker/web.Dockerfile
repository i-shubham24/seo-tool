# syntax=docker/dockerfile:1.7

ARG NODE_VERSION=22
ARG PNPM_VERSION=9.15.0

# Stage 1: Base Alpine + pinned pnpm
FROM node:${NODE_VERSION}-alpine AS base
ARG PNPM_VERSION

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV NEXT_TELEMETRY_DISABLED=1

RUN apk add --no-cache libc6-compat \
  && npm install -g "pnpm@${PNPM_VERSION}"

WORKDIR /app

# Stage 2: Install workspace dependencies (lockfile layer-cached)
FROM base AS deps

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json ./apps/web/package.json
COPY packages/db/package.json ./packages/db/package.json
COPY packages/providers/package.json ./packages/providers/package.json
COPY packages/ai/package.json ./packages/ai/package.json

RUN --mount=type=cache,id=pnpm-web,target=/pnpm/store \
    pnpm fetch --frozen-lockfile \
 && pnpm install --offline --frozen-lockfile

# Stage 3: Build workspace packages & Next.js standalone bundle
FROM deps AS builder

COPY tsconfig.base.json ./
COPY packages/db ./packages/db
COPY packages/providers ./packages/providers
COPY packages/ai ./packages/ai
COPY apps/web ./apps/web

RUN mkdir -p /app/apps/web/public

ENV NODE_ENV=production
ENV SKIP_ENV_VALIDATION=1
ENV NEXT_OUTPUT_STANDALONE=true
# Baked into the UI's Live/Sandbox data badge at build time (not a secret).
ARG DATAFORSEO_ENV=sandbox
ENV DATAFORSEO_ENV=${DATAFORSEO_ENV}

RUN pnpm --filter @seo/web... build

# Stage 4: Minimal hardened runtime image
FROM node:${NODE_VERSION}-alpine AS runner

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

WORKDIR /app

RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 --ingroup nodejs nextjs \
 && mkdir -p /data/reports \
 && chown -R nextjs:nodejs /app /data/reports

COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/public ./apps/web/public
COPY --from=builder --chown=nextjs:nodejs /app/packages/ai/skills ./packages/ai/skills

USER nextjs

EXPOSE 3000

CMD ["node", "apps/web/server.js"]
