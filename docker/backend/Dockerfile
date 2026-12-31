# rungUML Backend Container (Express REST API + WebSocket Collaboration Hub + TOTP 2FA + CrowdSec Bouncer)
FROM node:22-alpine

LABEL org.opencontainers.image.title="rungUML Backend" \
      org.opencontainers.image.description="Collaborative Express + WebSocket API server with RBAC, RFC 6238 TOTP 2FA, CrowdSec LAPI bouncer, and Agentic CLI."

WORKDIR /app

# Create non-root runtime user
RUN addgroup -S runguml && adduser -S -G runguml -u 1001 runguml

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi

COPY tsconfig.json server.ts ./
COPY src ./src
COPY go-backend ./go-backend

# Prepare persistent data and CrowdSec auth-log directories owned by non-root user
RUN mkdir -p /app/.data /var/log/runguml && chown -R runguml:runguml /app/.data /var/log/runguml

USER runguml

ENV NODE_ENV=production \
    PORT=3000 \
    SERVE_FRONTEND=false \
    AUTH_LOG_PATH=/var/log/runguml/auth.log

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1

CMD ["npx", "tsx", "server.ts"]
