# Release pipeline (D293)

How every change reaches users, and the rules that keep production safe. Written 2026-12-05.
Short version: **commit → CI green → staging → Kenny tests → Kenny approves → production.**
Nothing reaches production without passing through staging and a "yes" from Kenny.

## 1. Where things run

| Name           | Address                          | Data                    | Who uses it                         | Phones                                      |
| -------------- | -------------------------------- | ----------------------- | ----------------------------------- | ------------------------------------------- |
| **Local**      | this PC                          | `jax_dev` (Docker)      | development                         | Expo Go / dev build                         |
| **Staging**    | `staging-api.jaxside.com`        | its own DB, test data   | Kenny (and Claude) testing          | staging builds, **staging** update channel  |
| **Production** | `api.jaxside.com`, `jaxside.com` | real users              | everyone                            | store builds, **production** update channel |

Both servers are one Lightsail box (34.197.165.101): production in `/opt/jaxside`, staging in
`/opt/jaxside-staging` with its own database container, its own keys and its own S3 buckets
(`jaxside-stage-*`). Staging can't read production's data and the reverse (different keys,
different networks). Staging is capped at 512 MB and one CPU so it can't starve production.
The folder `deploy/staging/` is named for history: it holds **production's** files.

## 2. What kind of change is it?

| Change                                         | Path                                                       |
| ---------------------------------------------- | ---------------------------------------------------------- |
| Server / API / admin portal / database         | §3 server release                                          |
| Phone app, JavaScript or images only           | §4a over-the-air update (minutes, no store review)        |
| Phone app, native (new package, permission, app.json plugin, SDK upgrade) | §4b store build (store review, 1-3 days) |
| Both                                           | Server first (it must work with the phones already out), then the phones |

Not sure if a phone change is native? Ask Claude to compare fingerprints
(`npx eas-cli fingerprint:compare`), or send it to the staging channel: an update that doesn't
fit installed builds won't reach them (the runtime version is the fingerprint).

## 3. Server release

1. **Commit and push to `main`.** CI (`.github/workflows/ci.yml`) runs typecheck, lint, all tests
   and the production build. Red CI = stop and fix.
2. **Deploy to staging:** `bash deploy/staging/deploy.sh staging`. It lists any new migrations.
3. **Test on staging** with a staging build on your phone (§6 checklist for the parts that changed).
4. **Approve.** Say "deploy to production" (Claude's guard asks you to confirm too).
5. **Deploy to production:** `bash deploy/staging/deploy.sh production`. In order, it refuses unless
   the tree is clean, the commit is on GitHub's `main`, CI is green for that commit, staging runs
   that same commit, and no migration can lose data. Then it asks you to type `deploy production`,
   backs up the database, builds, migrates, restarts and checks health.
6. **Watch for 30 minutes:** admin dashboard (health, errors), Reports queue, support inbox.

**Rollback:** `bash deploy/staging/deploy.sh production --rollback` restarts the previous image
(seconds, no build). It does **not** undo migrations, which is why migrations follow §7.

**Emergencies only:** `--skip-ci` and `--skip-staging` exist for a production outage that needs a
fix now. Using one is itself a decision: note it in the Progress Log.

## 4. Phone release

### 4a. Over-the-air update (JS and images)

1. Server part (if any) is already live in production.
2. `npm run update:staging -w @jax/mobile -- "what changed"` → open the staging build twice
   (it downloads, then applies on the next open) → test.
3. On Kenny's approval: from **PowerShell in `C:\`** (not `c:\`, see memory),
   `npm run update:production -w @jax/mobile -- "what changed"`. It rebuilds the bundle pointed at
   `api.jaxside.com`; never republish the staging update to production (it points at staging).
4. **Rollback:** `npx eas-cli update:rollback` (or republish the previous production group).
   Installed apps pick it up on their next two opens.

### 4b. Store build (native changes, or any time you want a clean build)

1. Bump `version` in `apps/mobile/app.json` for a user-visible release (build numbers bump
   themselves: `autoIncrement`).
2. **Staging build first** (`eas build --profile staging`, Android APK) when native code changed:
   install, test against staging.
3. On approval: `npx eas-cli build --platform android --profile production` and
   `--platform ios` (one at a time; they build in Expo's cloud, not on this PC).
4. Submit:
   - **Android:** `npx eas-cli submit --platform android --profile production --latest` →
     Play Console **Internal testing** (needs `apps/mobile/secrets/play-service-account.json`,
     a Play Console service account; until it exists, upload the `.aab` by hand). Test the
     internal build from the Play Store on your phone, then **promote** Internal → Production in
     Play Console. **Managed publishing is on:** an approved release waits for you to press
     *Publish*.
   - **iOS:** `npx eas-cli submit --platform ios --profile production --latest` → TestFlight →
     test on the iPhone → App Store Connect: add the build to a version → *Submit for review*.
     Choose **Manually release** so an approved version waits for you.
5. **Before every submission:** review accounts exist and are flagged
   (`STORE_SUBMISSION_PLAN.md` §5), review notes still true.
6. **Staged rollout** for updates after launch: Google *Production → rollout 20%*, then 100%
   after two quiet days; Apple *Phased release* (7 days). Either can be halted.

## 5. One-time setup of the staging stack (Claude, after Kenny's go)

All free except a few cents of S3. Each step that touches AWS or the server is asked for by the
production guard.

**Done 2026-12-06** (steps 1–4; step 5 with the first production deploy after that). Notes:
production's buckets are the old `jaxside-staging-*` names; staging's are `jaxside-stage-*`.
The SES SMTP password is derived from the IAM secret key (AWS's documented algorithm). The
staging database got the 4,609 places from production with their counts zeroed (a database-to-
database copy on the server; nothing left it). If `staging.env` is ever remade, delete it first
and rerun `make-env.mjs`, then `deploy.sh staging --env`.

1. AWS: buckets `jaxside-stage-media` and `jaxside-stage-quarantine` (private, block public
   access; quarantine with the same 2-day expiry), IAM user `jaxside-stage-app` with
   `deploy/staging-env/iam-staging-policy.json`, an access key and its SES SMTP password →
   `deploy/staging-env/secrets/aws.env` (`S3_ACCESS_KEY`, `S3_SECRET_KEY`, `SMTP_USER`, `SMTP_PASS`).
2. `node deploy/staging-env/make-env.mjs` → `deploy/staging-env/secrets/staging.env`.
3. `bash deploy/staging/deploy.sh staging --env` (first deploy: empty database, migrations, seed).
4. Copy the Places directory into staging (export the `BusinessPlace` rows from production,
   import into staging; no people's data), and create test accounts + an admin in staging:
   Kenny signs up in a staging build, then on the server
   `cd /opt/jaxside-staging && docker compose exec app-staging npm run admin:promote -- <name>`
   and `... npm run demo:data -- --near <name>` (demo people and posts; staging only).
5. Production deploy of the same commit (`deploy.sh production`): this installs the Caddyfile that
   sends `staging-api.jaxside.com` to the staging stack. From then on, staging builds and the
   staging channel see only staging data.
6. Admin portal for staging: `npm run admin:staging` today opens **production's** portal; add a
   `--stage` option when needed (tunnel to `db-staging`).

## 6. Test checklist per release (on staging)

Pick the rows that the change touches; the full list is `docs/MANUAL_TESTS.md`.

- [ ] Sign in, Home feed loads, post with a photo, comment, vote
- [ ] Places map and a place's discussion
- [ ] Events list / calendar / an event page
- [ ] Report and block
- [ ] Messages both ways
- [ ] Account screens, sign out / in
- [ ] Whatever the change itself is about, plus one thing next to it

## 7. Database rules

- **Schema changes only through Prisma migrations in git.** No hand-written SQL against
  production. If data must be fixed, write it as a migration or a reviewed script, test it on
  staging (or a restored copy), and Kenny approves the run.
- **Expand, then contract.** Add a column / table first (release 1), move code to it, remove the
  old one in a later release (release 2+). Then a rollback (§3) always works with the database
  as it is.
- `deploy.sh` refuses migrations containing `DROP TABLE/COLUMN/SCHEMA/TYPE/VIEW`, `TRUNCATE`,
  `DELETE FROM`, `ALTER COLUMN … TYPE` or `RENAME` unless run with `--allow-destructive`, which
  needs Kenny's approval and a fresh backup (taken automatically for production).
- Never `prisma migrate reset` or `migrate dev` against a server. Backups run nightly and before
  every production deploy; restores are drilled (§9).

## 8. The rules (who may do what)

| Action                                                       | Who                                    |
| ------------------------------------------------------------ | -------------------------------------- |
| Commit, push to `main`, run tests                            | Claude, without asking                 |
| Deploy to **staging**, staging phone update                  | Claude, after telling Kenny            |
| Deploy to **production**, production phone update, rollback  | **Only with Kenny's approval, each time** |
| SSH / SQL on the server, AWS changes, wipe, store build / submit | **Only with Kenny's approval, each time** |
| Destructive migration, `--skip-ci`, `--skip-staging`         | **Kenny's explicit approval, noted in the Progress Log** |

Enforced by: the production guard (`scripts/guard/prod-guard.mjs`, run by
`.claude/settings.json` before every shell command in every Claude session in this repo; it
makes the session stop and ask), the gates inside `deploy.sh`, and GitHub (CI; branch rules
below). The website repo deploys to the same box and follows the same rules (hub note).

**GitHub branch rules (Kenny, in the browser):** Settings → Rules → Rulesets → New branch
ruleset for `main`: *Restrict deletions*, *Block force pushes*, *Require status checks: CI*.
On a private repo, rulesets need GitHub Pro (about $4 a month); without it, the guard and
`deploy.sh` still enforce the same thing for deploys.

## 9. Regular checks

- Weekly: restore last night's backup into a scratch database on the server and count rows
  (`docs/OPERATIONS.md` §3). A backup that's never been restored isn't a backup.
- Monthly: `npm audit`, Expo SDK / dependency updates through staging.
- Keep `deploy/staging/secrets/staging.env` identical to the server's `/opt/jaxside/.env`
  **before ever using `--env`**: on 2026-12-05 the local copy had no `S3_*` settings, so an
  upload from it would have broken production. Download the server's file first.
