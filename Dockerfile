FROM node:24.23.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src src
COPY test test
COPY docs/research/crossspace-cfx/i01-t02-mainnet-rpc.jsonl.gz docs/research/crossspace-cfx/i01-t03-evidence.json.gz docs/research/crossspace-cfx/i01-t04-expected.json docs/research/crossspace-cfx/
COPY docs/research/legacy/testdata/crossspace/cfx_core_to_espace.json docs/research/legacy/testdata/crossspace/
COPY docs/research/legacy/testdata/crossspace/token*.json docs/research/legacy/testdata/crossspace/
COPY docs/research/legacy/testdata/meson/*_001.json docs/research/legacy/testdata/meson/
COPY docs/research/legacy/testdata/meson/compact/events.jsonl docs/research/legacy/testdata/meson/compact/
COPY docs/phases/02-core-analytics-mvp/iterations/07-meson-single-asset/*-rpc.jsonl.gz docs/phases/02-core-analytics-mvp/iterations/07-meson-single-asset/regression-groups.json docs/phases/02-core-analytics-mvp/iterations/07-meson-single-asset/
COPY docs/phases/03-delivery/oft-window.jsonl.gz docs/phases/03-delivery/
RUN npm test

FROM build AS production-dependencies
RUN npm prune --omit=dev --ignore-scripts

FROM node:24.23.0-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=production-dependencies --chown=node:node /app/node_modules node_modules
COPY --from=build --chown=node:node /app/dist/src dist/src
COPY --chown=node:node package.json ./
COPY --chown=node:node migrations migrations
USER node
CMD ["node", "dist/src/http.js"]
