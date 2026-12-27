# syntax=docker/dockerfile:1.7

ARG NODE_VERSION=22
ARG PNPM_VERSION=9.15.0

# Stage 1: Base Debian Bookworm Slim (glibc)
FROM node:${NODE_VERSION}-bookworm-slim AS base
ARG PNPM_VERSION

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV NO_TELEMETRY=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates \
      curl \
      git \
      jq \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g "pnpm@${PNPM_VERSION}"

WORKDIR /app

# Stage 2: Cached SquirrelScan CLI installer (auto-detects amd64 vs arm64)
FROM base AS squirrel-installer

RUN curl -fsSL https://install.squirrelscan.com | bash \
 && SQUIRREL_BIN="$(readlink -f "$(command -v squirrel || find /root/.squirrel /root/.local/bin /usr/local/bin -name squirrel -type f 2>/dev/null | head -n 1)")" \
 && test -f "${SQUIRREL_BIN}" \
 && cp -L "${SQUIRREL_BIN}" /usr/local/bin/squirrel.bin \
 && rm -f /usr/local/bin/squirrel \
 && mv /usr/local/bin/squirrel.bin /usr/local/bin/squirrel \
 && chmod 755 /usr/local/bin/squirrel \
 && NO_TELEMETRY=1 /usr/local/bin/squirrel --version

# Stage 3: Install workspace dependencies & build workers + shared packages
FROM base AS builder

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY apps/workers/package.json ./apps/workers/package.json
COPY packages/db/package.json ./packages/db/package.json
COPY packages/providers/package.json ./packages/providers/package.json
COPY packages/ai/package.json ./packages/ai/package.json

RUN --mount=type=cache,id=pnpm-workers,target=/pnpm/store \
    pnpm fetch --frozen-lockfile \
 && pnpm install --offline --frozen-lockfile

COPY packages/db ./packages/db
COPY packages/providers ./packages/providers
COPY packages/ai ./packages/ai
COPY apps/workers ./apps/workers

RUN pnpm --filter @seo/workers... build \
 && pnpm --filter @seo/db build

# Stage 4: Production runtime with Playwright Chromium + SquirrelScan CLI
FROM base AS runner

ENV NODE_ENV=production
ENV NO_TELEMETRY=1
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
ENV PLAYWRIGHT_SKIP_BROWSER_GC=1

WORKDIR /app

RUN groupadd --system --gid 1001 appgroup \
 && useradd --system --uid 1001 --gid 1001 --create-home appuser \
 && mkdir -p /data/reports /ms-playwright /tmp/squirrel \
 && chown -R appuser:appgroup /app /data/reports /ms-playwright /tmp/squirrel

COPY --from=builder --chown=appuser:appgroup /app/package.json ./package.json
COPY --from=builder --chown=appuser:appgroup /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=builder --chown=appuser:appgroup /app/node_modules ./node_modules
COPY --from=builder --chown=appuser:appgroup /app/packages/db ./packages/db
COPY --from=builder --chown=appuser:appgroup /app/packages/providers ./packages/providers
COPY --from=builder --chown=appuser:appgroup /app/packages/ai ./packages/ai
COPY --from=builder --chown=appuser:appgroup /app/apps/workers ./apps/workers

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      fontconfig \
      fonts-dejavu-core \
      fonts-liberation \
 && pnpm --filter @seo/workers exec playwright install --with-deps chromium \
 && chmod -R a+rX /ms-playwright \
 && rm -rf /var/lib/apt/lists/* /root/.cache

COPY --from=squirrel-installer --chmod=755 /usr/local/bin/squirrel /usr/local/bin/squirrel

USER appuser
RUN NO_TELEMETRY=1 squirrel --version \
 && test -d /ms-playwright

CMD ["node", "apps/workers/dist/index.js"]
