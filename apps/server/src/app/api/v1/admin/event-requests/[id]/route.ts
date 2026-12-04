import { NextResponse } from 'next/server';
import { eventRequestDecisionSchema } from '@jax/shared';
import { audit } from '@/server/admin/audit';
import { requireAdmin } from '@/server/admin/auth';
import { uuidParam, type IdParams } from '@/server/admin/params';
import { adminRateLimit } from '@/server/admin/users';
import { decideEventOwnerRequest } from '@/server/events/owner-requests';
import { route } from '@/server/http';
import { parseBody } from '@/server/validate';

/** D291: take the event down and close the request, close it as handled, or turn it down. */
export const POST = route<IdParams>(async (req, ctx) => {
  const { admin } = await requireAdmin(req);
  const id = await uuidParam(ctx);
  const { decision } = await parseBody(req, eventRequestDecisionSchema);
  await adminRateLimit(admin.id);
  await decideEventOwnerRequest(admin.id, id, decision);
  await audit(admin.id, `EVENT_REQUEST_${decision.toUpperCase()}`, { type: 'eventRequest', id });
  return NextResponse.json({ ok: true });
});
