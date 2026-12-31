# Optional Go Core Microservice (Golang 1.23 + pgxpool JSONB + gorilla/websocket)
FROM golang:1.23-alpine AS builder

WORKDIR /src
COPY go-backend/go.mod ./
RUN go mod download
COPY go-backend/ ./
RUN go mod tidy && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/runguml-go .

FROM gcr.io/distroless/static-debian12:nonroot

LABEL org.opencontainers.image.title="rungUML Go Core Backend" \
      org.opencontainers.image.description="Self-hosted Golang + PostgreSQL JSONB/TimescaleDB/pgvector API & WebSocket service."

COPY --from=builder /out/runguml-go /runguml-go

EXPOSE 8080
USER nonroot:nonroot

ENTRYPOINT ["/runguml-go"]
