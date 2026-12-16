# ---- Stage 1: install production dependencies ----
FROM node:20-alpine AS deps
WORKDIR /app
COPY src/package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev

# ---- Stage 2: lightweight runtime, non-root ----
FROM node:20-alpine AS runtime
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY src/package.json src/server.js src/app.js src/risk.js src/version.js ./
COPY src/public ./public
ARG BUILD_SHA=local
ENV BUILD_SHA=$BUILD_SHA
USER 1000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/health || exit 1
CMD ["node", "server.js"]
