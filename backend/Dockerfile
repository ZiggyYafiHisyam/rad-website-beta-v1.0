# RAD PlayStation API — the image Railway builds (see /railway.json).
# Build context is the REPO ROOT, so leave the Railway service's
# "Root Directory" empty.

# ---- dependencies (compilers only here, in case better-sqlite3 has no prebuilt binary) ----
FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev

# ---- runtime ----
FROM node:22-bookworm-slim
ARG LITESTREAM_VERSION=0.3.13
ARG TARGETARCH
# Litestream streams every SQLite change to Cloudflare R2 / S3 (continuous backup)
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && curl -fsSL -o /tmp/litestream.deb \
      "https://github.com/benbjohnson/litestream/releases/download/v${LITESTREAM_VERSION}/litestream-v${LITESTREAM_VERSION}-linux-${TARGETARCH:-amd64}.deb" \
 && dpkg -i /tmp/litestream.deb && rm /tmp/litestream.deb \
 && apt-get purge -y curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production \
    RAD_DB=/data/rad.sqlite \
    PORT=3001
COPY --from=deps /app/node_modules ./node_modules
COPY backend/package.json ./
COPY backend/src ./src
COPY backend/scripts ./scripts
COPY backend/litestream.yml ./litestream.yml

EXPOSE 3001
CMD ["sh", "scripts/start.sh"]
