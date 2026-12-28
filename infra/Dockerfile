FROM node:22-alpine AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml pnpmfile.cjs ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/document/package.json packages/document/package.json
COPY packages/engine/editor/package.json packages/engine/editor/package.json
COPY packages/engine/effects/package.json packages/engine/effects/package.json
COPY packages/engine/geometry/package.json packages/engine/geometry/package.json
COPY packages/engine/io/package.json packages/engine/io/package.json
COPY packages/engine/psd-design/package.json packages/engine/psd-design/package.json
COPY packages/engine/scene/package.json packages/engine/scene/package.json
COPY packages/renderer/api/package.json packages/renderer/api/package.json
COPY packages/renderer/canvaskit/package.json packages/renderer/canvaskit/package.json
COPY packages/engine/io/psd/package.json packages/engine/io/psd/package.json
COPY packages/renderer/canvaskit/psd/package.json packages/renderer/canvaskit/psd/package.json
RUN pnpm install --frozen-lockfile
FROM deps AS build
COPY . .
RUN pnpm build
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -S designstudio && adduser -S designstudio -G designstudio
COPY --from=build --chown=designstudio:designstudio /app/node_modules ./node_modules
# pnpm links the dependencies of a package inside the folder of that package.
COPY --from=build --chown=designstudio:designstudio /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=build --chown=designstudio:designstudio /app/packages/document/node_modules ./packages/document/node_modules
COPY --from=build --chown=designstudio:designstudio /app/packages/document/package.json ./packages/document/package.json
COPY --from=build --chown=designstudio:designstudio /app/apps/server/dist ./apps/server/dist
COPY --from=build --chown=designstudio:designstudio /app/apps/server/package.json ./apps/server/package.json
COPY --from=build --chown=designstudio:designstudio /app/apps/server/env.mjs ./apps/server/env.mjs
COPY --from=build --chown=designstudio:designstudio /app/apps/server/src/db/migrations ./apps/server/src/db/migrations
COPY --from=build --chown=designstudio:designstudio /app/apps/web/dist ./apps/web/dist
COPY --from=build --chown=designstudio:designstudio /app/packages/document/dist ./packages/document/dist
COPY --from=build --chown=designstudio:designstudio /app/packages/engine/io/psd ./packages/engine/io/psd
COPY --from=build --chown=designstudio:designstudio /app/packages/engine/effects ./packages/engine/effects
COPY --from=build --chown=designstudio:designstudio /app/packages/engine/geometry ./packages/engine/geometry
COPY --from=build --chown=designstudio:designstudio /app/packages/engine/scene ./packages/engine/scene
COPY --from=build --chown=designstudio:designstudio /app/packages/engine/psd-design ./packages/engine/psd-design
COPY --from=build --chown=designstudio:designstudio /app/packages/renderer ./packages/renderer
RUN mkdir -p /data && chown designstudio:designstudio /data
USER designstudio
EXPOSE 4322
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD wget --no-verbose --tries=1 --spider https://127.0.0.1:4322/healthz --no-check-certificate || exit 1
CMD ["node", "apps/server/dist/main.js"]
