#!/bin/sh
# Backup restore drill. Pulls the newest backup into a scratch file and checks
# it opens and holds data — the live database is not touched.
# Run it inside the Railway service (`railway ssh` then `sh scripts/restore-test.sh`)
# or anywhere with the same LITESTREAM_* variables and litestream installed.
set -e
cd "$(dirname "$0")/.."            # backend/ (or /app in the container): better-sqlite3 lives here
: "${RAD_DB:=/data/rad.sqlite}"
export RAD_DB
export LITESTREAM_PATH="${LITESTREAM_PATH:-rad.sqlite}"
export LITESTREAM_REGION="${LITESTREAM_REGION:-auto}"
export LITESTREAM_ENDPOINT="${LITESTREAM_ENDPOINT:-}"
CONFIG="${LITESTREAM_CONFIG:-./litestream.yml}"
OUT="${1:-/tmp/rad-restore-test.sqlite}"
rm -f "$OUT" "$OUT-wal" "$OUT-shm"

litestream restore -config "$CONFIG" -o "$OUT" "$RAD_DB"
node -e "
const Database = require('better-sqlite3');
const db = new Database(process.argv[1], { readonly: true });
const ok = db.pragma('integrity_check', { simple: true });
const n = (t) => db.prepare('SELECT COUNT(*) c FROM ' + t).get().c;
console.log('integrity:', ok);
console.log('receipts:', n('receipts'), '· bookings:', n('bookings'), '· members:', n('members'), '· shifts:', n('shifts'));
if (ok !== 'ok') process.exit(1);
" "$OUT"
echo "Restore test passed: $OUT"
