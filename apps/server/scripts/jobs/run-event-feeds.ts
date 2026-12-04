/**
 * D290: reads the saved calendar feeds again (once a day, early morning). New events join the
 * Event import review list; a feed set to approve clean events does that itself.
 *
 *   npm run jobs:feeds -w @jax/server
 */
import { db } from '../../src/server/db';
import { refreshDueFeeds } from '../../src/server/events/calendar-feed';
import { withJobLock } from '../../src/server/jobs/lock';

withJobLock(4_810_003, () => refreshDueFeeds())
  .then((r) => console.log(r ?? 'another feed run is in progress'))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
