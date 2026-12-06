# SerDunkin: one image that builds the React screen and runs the Python server.
#
#   docker build -t serdunkin .
#   docker run -p 3000:3000 -e PORT=3000 -e APP_PASSWORD=choose-one -v serdunkin-data:/app/data serdunkin
#
# On a host (Railway, Render, a VM) set the variables from .env.example in the host's settings
# and attach a persistent volume at /app/data. Never put keys in this file or in the image.

# ---- 1. Build the frontend ------------------------------------------------------------
FROM node:22-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---- 2. Run the backend ---------------------------------------------------------------
FROM python:3.14-slim
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    HOST=0.0.0.0 \
    NO_BROWSER=1
WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY *.py ./
COPY --from=web /web/dist ./frontend/dist

# Database, uploads and the push key live here. Mount the persistent volume at /app/data.
RUN mkdir -p /app/data

# The host provides PORT (Railway, Render). Without it the app uses 3000.
EXPOSE 3000
CMD ["python", "main.py"]
