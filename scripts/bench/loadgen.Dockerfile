FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends wrk curl ca-certificates procps && rm -rf /var/lib/apt/lists/*
