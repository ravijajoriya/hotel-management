#!/usr/bin/env bash
# Back up the database to backups/<db>-<UTC timestamp>.dump (pg_dump custom format,
# compressed, restorable with scripts/db-restore.sh or pg_restore).
#
#   npm run db:backup                      # uses DATABASE_URL from the environment or .env
#   BACKUP_DIR=/mnt/backups KEEP=30 npm run db:backup
#
# KEEP (default 14) is how many dumps to keep in BACKUP_DIR; older ones are deleted.
# For production, schedule this (cron / CI) AND copy the file off the machine
# (e.g. object storage). Managed Postgres point-in-time recovery is still recommended.
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ -z "${DATABASE_URL:-}" && -f .env ]]; then
  DATABASE_URL="$(grep -E '^DATABASE_URL=' .env | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//')"
fi
: "${DATABASE_URL:?DATABASE_URL is not set}"

# pg_dump does not understand Prisma's ?schema= parameter.
URL="${DATABASE_URL%%\?*}"
BACKUP_DIR="${BACKUP_DIR:-backups}"
KEEP="${KEEP:-14}"
DB_NAME="$(basename "$URL")"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$BACKUP_DIR/$DB_NAME-$STAMP.dump"

mkdir -p "$BACKUP_DIR"
umask 077 # dumps contain staff password hashes and order history
pg_dump --format=custom --no-owner --no-privileges --file="$FILE.partial" "$URL"
mv "$FILE.partial" "$FILE"

# Sanity check: the archive must list its tables.
TABLES="$(pg_restore --list "$FILE" | grep -c ' TABLE DATA ' || true)"
if [[ "$TABLES" -lt 1 ]]; then
  echo "Backup $FILE looks empty (no tables)." >&2
  exit 1
fi
echo "Backup written: $FILE ($(du -h "$FILE" | cut -f1), $TABLES tables)"

# Retention: keep the newest $KEEP dumps for this database.
ls -1t "$BACKUP_DIR/$DB_NAME"-*.dump 2>/dev/null | tail -n +"$((KEEP + 1))" | while read -r old; do
  rm -f -- "$old"
  echo "Removed old backup: $old"
done
