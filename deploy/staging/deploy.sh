#!/usr/bin/env bash
# D139 / D293: deploy the committed code to the server. The target is required:
#
#   bash deploy/staging/deploy.sh staging                 # staging-api.jaxside.com (test data)
#   bash deploy/staging/deploy.sh production              # api.jaxside.com (real users)
#   bash deploy/staging/deploy.sh production --rollback   # previous production image, no build
#
# Flags: --env                upload the target's settings file first
#        --yes                skip the typed confirmation (only when Kenny has approved)
#        --allow-destructive  let a migration DROP / TRUNCATE / DELETE / change a column's type
#        --skip-ci            deploy without a green GitHub check (emergency only)
#        --skip-staging       production without the same commit on staging first (emergency only)
#
# (deploy/staging/ is named for history: these files run PRODUCTION since D245. The staging
# stack's own files are in deploy/staging-env/.)
#
# Production gates (D293), in order: clean tree → on main and pushed → CI green for this commit →
# the same commit already on staging → new migrations listed, destructive SQL refused →
# typed confirmation → database backup → build, migrate, restart → health check.
# The old image is kept as jaxside-server:previous, so --rollback is a restart, not a build.
# A rollback never undoes migrations: write migrations that the previous code still works with
# (add first, remove in a later release). See docs/RELEASE.md.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

TARGET="${1:-}"
shift || true
ENV_UPLOAD=0 YES=0 DESTRUCTIVE=0 SKIP_CI=0 SKIP_STAGING=0 ROLLBACK=0
for a in "$@"; do
  case "$a" in
    --env) ENV_UPLOAD=1 ;;
    --yes) YES=1 ;;
    --allow-destructive) DESTRUCTIVE=1 ;;
    --skip-ci) SKIP_CI=1 ;;
    --skip-staging) SKIP_STAGING=1 ;;
    --rollback) ROLLBACK=1 ;;
    *) echo "Unknown flag: $a" >&2; exit 2 ;;
  esac
done

HOST=ubuntu@34.197.165.101
KEY=~/.ssh/jaxside-staging.pem
SSH="ssh -i $KEY -o ConnectTimeout=20 $HOST"
REV=$(git rev-parse --short HEAD)
SHA=$(git rev-parse HEAD)

case "$TARGET" in
  production)
    DIR=/opt/jaxside
    DB_SVC=postgres
    LOCAL_ENV=deploy/staging/secrets/staging.env
    FILES="deploy/staging/docker-compose.yml deploy/staging/Caddyfile deploy/staging/backup.sh deploy/staging/health.sh deploy/staging/cron deploy/staging/website-role.sql"
    ;;
  staging)
    DIR=/opt/jaxside-staging
    DB_SVC=db-staging
    LOCAL_ENV=deploy/staging-env/secrets/staging.env
    FILES="deploy/staging-env/docker-compose.yml"
    ;;
  *)
    echo "Say where: bash deploy/staging/deploy.sh staging|production [flags]" >&2
    exit 2
    ;;
esac

stop() { echo "STOPPED: $*" >&2; exit 1; }
warn() { echo "WARNING: $*" >&2; }

# ---- Rollback (production): put the previous image back, no build, no migrations ----
if [ "$ROLLBACK" = 1 ]; then
  [ "$TARGET" = production ] || stop "--rollback is for production"
  echo "Rolling production back to the previous image (database unchanged)."
  if [ "$YES" != 1 ]; then
    [ -t 0 ] || stop "not interactive: add --yes once Kenny has approved the rollback"
    read -r -p 'Type "rollback production" to go on: ' answer
    [ "$answer" = "rollback production" ] || stop "not confirmed"
  fi
  $SSH bash -s <<'REMOTE'
set -euo pipefail
cd /opt/jaxside
docker image inspect jaxside-server:previous >/dev/null 2>&1 || { echo "No previous image kept"; exit 1; }
docker tag jaxside-server:previous jaxside-server:latest
docker compose up -d --no-build app
[ -f src.old/REVISION ] && echo "Image from $(cat src.old/REVISION)"
echo "$(date -u +%FT%TZ) production ROLLBACK" >> deploys.log
REMOTE
  exit 0
fi

# ---- 1. Only committed code ships ----
# The owner's local tools (dev-remote.mjs, ota.mjs) are never committed, so they don't block a deploy.
if [ -n "$(git status --porcelain -- . ':!scripts/dev-remote.mjs' ':!apps/mobile/scripts/ota.mjs')" ]; then
  stop "uncommitted changes; commit first (deploys ship the commit, not your working copy)"
fi

if [ "$TARGET" = production ]; then
  # ---- 2. main, pushed ----
  [ "$(git rev-parse --abbrev-ref HEAD)" = main ] || stop "production deploys come from main"
  git fetch -q origin main
  git merge-base --is-ancestor HEAD origin/main || stop "$REV isn't on GitHub's main yet; push first"

  # ---- 3. CI green for this exact commit ----
  if [ "$SKIP_CI" = 1 ]; then
    warn "--skip-ci: deploying without a green check"
  else
    node scripts/release/ci-status.mjs "$SHA" || stop "CI isn't green for $REV (or can't be read); see docs/RELEASE.md"
  fi

  # ---- 4. Tested on staging first ----
  if [ "$SKIP_STAGING" = 1 ]; then
    warn "--skip-staging: this commit may not have been tested on staging"
  else
    ON_STAGING=$($SSH "cat /opt/jaxside-staging/src/REVISION 2>/dev/null" || true)
    [ "$ON_STAGING" = "$REV" ] || stop "staging runs '${ON_STAGING:-nothing}', not $REV; deploy to staging and test it first"
  fi
fi

# ---- 5. New migrations, and whether any can lose data ----
APPLIED=$($SSH "cd $DIR 2>/dev/null && docker compose exec -T $DB_SVC sh -c 'psql -At -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -c \"SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL\"' </dev/null" 2>/dev/null || true)
NEW=()
for d in apps/server/prisma/migrations/*/; do
  name=$(basename "$d")
  grep -qx "$name" <<<"$APPLIED" || NEW+=("$name")
done
if [ -z "$APPLIED" ]; then
  echo "(No migrations recorded on $TARGET yet: a new database gets all of them.)"
elif [ ${#NEW[@]} -eq 0 ]; then
  echo "Migrations: none new."
else
  echo "New migrations on $TARGET:"
  RISKY=0
  for m in "${NEW[@]}"; do
    hits=$(grep -niE '\b(drop[[:space:]]+(table|column|schema|type|view|materialized)|truncate|delete[[:space:]]+from|alter[[:space:]]+column[^;]*[[:space:]]type[[:space:]]|rename[[:space:]]+(to|column))\b' \
      "apps/server/prisma/migrations/$m/migration.sql" || true)
    if [ -n "$hits" ]; then
      RISKY=1
      echo "  ! $m   ← can lose or reshape data:"
      sed 's/^/      /' <<<"$hits"
    else
      echo "  + $m"
    fi
  done
  if [ "$RISKY" = 1 ] && [ "$DESTRUCTIVE" != 1 ]; then
    stop "a migration can lose data; read it, back up, and re-run with --allow-destructive if Kenny approves"
  fi
fi

# ---- 6. Typed confirmation (production) ----
if [ "$TARGET" = production ] && [ "$YES" != 1 ]; then
  [ -t 0 ] || stop "not interactive: add --yes once Kenny has approved this production deploy"
  echo "About to deploy $REV ($(git log -1 --format=%s)) to PRODUCTION."
  read -r -p 'Type "deploy production" to go on: ' answer
  [ "$answer" = "deploy production" ] || stop "not confirmed"
fi

echo "Deploying $REV to $TARGET…"

# ---- 7. Backup before anything changes (production) ----
if [ "$TARGET" = production ]; then
  $SSH "cd /opt/jaxside && bash backup.sh" </dev/null || stop "backup failed; nothing was changed"
fi

# ---- 8. Ship, build, migrate, restart ----
git archive --format=tar HEAD | gzip | $SSH "{ test -d $DIR || sudo install -d -o \$(id -un) -g \$(id -gn) $DIR; } && rm -rf $DIR/src.new && mkdir -p $DIR/src.new && tar -xzf - -C $DIR/src.new && echo $REV > $DIR/src.new/REVISION"
# shellcheck disable=SC2086
scp -i "$KEY" -q $FILES "$HOST:$DIR/"
if [ "$ENV_UPLOAD" = 1 ]; then
  test -f "$LOCAL_ENV" || stop "no $LOCAL_ENV"
  scp -i "$KEY" -q "$LOCAL_ENV" "$HOST:$DIR/.env"
  $SSH "chmod 600 $DIR/.env"
fi

if [ "$TARGET" = staging ]; then
  $SSH bash -s <<'REMOTE'
set -euo pipefail
cd /opt/jaxside-staging
test -f .env || { echo "No /opt/jaxside-staging/.env (run with --env)"; exit 1; }
mkdir -p data/map
test -f data/map/duval.pmtiles || cp /opt/jaxside/data/map/duval.pmtiles data/map/ 2>/dev/null || echo "WARNING: no map tiles"
rm -rf src.old && { [ -d src ] && mv src src.old || true; } && mv src.new src
docker compose build app-staging
docker compose up -d db-staging
docker compose run --rm -T app-staging npm run db:deploy </dev/null
docker compose run --rm -T app-staging npm run db:seed </dev/null
docker compose up -d
for i in $(seq 1 30); do
  if docker compose exec -T app-staging node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" </dev/null; then
    echo "$(date -u +%FT%TZ) staging $(cat src/REVISION)" >> /opt/jaxside/deploys.log
    echo "Healthy (staging): $(cat src/REVISION)"; exit 0
  fi
  sleep 2
done
echo "Staging not healthy yet; check: cd /opt/jaxside-staging && docker compose logs app-staging"; exit 1
REMOTE
  exit 0
fi

# (Commands that read input get </dev/null, or they'd swallow the rest of this script.)
$SSH bash -s <<'REMOTE'
set -euo pipefail
cd /opt/jaxside
test -f .env || { echo "No /opt/jaxside/.env (run with --env)"; exit 1; }
# The Places map's tiles aren't in git (41 MB); upload once:
#   scp -i ~/.ssh/jaxside-staging.pem apps/server/data/map/duval.pmtiles ubuntu@<ip>:/opt/jaxside/data/map/
mkdir -p data/map
test -f data/map/duval.pmtiles || echo "WARNING: no data/map/duval.pmtiles: the Places map won't load"
rm -rf src.old && { [ -d src ] && mv src src.old || true; } && mv src.new src
# D293: keep the running image for --rollback.
docker image inspect jaxside-server:latest >/dev/null 2>&1 && docker tag jaxside-server:latest jaxside-server:previous
docker compose build app
docker compose up -d postgres
docker compose run --rm -T app npm run db:deploy </dev/null
docker compose run --rm -T app npm run db:seed </dev/null
# D245: the owner website's database login, refreshed after every migration so new tables
# follow its rules (website-role.sql). Only once WEB_DB_PASSWORD is in .env.
WEB_PW=$(grep -E '^WEB_DB_PASSWORD=' .env | cut -d= -f2- || true)
if [ -n "$WEB_PW" ]; then
  docker compose exec -T -e WEB_PW="$WEB_PW" postgres sh -c 'psql -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v web_password="$WEB_PW" -f -' < website-role.sql
fi
# D245: Caddy imports sites/*.caddy (the owner website's block); the folder must exist.
mkdir -p sites
test -n "$(ls sites/*.caddy 2>/dev/null)" || echo '# Placeholder: Caddy imports sites/*.caddy (D245).' > sites/00-none.caddy
docker compose up -d
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile </dev/null || echo 'WARNING: Caddy reload failed' >&2
sudo install -m 644 cron /etc/cron.d/jaxside
chmod 755 backup.sh health.sh
docker image prune -f >/dev/null
# Each build leaves cache behind (36 GB had piled up by 2026-11-05, 40 GB by 2026-11-20 even with
# a 7-day rule, as there are several deploys a day). Keep only the newest 3 GB, enough for the next
# build to reuse the unchanged layers. A failure is shown (it used to be hidden, and old cache
# stayed for months), but never fails the deploy.
docker builder prune -a -f --keep-storage 3GB >/dev/null || echo 'WARNING: build cache cleanup failed' >&2
for i in $(seq 1 30); do
  if docker compose exec -T app node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" </dev/null; then
    echo "$(date -u +%FT%TZ) production $(cat src/REVISION)" >> deploys.log
    echo "Healthy: $(cat src/REVISION)"; exit 0
  fi
  sleep 2
done
echo "Not healthy yet; check: docker compose logs app. To go back: bash deploy/staging/deploy.sh production --rollback"; exit 1
REMOTE
