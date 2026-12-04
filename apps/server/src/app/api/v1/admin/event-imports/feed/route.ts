import { NextResponse } from 'next/server';
import { eventFeedSchema } from '@jax/shared';
import { audit } from '@/server/admin/audit';
import { requireAdmin } from '@/server/admin/auth';
import { adminRateLimit } from '@/server/admin/users';
import { db } from '@/server/db';
import { importFeed, refreshFeed } from '@/server/events/calendar-feed';
import { ApiError, route } from '@/server/http';
import { parseBody } from '@/server/validate';

/** D289: read a public calendar feed (.ics) into the review list. Nothing goes live until approved. */
export const POST = route(async (req) => {
  const { admin } = await requireAdmin(req);
  const input = await parseBody(req, eventFeedSchema);
  await adminRateLimit(admin.id);
  const opts = {
    sourceName: input.sourceName,
    sourceUrl: input.sourceUrl,
    category: input.category,
    setting: input.setting,
    free: input.free,
  };
  // D290: a saved feed is read again every day (and can approve its clean events itself).
  if (input.repeatDaily || input.autoApprove) {
    const feed = await db.eventFeed.upsert({
      where: { url: input.url },
      create: {
        name: input.batch,
        url: input.url,
        ...opts,
        autoApprove: input.autoApprove,
        createdById: admin.id,
      },
      update: {
        name: input.batch,
        ...opts,
        autoApprove: input.autoApprove,
        enabled: true,
        failures: 0,
      },
    });
    const r = await refreshFeed(feed);
    if (r.error) throw new ApiError(400, 'BAD_FEED', r.error);
    await audit(
      admin.id,
      'EVENT_FEED_SAVED',
      { type: 'eventFeed', id: feed.id },
      { url: input.url, autoApprove: input.autoApprove },
    );
    return NextResponse.json(
      {
        added: r.added,
        skippedAlreadyListed: 0,
        withProblems: 0,
        rowErrors: [],
        approved: r.approved,
      },
      { status: 201 },
    );
  }
  const result = await importFeed(input.batch, input.url, opts);
  await audit(
    admin.id,
    'EVENT_FEED_STAGED',
    { type: 'eventImport' },
    {
      batch: input.batch,
      url: input.url,
      added: result.added,
    },
  );
  return NextResponse.json(result, { status: 201 });
});
