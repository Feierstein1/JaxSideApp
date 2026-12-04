import { NextResponse } from 'next/server';
import { eventImportDecisionSchema } from '@jax/shared';
import { audit } from '@/server/admin/audit';
import { requireAdmin } from '@/server/admin/auth';
import { uuidParam, type IdParams } from '@/server/admin/params';
import { adminRateLimit } from '@/server/admin/users';
import { approveImport, rejectImport } from '@/server/events/import';
import { route } from '@/server/http';
import { parseBody } from '@/server/validate';

/** D288: approve (the event goes live, credited to its source) or turn down a listed event. */
export const POST = route<IdParams>(async (req, ctx) => {
  const { admin } = await requireAdmin(req);
  const id = await uuidParam(ctx);
  const { decision } = await parseBody(req, eventImportDecisionSchema);
  await adminRateLimit(admin.id);
  if (decision === 'approve') {
    const eventId = await approveImport(admin.id, id);
    await audit(admin.id, 'EVENT_IMPORT_APPROVED', { type: 'event', id: eventId });
    return NextResponse.json({ eventId });
  }
  await rejectImport(admin.id, id);
  await audit(admin.id, 'EVENT_IMPORT_REJECTED', { type: 'eventImport', id });
  return NextResponse.json({ ok: true });
});
