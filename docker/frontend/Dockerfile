# Stage 1: Build React 19 + Vite + Tailwind CSS v4 frontend bundle
FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi

COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src

RUN npm run build

# Stage 2: Serve static bundle via unprivileged Nginx + reverse proxy /api & /ws to backend
FROM nginxinc/nginx-unprivileged:1.27-alpine

LABEL org.opencontainers.image.title="rungUML Frontend" \
      org.opencontainers.image.description="React 19 SPA with Nginx reverse proxy, ngrok real-IP handling, and CrowdSec bouncer enforcement."

USER root
RUN rm -f /var/log/nginx/access.log /var/log/nginx/error.log && \
    mkdir -p /var/log/nginx && \
    chown -R 101:101 /var/log/nginx
USER 101

COPY docker/frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
