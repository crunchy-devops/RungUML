# PostgreSQL 16 with native JSON/JSONB, TimescaleDB, and pgvector pre-installed
FROM timescale/timescaledb-ha:pg16

LABEL org.opencontainers.image.title="rungUML PostgreSQL (JSONB + TimescaleDB + pgvector)" \
      org.opencontainers.image.description="PostgreSQL 16 configured with JSONB GIN indexes, TimescaleDB hypertables, and pgvector HNSW embeddings for rungUML."

# Copy custom PostgreSQL tuning and initialization SQL scripts
COPY postgresql.conf /etc/postgresql/runguml.conf
COPY init/ /docker-entrypoint-initdb.d/

EXPOSE 5432

CMD ["postgres", "-c", "config_file=/etc/postgresql/runguml.conf"]
