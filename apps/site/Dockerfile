# syntax=docker/dockerfile:1
# openodeon website image. Build from the repository root:
#   docker build -f apps/site/Dockerfile .
#
# Node and pnpm build the image; Bun runs it.

FROM node:24-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app

# The Rust core as a native Node addon (@openodeon/core-node): the site merges feeds and resolves
# queries with it. Built for the image's platform as in the server image (same stage, so the
# build cache is shared).
FROM rust:1.99.1-bookworm AS napi
ARG TARGETARCH
ENV RUSTUP_TOOLCHAIN=1.99.1 CARGO_TARGET_DIR=/build/target \
    PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
COPY --from=base /usr/local /usr/local
WORKDIR /build
COPY --parents package.json pnpm-lock.yaml pnpm-workspace.yaml patches **/package.json ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --filter @openodeon/core-node
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
RUN --mount=type=cache,id=cargo-registry,sharing=locked,target=/usr/local/cargo/registry \
    set -eu; \
    case "$TARGETARCH" in \
      amd64) target=x86_64-unknown-linux-gnu ;; \
      arm64) target=aarch64-unknown-linux-gnu ;; \
      *) echo "unsupported TARGETARCH: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    pnpm --filter @openodeon/core-node run build --target "$target"

# The renderer's build compiles its TSX to dist/, which the site imports, and writes the
# browser assets (the client runtime, the stylesheet, hashed fonts) to dist/client/.
FROM base AS renderer
COPY --parents package.json pnpm-lock.yaml pnpm-workspace.yaml patches **/package.json ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --filter @openodeon/renderer-web...
COPY . .
RUN pnpm --filter @openodeon/renderer-web run build

# Production dependencies of the site. Everything else runs as TypeScript.
FROM base AS deps
COPY --parents package.json pnpm-lock.yaml pnpm-workspace.yaml patches **/package.json ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --ignore-scripts --filter @openodeon/site...
COPY . .

FROM oven/bun:1.4.5-slim AS runtime
ENV NODE_ENV=production \
    ODEON_SITE_PORT=3001
WORKDIR /app
COPY --from=deps --chown=root:root /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=deps --chown=root:root /app/node_modules ./node_modules
COPY --from=deps --chown=root:root /app/packages/schema ./packages/schema
COPY --from=deps --chown=root:root /app/packages/i18n ./packages/i18n
COPY --from=deps --chown=root:root /app/packages/map-style ./packages/map-style
COPY --from=deps --chown=root:root /app/packages/renderer-web/package.json ./packages/renderer-web/
COPY --from=deps --chown=root:root /app/packages/renderer-web/node_modules ./packages/renderer-web/node_modules
# dist/client/ holds the browser assets the site serves under /_/assets/, the fonts' licences
# included. The site does not start without it.
COPY --from=renderer --chown=root:root /app/packages/renderer-web/dist ./packages/renderer-web/dist
COPY --from=napi --chown=root:root /build/crates/bindings-node/package.json \
  /build/crates/bindings-node/index.js /build/crates/bindings-node/*.node ./crates/bindings-node/
COPY --from=deps --chown=root:root /app/apps/site ./apps/site
USER bun
EXPOSE 3001
# Probed every second while it starts, so a start or an upgrade waits for the process and not for
# the first ten-second probe (Docker Engine 25 and later; an older one probes at ten seconds).
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --start-interval=1s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:'+process.env.ODEON_SITE_PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["bun", "apps/site/src/main.ts"]
