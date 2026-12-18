# syntax=docker/dockerfile:1
# openodeon server image. Build from the repository root:
#   docker build -f apps/server/Dockerfile .
# The same image runs the one-shot migrate step: bun packages/db/scripts/migrate.ts
#
# Node and pnpm build the image (the admin's Vite build, the napi CLI, the install); Bun runs it.

FROM node:24-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app

# The Rust core as a native Node addon (@openodeon/core-node), built for the image's platform.
# rust:*-bookworm matches node:24-slim's glibc (2.36), so the addon loads in the runtime image.
# `napi build` also writes the package's JS loader (index.js), which is not committed. Node comes
# from the base stage for the napi CLI.
FROM rust:1.99.1-bookworm AS napi
ARG TARGETARCH
# Ignore rust-toolchain.toml, which lists the mobile and wasm targets: only the host is needed.
ENV RUSTUP_TOOLCHAIN=1.99.1 CARGO_TARGET_DIR=/build/target \
    PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
COPY --from=base /usr/local /usr/local
WORKDIR /build
COPY --parents package.json pnpm-lock.yaml pnpm-workspace.yaml patches **/package.json ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --filter @openodeon/core-node
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
# The registry cache is locked to one step at a time (sharing=locked), here and in every other step
# that mounts it, in this file and apps/site/Dockerfile: cargo's own lock file is outside the
# mount, so two steps that fill an empty cache at once (this stage and `wasm`, or two builds side
# by side) write over each other and fail.
RUN --mount=type=cache,id=cargo-registry,sharing=locked,target=/usr/local/cargo/registry \
    set -eu; \
    case "$TARGETARCH" in \
      amd64) target=x86_64-unknown-linux-gnu ;; \
      arm64) target=aarch64-unknown-linux-gnu ;; \
      *) echo "unsupported TARGETARCH: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    pnpm --filter @openodeon/core-node run build --target "$target"

# The Rust core as WebAssembly (@openodeon/core-wasm), which the admin's site editor runs in the
# browser. The module is the same for every platform, so a multi-arch build compiles it
# once, on the build machine's platform. wasm-pack, wasm-bindgen's CLI (the version Cargo.lock
# names) and binaryen are release archives checked against their sha256; wasm-pack finds the two
# tools on PATH, and the build runs without a network. The arguments mirror the package's `build`.
# To upgrade a tool: pick a release at least two weeks old and take the sums from its release page.
FROM --platform=$BUILDPLATFORM rust:1.99.1-bookworm AS wasm
ARG BUILDARCH
ARG WASM_PACK=0.15.0 WASM_BINDGEN=0.2.130 BINARYEN=130
ENV RUSTUP_TOOLCHAIN=1.99.1 CARGO_TARGET_DIR=/build/target \
    PATH=/opt/binaryen/bin:$PATH
RUN rustup target add wasm32-unknown-unknown
RUN set -eu; \
    case "$BUILDARCH" in \
      amd64) arch=x86_64; \
        wasm_pack_sum=c09f971ecaed9a2efc80fdcea7a00ef6b53c7fadc8c57d1f61b53a6aa66b668a; \
        bindgen_sum=9687f3bb551b9f66f37ed32a40d7913a00f7962db653054e56857bc306c3227f; \
        binaryen_sum=0a18362361ad05465118cd8eeb72edaeec89de6894bc283576ef4e07aa3babcc ;; \
      arm64) arch=aarch64; \
        wasm_pack_sum=e17ef0806381c3a0acb9c9ddad643a49facaa5a2ecf657a421d4d8f3357a24b7; \
        bindgen_sum=99ffc93ce80081b91632e2b539b782821a8f3439ab0fddc645287462b2f55d3d; \
        binaryen_sum=e6ae6e09ac40f4e14bc5be6f687c58e2995c84170013975fa641809dd3b480a0 ;; \
      *) echo "unsupported BUILDARCH: $BUILDARCH" >&2; exit 1 ;; \
    esac; \
    fetch() { curl -fsSL --retry 3 --max-time 300 -o "/tmp/$1" "$2"; echo "$3  /tmp/$1" | sha256sum -c -; }; \
    gh=https://github.com; \
    fetch wasm-pack.tar.gz "$gh/wasm-bindgen/wasm-pack/releases/download/v$WASM_PACK/wasm-pack-v$WASM_PACK-$arch-unknown-linux-musl.tar.gz" "$wasm_pack_sum"; \
    fetch wasm-bindgen.tar.gz "$gh/wasm-bindgen/wasm-bindgen/releases/download/$WASM_BINDGEN/wasm-bindgen-$WASM_BINDGEN-$arch-unknown-linux-musl.tar.gz" "$bindgen_sum"; \
    fetch binaryen.tar.gz "$gh/WebAssembly/binaryen/releases/download/version_$BINARYEN/binaryen-version_$BINARYEN-$arch-linux.tar.gz" "$binaryen_sum"; \
    tar -xzf /tmp/wasm-pack.tar.gz -C /tmp; \
    install /tmp/wasm-pack-v$WASM_PACK-$arch-unknown-linux-musl/wasm-pack /usr/local/bin/; \
    tar -xzf /tmp/wasm-bindgen.tar.gz -C /tmp; \
    install /tmp/wasm-bindgen-$WASM_BINDGEN-$arch-unknown-linux-musl/wasm-bindgen /usr/local/bin/; \
    mkdir -p /opt/binaryen; \
    tar -xzf /tmp/binaryen.tar.gz -C /opt/binaryen --strip-components=1; \
    rm -rf /tmp/*; \
    wasm-pack --version; wasm-bindgen --version; wasm-opt --version
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
RUN --mount=type=cache,id=cargo-registry,sharing=locked,target=/usr/local/cargo/registry \
    cargo fetch --locked
RUN --network=none --mount=type=cache,id=cargo-registry,sharing=locked,target=/usr/local/cargo/registry \
    cd crates/bindings-wasm && CARGO_NET_OFFLINE=true \
    wasm-pack build --target web --profile wasm-release --out-dir pkg --out-name core --no-pack

# The admin, a static single-page app the server serves at /admin (src/admin-static.ts). Built
# here, only its files reach the runtime image. The site editor's engine needs the wasm module
# and the renderer's client build.
FROM base AS admin
COPY --parents package.json pnpm-lock.yaml pnpm-workspace.yaml patches **/package.json ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --filter @openodeon/admin...
COPY . .
COPY --from=wasm /build/crates/bindings-wasm/pkg ./crates/bindings-wasm/pkg
RUN pnpm --filter @openodeon/sdk run build \
    && pnpm --filter @openodeon/renderer-web run build \
    && pnpm --filter @openodeon/admin run build

# Production dependencies of the server and the workspace packages it uses. Bun runs the
# TypeScript sources directly, so there is no build step.
FROM base AS deps
COPY --parents package.json pnpm-lock.yaml pnpm-workspace.yaml patches **/package.json ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --ignore-scripts --filter @openodeon/server...
COPY . .

# Debian 13, whose glibc (2.41) loads the addon built on Debian 12 and sharp's prebuilt libvips.
# The image's `node` is Bun too (/usr/local/bun-node-fallback-bin).
FROM oven/bun:1.4.5-slim AS runtime
# The commit the image is built from (`--build-arg ODEON_COMMIT=$(git rev-parse HEAD)`): a
# development image's builds link to it as their source (deploy/compose/README.md).
ARG ODEON_COMMIT=""
ENV NODE_ENV=production \
    ODEON_PORT=3000 \
    ODEON_FILES_DIR=/data/files \
    ODEON_COMMIT=$ODEON_COMMIT
WORKDIR /app
COPY --from=deps --chown=root:root /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=deps --chown=root:root /app/node_modules ./node_modules
COPY --from=deps --chown=root:root /app/packages/db ./packages/db
COPY --from=deps --chown=root:root /app/packages/schema ./packages/schema
COPY --from=deps --chown=root:root /app/packages/i18n ./packages/i18n
COPY --from=deps --chown=root:root /app/packages/document ./packages/document
COPY --from=deps --chown=root:root /app/packages/core ./packages/core
COPY --from=deps --chown=root:root /app/packages/map-style ./packages/map-style
# Only the addon for this platform and its loader.
COPY --from=napi --chown=root:root /build/crates/bindings-node/package.json \
  /build/crates/bindings-node/index.js /build/crates/bindings-node/*.node ./crates/bindings-node/
COPY --from=deps --chown=root:root /app/apps/server ./apps/server
COPY --from=admin --chown=root:root /app/apps/admin/dist ./apps/admin/dist
# User 1000, as `node` was in the images before: a files volume written then is still its own.
RUN mkdir -p /data/files && chown bun:bun /data/files
USER bun
EXPOSE 3000
# Probed every second while it starts, so a start or an upgrade waits for the process and not for
# the first ten-second probe (Docker Engine 25 and later; an older one probes at ten seconds).
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --start-interval=1s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:'+process.env.ODEON_PORT+'/readyz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["bun", "apps/server/src/main.ts"]
