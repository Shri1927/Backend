# ── Stage 1: Build ────────────────────────────────────────────────────────────
FROM node:24-alpine AS build

WORKDIR /app

# Install dependencies first (layer caching)
COPY package.json package-lock.json* pnpm-lock.yaml* ./
RUN if [ -f pnpm-lock.yaml ]; then \
      corepack enable && pnpm install --frozen-lockfile; \
    elif [ -f package-lock.json ]; then \
      npm ci; \
    else \
      npm install; \
    fi

# Copy source and build
COPY . .
RUN if [ -f pnpm-lock.yaml ]; then \
      pnpm run build; \
    else \
      npm run build; \
    fi

# ── Stage 2: Serve ───────────────────────────────────────────────────────────
FROM nginx:alpine AS production

# Copy built static files
COPY --from=build /app/dist /usr/share/nginx/html

# Note: nginx config is handled separately in infrastructure/nginx/
# A default SPA-compatible config should be mounted or copied at deploy time.

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
