#!/usr/bin/env bash
# Backs up the database (pg_dump, custom format) and the photos volume into ./backups,
# keeping the newest 14 of each. Run from anywhere; needs the stack running.
#   crontab:  15 3 * * *  /path/to/hydro-core/deploy/backup.sh >> /path/to/hydro-core/deploy/backups/backup.log 2>&1
set -euo pipefail

cd "$(dirname "$0")"
KEEP=14
STAMP=$(date +%Y%m%d-%H%M)
mkdir -p backups

# Write to a temp name and rename, so a failed run never leaves a truncated "latest" backup.
docker compose exec -T db pg_dump -U hydrocore -d hydrocore -Fc > "backups/.hydrocore-$STAMP.dump.tmp"
mv "backups/.hydrocore-$STAMP.dump.tmp" "backups/hydrocore-$STAMP.dump"

docker run --rm -v hydrocore_photos:/data/photos:ro busybox tar czf - -C /data/photos . > "backups/.photos-$STAMP.tar.gz.tmp"
mv "backups/.photos-$STAMP.tar.gz.tmp" "backups/photos-$STAMP.tar.gz"

(cd backups && ls -1t hydrocore-*.dump 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f --)
(cd backups && ls -1t photos-*.tar.gz 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -f --)

echo "$(date -Is) backup ok: hydrocore-$STAMP.dump, photos-$STAMP.tar.gz"
