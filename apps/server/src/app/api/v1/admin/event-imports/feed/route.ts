import { NextResponse } from 'next/server';
import { eventFeedSchema } from '@jax/shared';
import { audit } from '@/server/admin/audit';
import { requireAdmin } from '@/server/admin/auth';
import { adminRateLimit } from '@/server/admin/users';
import { importFeed } from '@/server/events/calendar-feed';
import { route } from '@/server/http';
import { parseBody } from '@/server/validate';

/** D289: read a public calendar feed (.ics) into the review list. Nothing goes live until approved. */
export const POST = route(async (req) => {
  const { admin } = await requireAdmin(req);
  const input = await parseBody(req, eventFeedSchema);
  await adminRateLimit(admin.id);
  const result = await importFeed(input.batch, input.url, {
    sourceName: input.sourceName,
    sourceUrl: input.sourceUrl,
    category: input.category,
    setting: input.setting,
    free: input.free,
  });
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
