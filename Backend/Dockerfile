FROM node:24-bookworm-slim AS node-build
WORKDIR /app/Backend
COPY Backend/package*.json ./
RUN npm ci --include=dev
COPY Backend/tsconfig.json ./
COPY Backend/src ./src
COPY Backend/scripts ./scripts
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=10000 \
    TZ=Asia/Kolkata APP_TIMEZONE=Asia/Kolkata \
    VIRTUAL_ENV=/opt/venv PLAYWRIGHT_BROWSERS_PATH=/opt/playwright \
    SCHEDULER_PYTHON=/opt/venv/bin/python \
    FACTSHEET_DATA_DIR=/app/Schedular/data/factsheets FACTSHEET_MAX_WORKERS=1
ENV PATH="/opt/venv/bin:${PATH}"
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-venv ca-certificates tini \
    && python3 -m venv /opt/venv \
    && rm -rf /var/lib/apt/lists/*
COPY Schedular/ingestion/requirements.lock.txt /tmp/nav-requirements.txt
COPY Schedular/requirements-scheduler.lock.txt /tmp/factsheet-requirements.txt
RUN pip install --no-cache-dir --retries 5 --timeout 120 -r /tmp/nav-requirements.txt -r /tmp/factsheet-requirements.txt
RUN PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT=120000 python -m playwright install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/* /tmp/*
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app/Schedular
COPY Schedular/ingestion ./ingestion
COPY Schedular/database ./database
COPY Schedular/factsheetDataIngestion ./factsheetDataIngestion
COPY Schedular/SIF ./SIF
COPY Schedular/scripts ./scripts
COPY Backend/certs /app/Backend/certs
COPY --from=node-build /app/Backend/node_modules /app/Backend/node_modules
COPY --from=node-build /app/Backend/dist /app/Backend/dist
COPY --from=node-build /app/Backend/package.json /app/Backend/package.json
RUN mkdir -p /app/Schedular/data/factsheets /app/Schedular/logs \
    && chown -R node:node /app/Schedular/data /app/Schedular/logs
USER node
ENV PYTHONDONTWRITEBYTECODE=1
WORKDIR /app/Backend
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 10000) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/server.js"]
