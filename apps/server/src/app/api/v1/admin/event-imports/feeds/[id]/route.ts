import { NextResponse } from 'next/server';
import { eventFeedActionSchema } from '@jax/shared';
import { audit } from '@/server/admin/audit';
import { requireAdmin } from '@/server/admin/auth';
import { uuidParam, type IdParams } from '@/server/admin/params';
import { adminRateLimit } from '@/server/admin/users';
import { db } from '@/server/db';
import { refreshFeed } from '@/server/events/calendar-feed';
import { ApiError, route } from '@/server/http';
import { parseBody } from '@/server/validate';

/** D290: run a saved feed now, turn it on or off, let it approve clean events, or delete it. */
export const POST = route<IdParams>(async (req, ctx) => {
  const { admin } = await requireAdmin(req);
  const id = await uuidParam(ctx);
  const { action } = await parseBody(req, eventFeedActionSchema);
  await adminRateLimit(admin.id);
  const feed = await db.eventFeed.findUnique({ where: { id } });
  if (!feed) throw new ApiError(404, 'NOT_FOUND', 'Feed not found');
  let out: unknown = { ok: true };
  if (action === 'run') out = await refreshFeed(feed);
  else if (action === 'delete') await db.eventFeed.delete({ where: { id } });
  else {
    await db.eventFeed.update({
      where: { id },
      data:
        action === 'enable'
          ? { enabled: true, failures: 0, lastError: null }
          : action === 'disable'
            ? { enabled: false }
            : { autoApprove: action === 'autoApproveOn' },
    });
  }
  await audit(admin.id, `EVENT_FEED_${action.toUpperCase()}`, { type: 'eventFeed', id });
  return NextResponse.json(out);
});
