# ── build ───────────────────────────────────────────────────────────────────
FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY scripts ./scripts
RUN npm run build && npm prune --omit=dev

# ── runtime ─────────────────────────────────────────────────────────────────
FROM node:26-bookworm-slim
ENV NODE_ENV=production \
    NODE_OPTIONS=--disable-warning=ExperimentalWarning \
    DATABASE_PATH=/data/epoch.db \
    BACKUP_DIR=/data/backups
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json config.example.yaml ./
COPY migrations ./migrations
COPY presets ./presets
COPY assets/emojis ./assets/emojis
COPY assets/explore ./assets/explore
COPY assets/mascot/reference/kairo-hero.png ./assets/mascot/reference/kairo-hero.png
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
# Exit code 78 = invalid configuration (do not restart-loop).
CMD ["node", "dist/src/index.js"]
