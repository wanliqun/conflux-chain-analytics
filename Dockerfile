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
