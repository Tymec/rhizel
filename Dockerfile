# syntax=docker/dockerfile:1
# Rhizel app: Fastify server + built web app in one image (amd64 and arm64).

# Base images are written out in FROM (not passed through ARG) so Dependabot can update them.

# ---------------------------------------------------------------------------------- build
# Pinned by digest so builds are repeatable; Dependabot bumps the digest.
FROM node:22-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS build
WORKDIR /app
# pnpm's version has one source: packageManager in package.json (without its optional +hash).
COPY package.json ./
RUN npm install -g "$(node -p "require('./package.json').packageManager.split('+')[0]")"

# Install with only the manifests first so the dependency layer caches across code changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/protocol/package.json packages/protocol/
COPY server/package.json server/
COPY web/package.json web/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm -r build
# Server + its production dependencies (shared included) in a self-contained folder.
RUN pnpm --filter @rhizel/server deploy --legacy --prod /out/server
# Drop what never runs: type definitions, source maps, readmes, and native builds for other platforms
# (sodium-native ships 15 of them). The image is glibc only, built natively per platform.
RUN arch="$(node -p process.arch)" \
 && cd /out/server/node_modules/.pnpm \
 && find . \( -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' -o -name '*.map' -o -name '*.md' \) -type f -delete \
 && find . -path '*/prebuilds/*' -mindepth 1 -maxdepth 5 -type d -name '*-*' ! -name "linux-$arch" -prune -exec rm -rf {} + \
 && rm -rf @types+node@*
# The runtime image has no shell to make this; the photos volume inherits its ownership on first use.
RUN mkdir -p /out/photos /out/backups

# ---------------------------------------------------------------------------------- runtime
# Node and the libraries it needs, without npm, yarn or a shell (~120 MB less than node:22-slim).
# Pinned by digest so builds are repeatable; Dependabot bumps the digest.
FROM gcr.io/distroless/nodejs22-debian12:latest@sha256:8a3e96fe3345b5d83ecec2066e7c498139a02a6d1214e4f6c39f9ce359f3f5bc
ENV NODE_ENV=production \
    PORT=8080 \
    WEB_DIST=/app/web/dist \
    SPECIES_DIR=/app/data/species \
    PHOTO_DIR=/data/photos \
    BACKUP_DIR=/data/backups \
    DOCS_DIR=/app/docs
WORKDIR /app

COPY --from=build /out/server /app/server
COPY --from=build /app/web/dist /app/web/dist
COPY --from=build /app/data /app/data
# The grow guides and safety docs the MCP endpoint serves (server/src/mcp/resources.ts; a test checks this list).
COPY --from=build /app/docs/grow /app/docs/grow
COPY --from=build /app/docs/build-template.md /app/docs/build-template.md
COPY --from=build /app/docs/spec/06-water-safety.md /app/docs/spec/06-water-safety.md
COPY --from=build /app/docs/spec/07-system-model.md /app/docs/spec/07-system-model.md
# uid 1000 like the `node` user of the earlier node:22-slim image, so existing photo volumes keep working.
COPY --from=build --chown=1000:1000 /out/photos /data/photos
# The app's own daily backups (Settings › Data); a volume (or bind mount) goes here.
COPY --from=build --chown=1000:1000 /out/backups /data/backups

# The version this image reports (/api/version): `git describe --tags --long --always` and the short commit.
# Last, so a new version doesn't bust the layers above. Without them the app says "dev".
ARG RHIZEL_DESCRIBE=""
ARG RHIZEL_COMMIT=""
ENV RHIZEL_DESCRIBE=${RHIZEL_DESCRIBE} \
    RHIZEL_COMMIT=${RHIZEL_COMMIT}

USER 1000:1000
EXPOSE 8080
# The image's entrypoint is node itself.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["/nodejs/bin/node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["server/dist/main.js"]
