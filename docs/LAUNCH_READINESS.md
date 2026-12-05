# Launch readiness (D293)

Written 2026-12-05 from the code, the server and the tracker as they are today. Three lists:
what **must** be done before the public launch, what **should** be, and how to run the launch
itself. Release mechanics are in `docs/RELEASE.md`; store forms in `STORE_PREP.md` /
`STORE_SUBMISSION_PLAN.md`; the final wipe in `PRODUCTION_SWITCHOVER.md`.

**Where things stand:** production server live (D245); Google production release 27 in review
with managed publishing (it will wait for you); iOS on TestFlight with the D292 fixes; no real
users yet. That's the best moment to fix the items below: nothing a user relies on can break.

## A. Blockers (before the public launch)

| #   | Item                                                                                                                                                                                                                                                                                         | Who            | Size        |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ----------- |
| A1  | **Staging stack live** (`RELEASE.md` §5). After launch, every fix needs somewhere to be tested that isn't real users' data.                                                                                                                                                                 | Claude, on go  | ½ day       |
| A2  | **"Please update" switch (minimum app version).** Today nothing can make old installs update. If a store build ships a bug that an over-the-air update can't fix, or the API must change, old phones break with no way out. A server setting `app.minVersion` + a full-screen "Update JaxSide" with the store link. **Must be inside the launch builds**: it can't be added to builds already installed. | Claude         | ½ day + builds |
| A3  | **Crash reporting.** The app has none, so crashes on real phones are invisible unless someone writes in. Sentry's free plan (5,000 errors a month) covers the app and the server; it's an outside service (your OK, and one line in the Privacy Policy). Also needs to be in the launch builds. | Kenny OK → Claude | ½ day      |
| A4  | **Final wipe with fresh keys** (`PRODUCTION_SWITCHOVER.md` steps 3-13), after both stores approve, through the new gated deploy. Then admin + 5 review accounts recreated, review check from outside Florida.                                                                              | Kenny + Claude | 2-3 h       |
| A5  | **Keys and logins kept safe:** the new encryption keys, the server SSH key (`jaxside-staging.pem`, today only on this PC) and the database password in a password manager, apart from backups. Losing the encryption keys = every email unreadable forever.                                  | Kenny          | 30 min      |
| A6  | **Two-step sign-in everywhere that could take the app down:** AWS root and IAM, GitHub, Expo, Apple, Google Play, GoDaddy (whoever controls the domain controls the app), Zoho mail. Domain **auto-renew and transfer lock** on.                                                              | Kenny          | 1 h         |
| A7  | **Restore drill from a real server backup** (last drill: 2026-10-16, on the dev PC). Restore last night's S3 backup into a scratch database on staging, check row counts and that emails decrypt with the keys.                                                                            | Claude, on go  | 1 h         |
| A8  | **Outside uptime alert.** Today's health check runs on the server itself: if the server dies, nothing tells you. A free outside monitor (UptimeRobot or Better Stack free) on `api.jaxside.com/api/v1/health` and `jaxside.com`, texting or emailing you.                                     | Kenny signs up | 15 min      |
| A9  | **Apple approval** with *Manually release*; Google release approved and waiting.                                                                                                                                                                                                             | Kenny          | wait        |
| A10 | **Phone checklist** (`MANUAL_TESTS.md`, 129 boxes open): at least the core path on both an Android phone and the iPhone, on the launch builds.                                                                                                                                              | Kenny          | 2-3 h       |

## B. Should have (before launch, or in the first two weeks)

- **Deliverability:** custom MAIL FROM (`PRODUCTION_SWITCHOVER.md` "Before launch"): the first
  welcome email likely went to spam. Two GoDaddy records, free. Sign-up codes in spam = lost users.
- **NCMEC CyberTipline registration** (R4, `STORE_PREP.md`): needed before you can report child
  abuse material, which the Guidelines promise (D282).
- **Server snapshots:** check that the 4 GB instance `jaxside-server` has Lightsail's automatic
  daily snapshots on (the setting may not have carried over from the old instance), and delete the
  stopped old instance and the 2026-11-15 snapshot if still billed.
- **AWS billing alarm** (e.g. $40 a month), if not set yet.
- **Load test** at full size against staging (P13.10 was run at one fifth on the PC). Do it before
  launch while staging has nothing to lose.
- **GitHub ruleset** on `main` (block force pushes and deletion, require CI); needs GitHub Pro.
- **Moderation coverage:** you're the only moderator. Apple expects "timely" action on reports.
  Make sure urgent reports reach your phone (health alert email → phone notification), and decide
  who covers when you're away.
- **Single server:** fine for launch in one county. Watch memory and CPU on the dashboard; the plan
  if it fills up is a bigger Lightsail plan (minutes, same IP) and then a separate database.
- **Final read** of Terms, Privacy, Guidelines (`STORE_PREP.md`), and the store listing text.
- **Two-week change freeze after launch** except fixes, all through the pipeline.

## C. Launch plan

### The real risk is an empty feed, not the code

A local social app lives or dies on whether the first person who opens it sees something nearby.
Density in a few places beats thin coverage of the whole county.

1. **Start in two or three neighborhoods**, not all of Duval: e.g. Riverside / Avondale / Five
   Points and San Marco, or the Beaches. Market there first; open the rest when those feel alive.
2. **Content on day one, honestly labeled:** the event import (D288-D290) can fill the calendar
   with real local events; JaxSide's own account posts real local info (openings, road work,
   events) clearly as JaxSide, never as fake residents. Two or three Citywide topics with a real
   question each.
3. **Businesses before people:** sign up 10-20 local businesses on jaxside.com in the weeks
   before launch (the first 50 get a 60-day trial, D278), so Places have owners, events and offers
   when residents arrive. Each one gets a counter card / QR code to the app.
4. **A soft launch first (2 weeks):** publish both stores, but tell only ~50-100 people (friends,
   a neighborhood group, the partner businesses). Fix what they hit, then go loud.
5. **Go loud on a big local weekend** (a home game, an arts market or First Friday-style event in
   the launch neighborhoods): local subreddit and Facebook groups, local news tip lines, flyers and
   QR codes at partner businesses.

### Launch-day runbook

| When       | What                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------- |
| Day -7     | Code freeze for the launch builds (A2, A3 in them). Both stores approved and waiting.              |
| Day -2     | Backup; final wipe with fresh keys (A4); admin + review accounts; outside-Florida review check.    |
| Day -1     | Seed: JaxSide posts, imported events, partner businesses' places. Full phone checklist on both.    |
| Day 0 am   | Health green; Google *Publish*; Apple *Release this version*. Install from each store yourself.    |
| Day 0      | Watch hourly: dashboard, crash reports, Reports queue, support inbox, store reviews.               |
| Day 1-14   | Daily: reports, reviews (answer every store review), sign-ups and posts per area; fixes via staging. |

### What to watch the first month

Sign-ups a day; people who post or comment in their first week; posts a day per neighborhood;
crash-free sessions (A3); location check refusals (people outside Duval trying, a sign of demand
or confusion); reports and their response time; email codes not used (spam folder problem); store
ratings. Review these weekly and decide the next neighborhood from them.
