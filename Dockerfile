FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
COPY client/package.json client/package.json
COPY server/package.json server/package.json

RUN npm ci

COPY eslint.config.mjs .prettierrc .prettierignore ./
COPY client/ client/
COPY server/ server/

RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS runner

WORKDIR /app

RUN apt-get update && \
    apt-get install -y --no-install-recommends chromium fonts-liberation ca-certificates && \
    rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    TZ=Asia/Kolkata \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/client/package.json ./client/package.json
COPY --from=builder /app/client/dist ./client/dist
COPY --from=builder /app/server/package.json ./server/package.json
COPY --from=builder /app/server/run-seed.mjs ./server/run-seed.mjs
COPY --from=builder /app/server/dist ./server/dist

RUN mkdir -p /app/uploads && chown -R node:node /app/uploads

USER node

EXPOSE 4000

CMD ["node", "server/dist/index.js"]
