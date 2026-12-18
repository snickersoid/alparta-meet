#!/bin/bash
# Daily backup of data/meet.db (sqlite .backup) -> $BACKUP_DEST (rclone remote), keep 30 days
set -e
APP_DIR=${APP_DIR:-/opt/alparta-meet}
DB=${DB_PATH:-$APP_DIR/data/meet.db}
DEST=${BACKUP_DEST:?set BACKUP_DEST to an rclone destination, e.g. remote:bucket/alparta-meet/db}
[ -f "$DB" ] || { echo "$(date -Is) $DB not found, skipping"; exit 0; }
T=$(mktemp -d); trap "rm -rf $T" EXIT
F=$T/meet-$(date +%F-%H%M).db
sqlite3 "$DB" ".backup $F"
[ "$(sqlite3 $F "PRAGMA integrity_check")" = ok ] || { echo "integrity FAIL"; exit 1; }
zstd -q -19 "$F" -o "$F.zst" 2>/dev/null || gzip -9 "$F"
rclone copy $T $DEST --include "*.zst" --include "*.gz"
rclone delete $DEST --min-age 30d
echo "$(date -Is) ok $(rclone lsf $DEST | tail -1)"
