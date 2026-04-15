# ─────────────────────────────────────────────────────────────
# Kuzu Service — multi-stage build for Railway
# Node 20 (LTS) + native bindings (kuzu requires libstdc++)
# ─────────────────────────────────────────────────────────────

# Stage 1: build TypeScript
FROM node:20-bookworm-slim AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Stage 2: production runtime
FROM node:20-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production

# Native deps for kuzu (libstdc++ already in bookworm-slim)
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist

# Healthcheck endpoint
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "require('http').get('http://localhost:'+(process.env.PORT||3002)+'/health', r => process.exit(r.statusCode===200?0:1)).on('error', () => process.exit(1))"

EXPOSE 3002
CMD ["node", "dist/server.js"]
