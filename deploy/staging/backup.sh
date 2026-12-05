#!/usr/bin/env bash
# D139: nightly database backup to S3 (kept 14 days by the bucket's lifecycle rule).
# Run by cron (deploy/staging/cron). Restore: docs/OPERATIONS.md §3.
set -euo pipefail
cd /opt/jaxside
set -a; . ./.env; set +a
STAMP=$(date -u +%Y-%m-%dT%H%MZ)

# Security review 2026-12-05: backups are written with their own key, which can only add files
# to the backups bucket (iam-backup-policy.json). It lives in backup.env, which the containers
# never load, and the app's key loses access to backups. Until backup.env exists, the app's
# key is used as before.
BK_ID="$S3_ACCESS_KEY"
BK_SECRET="$S3_SECRET_KEY"
if [ -f ./backup.env ]; then
  # shellcheck disable=SC1091
  set -a; . ./backup.env; set +a
  BK_ID="$BACKUP_S3_ACCESS_KEY"
  BK_SECRET="$BACKUP_S3_SECRET_KEY"
else
  echo "note: no backup.env yet, so this backup used the app's storage key" >&2
fi

# D275: each run is recorded for the dashboard and its alerts ("JobRun"). Recording never
# changes the backup's own result.
record() {
  local ok="$1" note
  note=$(printf '%s' "$2" | tr -cd 'A-Za-z0-9 ._:()-' | cut -c1-200)
  printf 'INSERT INTO "JobRun" (job, ok, note) VALUES (%s, %s, %s);\n' \
    "'backup'" "$ok" "'$note'" |
    docker compose exec -T postgres sh -c 'psql -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
      >/dev/null 2>&1 || true
}
trap 'record false "backup $STAMP failed (exit $?, line $LINENO)"' ERR

docker compose exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc \
  | docker run --rm -i -e AWS_ACCESS_KEY_ID="$BK_ID" -e AWS_SECRET_ACCESS_KEY="$BK_SECRET" \
      -e AWS_DEFAULT_REGION="$S3_REGION" amazon/aws-cli:2.31.6 \
      s3 cp - "s3://$S3_BUCKET_BACKUPS/db/jax_staging-$STAMP.dump" --only-show-errors
record true "jax_staging-$STAMP.dump"
echo "backup ok $STAMP"
