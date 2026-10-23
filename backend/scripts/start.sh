#!/bin/sh
# Container entrypoint (backend/Dockerfile). Runs the API, wrapped in
# Litestream when backups are configured:
#   1. a fresh/empty volume restores the newest backup first
#   2. Litestream starts the server and streams every change to the bucket
#   3. on SIGTERM (redeploy) the server stops, then Litestream does a final sync
set -e

: "${RAD_DB:=/data/rad.sqlite}"
export RAD_DB
mkdir -p "$(dirname "$RAD_DB")"

if [ -n "$LITESTREAM_BUCKET" ]; then
  export LITESTREAM_PATH="${LITESTREAM_PATH:-rad.sqlite}"
  export LITESTREAM_REGION="${LITESTREAM_REGION:-auto}"
  export LITESTREAM_ENDPOINT="${LITESTREAM_ENDPOINT:-}"
  echo "Backups: Litestream -> s3://$LITESTREAM_BUCKET/$LITESTREAM_PATH"
  litestream restore -config /app/litestream.yml -if-db-not-exists -if-replica-exists "$RAD_DB"
  exec litestream replicate -config /app/litestream.yml -exec "node src/server.js"
else
  echo "[warn] LITESTREAM_BUCKET is not set — running WITHOUT off-site backups."
  exec node src/server.js
fi
