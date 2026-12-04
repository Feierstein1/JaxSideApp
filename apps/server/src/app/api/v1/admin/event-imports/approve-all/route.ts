import { NextResponse } from 'next/server';
import { eventImportApproveAllSchema } from '@jax/shared';
import { audit } from '@/server/admin/audit';
import { requireAdmin } from '@/server/admin/auth';
import { adminRateLimit } from '@/server/admin/users';
import { approveAllClean } from '@/server/events/import';
import { route } from '@/server/http';
import { parseBody } from '@/server/validate';

/** D283: approve the next batch of listed events that have no problems and no look-alike. */
export const POST = route(async (req) => {
  const { admin } = await requireAdmin(req);
  const { batch } = await parseBody(req, eventImportApproveAllSchema);
  await adminRateLimit(admin.id);
  const result = await approveAllClean(admin.id, batch);
  await audit(admin.id, 'EVENT_IMPORT_APPROVED_ALL', { type: 'eventImport' }, { ...result });
  return NextResponse.json(result);
});
