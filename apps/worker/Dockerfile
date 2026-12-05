# syntax=docker/dockerfile:1
FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
WORKDIR /opt/assistant
COPY package.json package-lock.json ./
COPY packages/agent/package.json packages/agent/tsconfig.json packages/agent/
COPY apps/worker/package.json apps/worker/tsconfig.json apps/worker/
COPY apps/desktop/package.json apps/desktop/
COPY apps/server/package.json apps/server/
RUN npm ci --workspace @fractalsynapse/agent --workspace @assistant/worker --include-workspace-root --ignore-scripts --no-audit --no-fund
COPY packages/agent/src packages/agent/src
COPY apps/worker/src apps/worker/src
COPY plugins plugins
RUN npm run build --workspace @fractalsynapse/agent --workspace @assistant/worker && npm prune --workspace @fractalsynapse/agent --workspace @assistant/worker --omit=dev --ignore-scripts --no-audit --no-fund
RUN apt-get update && apt-get install --yes --no-install-recommends ca-certificates

FROM build AS upstream
COPY scripts/codex-task-catalog.mjs scripts/
RUN node scripts/codex-task-catalog.mjs /opt/assistant/task-models.json
ADD --checksum=sha256:628681dd3826a32705e4ccbc79523a2f356e598f88b3080e1144fcb779c2db9f https://github.com/openai/codex/releases/download/rust-v0.171.0-alpha.13/codex-app-server-x86_64-unknown-linux-musl.tar.gz /tmp/codex.tar.gz
RUN tar xzf /tmp/codex.tar.gz -C /tmp && install -m 0755 /tmp/codex-app-server-x86_64-unknown-linux-musl /opt/assistant/codex-app-server
ADD --checksum=sha256:d17f227e4df5da1600391338865ce0f3055211760a36688f816941d58232d8dc https://raw.githubusercontent.com/openai/codex/rust-v0.171.0-alpha.13/LICENSE /opt/assistant/notices/codex-LICENSE
ADD --checksum=sha256:9d71575ecfd9a843fc1677b0efb08053c6ba9fd686a0de1a6f5382fd3c220915 https://raw.githubusercontent.com/openai/codex/rust-v0.171.0-alpha.13/NOTICE /opt/assistant/notices/codex-NOTICE

FROM node:24.23.0-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
WORKDIR /opt/assistant
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build /opt/assistant/node_modules node_modules
COPY --from=build /opt/assistant/packages/agent/package.json packages/agent/package.json
COPY --from=build /opt/assistant/packages/agent/dist packages/agent/dist
COPY --from=build /opt/assistant/apps/worker/package.json apps/worker/package.json
COPY --from=build /opt/assistant/apps/worker/dist apps/worker/dist
COPY --from=upstream /opt/assistant/codex-app-server /opt/assistant/task-models.json ./
COPY --from=upstream --chmod=0644 /opt/assistant/notices notices
RUN mkdir /data && chown node:node /data
USER node
ENTRYPOINT ["node", "/opt/assistant/apps/worker/dist/main.js"]
CMD ["/etc/assistant/profile.json", "serve"]
