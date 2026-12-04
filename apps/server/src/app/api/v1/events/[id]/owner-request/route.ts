import { NextResponse } from 'next/server';
import { eventOwnerRequestSchema } from '@jax/shared';
import { requireUser } from '@/server/auth/require-actor';
import { idFrom, type IdCtx } from '@/server/discussions/handlers';
import { createEventOwnerRequest } from '@/server/events/owner-requests';
import { route } from '@/server/http';
import { enforce } from '@/server/rate-limit';
import { parseBody } from '@/server/validate';

/**
 * D291: "Is this your event?": ask JaxSide to take down, or hand over, an event it listed
 * from public information. Needs a confirmed email so it can't be spammed.
 */
export const POST = route<IdCtx>(async (req, ctx) => {
  const { user } = await requireUser(req, { requireVerifiedEmail: true });
  const eventId = await idFrom(ctx);
  const input = await parseBody(req, eventOwnerRequestSchema);
  await enforce([
    {
      key: `event-request:user:${user.id}`,
      limitKey: 'rateLimit.eventRequest.perDay',
      windowSeconds: 86_400,
    },
  ]);
  return NextResponse.json(await createEventOwnerRequest(user, eventId, input), { status: 201 });
});
