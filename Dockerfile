# syntax=docker/dockerfile:1.7
# Builds one workspace app. Usage: docker build --build-arg APP=gateway|app .
ARG NODE_IMAGE=node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e

FROM ${NODE_IMAGE} AS build
ARG APP
# Toolchain for native modules (better-sqlite3) if no prebuilt binary matches.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# Node 25+ no longer ships corepack, so pnpm is installed explicitly (pinned).
RUN npm install -g pnpm@12.30.0
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
# Optional dependencies are kept: the Agent SDK ships its claude CLI binary as one.
RUN pnpm install --frozen-lockfile
RUN pnpm --filter "@steward/${APP}..." build
RUN pnpm --filter "@steward/${APP}" deploy --prod /out

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    HOME=/tmp
WORKDIR /app
COPY --from=build --chown=1000:1000 /out ./
USER 1000:1000
# Works with readOnlyRootFilesystem: writable paths are /tmp (emptyDir) and /data (PVC).
# Each package.json "main" names its entry point (gateway: dist/index.js, app: dist/server/index.js).
CMD ["node", "."]
