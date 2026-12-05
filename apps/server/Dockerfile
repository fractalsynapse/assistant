# syntax=docker/dockerfile:1
FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
WORKDIR /opt/assistant
COPY package.json package-lock.json ./
COPY packages/agent/package.json packages/agent/tsconfig.json packages/agent/
COPY apps/desktop/package.json apps/desktop/
COPY apps/worker/package.json apps/worker/
COPY apps/server/package.json apps/server/tsconfig.json apps/server/
RUN npm ci --workspace @assistant/server --include-workspace-root --ignore-scripts --no-audit --no-fund
COPY apps/server/src apps/server/src
COPY packages/agent/src packages/agent/src
COPY plugins plugins
RUN npm run build --workspace @assistant/server && npm prune --workspace @assistant/server --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
WORKDIR /opt/assistant
COPY --from=build /opt/assistant/package.json ./
COPY --chown=node:node assets assets
COPY --from=build /opt/assistant/node_modules node_modules
COPY --from=build /opt/assistant/apps/server/dist apps/server/dist
RUN install -d -m 0700 -o node -g node /data
USER node
ENTRYPOINT ["node", "/opt/assistant/apps/server/dist/apps/server/src/main.js"]
