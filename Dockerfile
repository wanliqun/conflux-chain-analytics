FROM node:24.23.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src src
COPY test test
RUN npm test
RUN npm prune --omit=dev --ignore-scripts

FROM node:24.23.0-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/node_modules node_modules
COPY --from=build --chown=node:node /app/dist/src dist/src
COPY --chown=node:node package.json ./
COPY --chown=node:node migrations migrations
USER node
CMD ["node", "dist/src/http.js"]
