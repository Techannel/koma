FROM node:22-alpine AS frontend-build
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci || npm install
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt ./backend/
RUN pip install --no-cache-dir -r backend/requirements.txt

COPY backend/ ./backend/
COPY --from=frontend-build /app/frontend/dist ./frontend/dist

ENV PYTHONPATH=/app/backend \
    KOMA_HOST=0.0.0.0 \
    KOMA_PORT=5050 \
    KOMA_DATA_DIR=/data \
    KOMA_FRONTEND_DIST=/app/frontend/dist

VOLUME ["/data", "/manga"]
EXPOSE 5050

CMD ["python", "-m", "koma.main"]
