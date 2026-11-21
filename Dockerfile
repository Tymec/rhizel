# syntax=docker/dockerfile:1
# hydro-core app: Fastify server + built web app in one image (amd64).

ARG NODE_IMAGE=node:22-slim
ARG PNPM_VERSION=10.34.9

# ---------------------------------------------------------------------------------- build
FROM ${NODE_IMAGE} AS build
ARG PNPM_VERSION
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /app

# Install with only the manifests first so the dependency layer caches across code changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY server/package.json server/
COPY web/package.json web/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm -r build
# Server + its production dependencies (shared included) in a self-contained folder.
RUN pnpm --filter @hydrocore/server deploy --legacy --prod /out/server

# ---------------------------------------------------------------------------------- runtime
FROM ${NODE_IMAGE}
ENV NODE_ENV=production \
    PORT=8080 \
    WEB_DIST=/app/web/dist \
    SPECIES_DIR=/app/data/species \
    PHOTO_DIR=/data/photos
WORKDIR /app

COPY --from=build /out/server /app/server
COPY --from=build /app/web/dist /app/web/dist
COPY --from=build /app/data /app/data
# The photos volume inherits this ownership on first use.
RUN mkdir -p /data/photos && chown node:node /data/photos

USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server/dist/main.js"]
