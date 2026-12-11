# .dockerignore should contain:
# node_modules
# .env
# .env.*
# tests
# *.test.js
# .git
# coverage
# dist

# ---- Stage 1: Install dependencies ----
FROM node:24-alpine AS deps

WORKDIR /app

COPY package.json package-lock.json ./

RUN npm ci --omit=dev

# ---- Stage 2: Build (generate Prisma client) ----
FROM node:24-alpine AS build

RUN apk add --no-cache openssl libc6-compat

WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./

# Install all dependencies (including devDependencies for prisma generate)
RUN npm ci

COPY prisma ./prisma

RUN npx prisma generate

COPY src ./src

# ---- Stage 3: Production ----
FROM node:24-alpine AS production

RUN apk add --no-cache openssl libc6-compat python3 py3-pip

WORKDIR /app

ENV NODE_ENV=production

COPY --from=build /app/src/python/requirements.txt /tmp/ingest-requirements.txt
RUN python3 -m venv /opt/ingest-venv && \
    /opt/ingest-venv/bin/pip install --no-cache-dir -r /tmp/ingest-requirements.txt && \
    rm -f /tmp/ingest-requirements.txt

ENV INGESTION_PYTHON_EXECUTABLE=/opt/ingest-venv/bin/python

# Copy production node_modules from deps stage
COPY --from=deps /app/node_modules ./node_modules

# Copy generated Prisma client from build stage
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/node_modules/@prisma ./node_modules/@prisma

# Copy prisma schema (needed at runtime for some Prisma operations)
COPY --from=build /app/prisma ./prisma

# Copy application source
COPY --from=build /app/src ./src
COPY --from=build /app/package.json ./

# Create non-root user and writable report storage
RUN addgroup -g 1001 -S sifguru && \
    adduser -S sifguru -u 1001 -G sifguru && \
    mkdir -p /app/storage/reports && \
    chown -R 1001:1001 /app/storage

USER sifguru

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/api/v1/health/live').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "src/server.js"]

