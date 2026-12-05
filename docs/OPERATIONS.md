# Operations runbook (P7.4)

How to build the database from nothing, back it up, and restore it. The steps below were
**drilled on 2026-10-16** against the local Docker Postgres (PostGIS 17-3.5): a fresh database
from migrations + seed, and a `pg_dump` of the dev database restored into a new database with
matching row counts and working PostGIS queries.

Production hosting is not chosen yet (Q15, `docs/LAUNCH_SERVICES.md`); the same commands work
against Amazon RDS with its endpoint in `DATABASE_URL`.

## 1. A new database from scratch

```sh
# The database must exist and the user must be allowed to create extensions
# (on RDS the master user can; PostGIS and pg_trgm are created by the first migration).
DATABASE_URL=postgresql://USER:PASS@HOST:5432/DBNAME npx prisma migrate deploy   # in apps/server
DATABASE_URL=...same...                                 npx prisma db seed
```

- `migrate deploy` applies every migration in order (10 as of 2026-10-16). Never use
  `migrate reset` or `migrate dev` against a real database.
- The seed is safe to run again: it adds missing settings, achievements, screening rules and the
  Duval boundary, and **never overwrites** values someone changed. Run it after each deploy so new
  settings get their rows.
- Drill result: 10 migrations, 90 settings, 7 screening rules, 1 service area, PostGIS 3.5.2.
- Then import places: `npm run import:places -w @jax/server` (OpenStreetMap; ~3,700 places).

## 2. Backups

| What                | How                                                                             | Kept                                |
| ------------------- | ------------------------------------------------------------------------------- | ----------------------------------- |
| Database (prod)     | RDS automated backups + point-in-time restore                                   | 7 days (setting)                    |
| Database (extra)    | Weekly `pg_dump -Fc` to a separate, private S3 bucket (or before risky changes) | 4–8 weeks                           |
| Photos              | S3 bucket versioning                                                            | Lifecycle: 30 days for old versions |
| **Encryption keys** | **Offline copy, kept apart from database backups** (`docs/KEY_MANAGEMENT.md`)   | Forever                             |

**Without the master keys, a database backup can't decrypt anyone's email** (D35, R10). Test a
restore with the keys at least once.

Manual dump (any machine that can reach the database):

```sh
pg_dump -Fc -d "$DATABASE_URL" -f jax-$(date +%F).dump
```

Retention note: backups contain data that the app deletes on schedule (location readings after
30 days, crypto-shredded accounts after 30 days, D14/D37). Keep backups no longer than needed
(a few weeks), so deleted data really goes away.

### Backups the server can't delete (security review 2026-12-05)

Goal: someone who takes over the server can't wipe the nightly backups. `backup.sh` and
`health.sh` already use `/opt/jaxside/backup.env` when it exists and fall back to the app's key
until then, so these steps can be done at any time, **in this order**, by the owner (AWS
console or an admin AWS login; the server's keys can't do them):

1. **A backup-only key.** IAM → new user `jaxside/jaxside-staging-backup`, no console access,
   with the inline policy `deploy/staging/iam-backup-policy.json` (add files under `db/` and list
   the bucket; no read, no delete). Create an access key for it.
2. **Put it on the server**, outside the containers' `.env`: save
   `deploy/staging/secrets/backup.env` locally (that folder is git-ignored) with
   `BACKUP_S3_ACCESS_KEY=…` and `BACKUP_S3_SECRET_KEY=…`, then
   `scp -i ~/.ssh/jaxside-staging.pem deploy/staging/secrets/backup.env ubuntu@34.197.165.101:/opt/jaxside/`
   and `ssh … chmod 600 /opt/jaxside/backup.env`.
3. **Check it:** `ssh … 'cd /opt/jaxside && bash backup.sh'` prints `backup ok` and no
   "no backup.env" note.
4. **Versioning and Object Lock on `jaxside-staging-backups`:** turn on Versioning, then Object
   Lock with a default retention of **Governance, 14 days** (matches the 14-day lifecycle, so
   crypto-shredded data still leaves backups on time). Governance, not Compliance: the AWS root
   / admin login can still remove a backup if the law requires it; the server's keys can't.
   Add a lifecycle rule "delete noncurrent versions after 1 day" next to the 14-day one.
5. **Last, take backups away from the app's key:** replace the `jaxside-staging-app` user's
   policy with `deploy/staging/iam-app-policy.json` (no `-backups` bucket any more).

Restoring now uses the owner's AWS login to download a dump (the server's keys can't read
backups). The pre-deploy backup in `deploy.sh` runs `backup.sh`, so it uses the backup key too.

## 3. Restore (as drilled)

```sh
createdb -h HOST -U USER jax_restore
pg_restore -h HOST -U USER -d jax_restore --no-owner jax-YYYY-MM-DD.dump
# check: row counts of User, GeneralPost, BusinessPlace, AppConfiguration, _prisma_migrations
# check: a PostGIS query, e.g. places within a mile of downtown
```

Then point `DATABASE_URL` at the restored database, run `npx prisma migrate deploy` (applies
anything newer than the backup) and restart the server. Drill result: every table's row count
matched, and a PostGIS distance query returned the same 200 places.

**RDS point-in-time restore** creates a _new_ database instance; switch `DATABASE_URL` to it,
then delete the old one once you're happy.

## 4. Scheduled jobs

Two jobs, run from cron on the server:

```sh
# Daily, e.g. 4 am Eastern:            0 4 * * *
npm run jobs:maintenance -w @jax/server
# Every 10 minutes (P13.3):             0,10,20,30,40,50 * * * *
npm run jobs:counters -w @jax/server
```

**Maintenance** deletes old location readings, sessions, email codes and rate-limit counters;
expires and purges guests; removes year-old guest comments; crypto-shreds deleted accounts after
30 days (skipping legal holds); ends finished suspensions; awards time-based medals; deletes unused
photo uploads and expired place changes; and applies the retention rules (D107): notifications,
deleted and removed posts and comments, unsent messages, removed media, location flags, old
installations and resolved contact tickets, never anything with an open report.
Big tables are deleted 5,000 rows at a
time, and each step runs on its own, so a large backlog never becomes one long transaction.

**Counters** removes expired rate-limit counters, which every limited request writes.

**Location history** (`LocationCheck`) is split into one piece per UTC day (P13.6), in the
`jax_partitions` schema. Maintenance creates the next 8 days' pieces and drops whole days older
than 30 days. If maintenance stops running, new readings land in the catch-all piece
`LocationCheck_default` (nothing fails); the next run moves them into their days.

Each job holds its own database lock, so a job never overlaps with itself (a second run just
prints that one is in progress), but the two can run at the same time. If a job crashes, the lock
is released automatically.

**Server health (D275).** Every 10 minutes (5 past) cron runs `/opt/jaxside/health.sh`: memory,
disk, load, each container's memory, the database size and whether `api.jaxside.com` and
`jaxside.com` answer, saved to `ServerHealthSample`; at 3:45 am `health.sh --s3` adds the S3
sizes. Then `npm run jobs:health` checks the alert rules (thresholds in Settings, `health.*`) and
emails `HEALTH_ALERT_EMAIL` (else `SUPPORT_INBOX`): a new problem once, a reminder at most daily,
and "all clear" when it ends; it also drops snapshots older than `health.keepDays` (30). Backups
(`backup.sh`) and nightly maintenance record each run in `JobRun`. All of it shows on the admin
dashboard under Server health, with a monthly cost estimate (`costs.*` settings). Log:
`/opt/jaxside/health.log`. To check the script without saving: `DRY_RUN=1 ./health.sh --s3`.
A server that is completely down can't send its own alert: an outside uptime checker covers
that (not set up).

## 5. Admin portal on a public server

Off by default in production (`ADMIN_PORTAL_ENABLED` unset → every `/admin` page and
`/api/v1/admin/*` route is a 404, D62). To moderate, run the server locally pointed at the
production database through a secure tunnel, or set `ADMIN_PORTAL_ENABLED=true` only behind an
IP allow-list. Make an admin with `npm run admin:promote -w @jax/server -- <username>`.

### The portal for the AWS server (D153)

`npm run admin:staging`, then open **http://localhost:3001/admin**. It opens an SSH tunnel to
the server's database (Postgres listens only on the server's own 127.0.0.1:5432; SSH accepts
only the owner's internet address) and runs a second copy of the portal on port 3001 with the
server's settings from `deploy/staging/secrets/staging.env`, building into `.next-admin` so the
usual dev server on port 3000 keeps working. Sign in with the server's admin account. Ctrl+C
closes the portal and the tunnel. If the home internet address changes, update the SSH rule
(Lightsail firewall, port 22) first.

### Restore drill (staging, 2026-10-28)

Last night's backup (`s3://jaxside-staging-backups/db/jax_staging-2026-10-28T0715Z.dump`,
1.4 MB) restored into a scratch database on the server in 3 s; accounts, posts, photos,
places, migrations and a PostGIS distance query matched the live database as of the backup
time; the scratch database was dropped. Steps: download the dump with the app's storage key,
`createdb -T template0`, `pg_restore --no-owner --no-acl --exit-on-error`, compare counts.

## Releasing changes (D154)

Three kinds of change, each with its own path. The server always ships first and stays
compatible with app versions people still have (e.g. it still accepts the old 18+ switch).

| Change                                                             | How                                                                             | Live after                                                                     | Downtime                        |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------- |
| A setting (limits, spam phrases, Poll of the week, bans)           | Admin portal                                                                    | Immediately                                                                    | None                            |
| Server code                                                        | Back up the database if it has migrations, then `bash deploy/staging/deploy.sh` | 5–10 min (builds on the server)                                                | ~10–30 s while the app restarts |
| App code: JavaScript, text, layout, images                         | `npm run update:production -w @jax/mobile -- "what changed"`                    | Downloaded the next time the app opens, applied on the launch after            | None                            |
| App code: native (new permission, SDK upgrade, new native library) | `eas build --profile production`, then submit to the stores                     | Store review (Google hours to ~3 days, Apple ~1–2 days) + people's auto-update | None                            |

Over-the-air updates go to builds on the same channel (staging or production) whose native
fingerprint matches; a build that doesn't match keeps its current code until a new store
build. `scripts/ota.mjs` sets the server address per channel, so an update can't point at a
development server.

## 6. Deploying a new version (checklist)

1. `npm run verify` (types, lint, tests, build) passes on the commit.
2. Back up the database (manual dump) if the release has migrations.
3. `npx prisma migrate deploy`, then `npx prisma db seed` (adds new settings).
4. Restart the server; check `/api/v1/health`.
5. Run `npm run e2e:live` against a staging copy if you have one (never against production:
   it creates and deletes test accounts).
