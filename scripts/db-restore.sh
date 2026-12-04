#!/usr/bin/env bash
# Restore a dump made by scripts/db-backup.sh.
#
#   npm run db:restore -- backups/hotel_qr-20261204T101500Z.dump
#   TARGET_DATABASE_URL=postgresql://.../hotel_qr_restore npm run db:restore -- <file>
#
# The target (TARGET_DATABASE_URL, else DATABASE_URL) is WIPED and replaced with the dump's
# contents. Restoring into a fresh, empty database first and checking it is the safest drill.
# Set CONFIRM=yes to skip the prompt (for scripted drills).
set -euo pipefail

cd "$(dirname "$0")/.."

FILE="${1:-}"
if [[ -z "$FILE" || ! -f "$FILE" ]]; then
  echo "Usage: npm run db:restore -- <backup-file.dump>" >&2
  echo "Available backups:" >&2
  ls -1t backups/*.dump 2>/dev/null >&2 || echo "  (none in backups/)" >&2
  exit 1
fi

if [[ -z "${DATABASE_URL:-}" && -f .env ]]; then
  DATABASE_URL="$(grep -E '^DATABASE_URL=' .env | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//')"
fi
TARGET="${TARGET_DATABASE_URL:-${DATABASE_URL:-}}"
: "${TARGET:?Set TARGET_DATABASE_URL or DATABASE_URL}"
TARGET="${TARGET%%\?*}"

pg_restore --list "$FILE" >/dev/null # fails fast on a corrupt or non-dump file

# Show the target without its password.
SHOWN="$(echo "$TARGET" | sed -E 's#://([^:/@]+):[^@]*@#://\1:***@#')"
echo "This will REPLACE all data in: $SHOWN"
echo "with the contents of:          $FILE"
if [[ "${CONFIRM:-}" != "yes" ]]; then
  read -r -p "Type the database name ($(basename "$TARGET")) to continue: " answer
  if [[ "$answer" != "$(basename "$TARGET")" ]]; then
    echo "Aborted." >&2
    exit 1
  fi
fi

pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction --exit-on-error --dbname="$TARGET" "$FILE"
echo "Restore complete. Run 'npx prisma migrate status' against the target to confirm the schema is current."
