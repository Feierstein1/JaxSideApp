import { NextResponse } from 'next/server';
import { eventImportSchema } from '@jax/shared';
import { audit } from '@/server/admin/audit';
import { requireAdmin } from '@/server/admin/auth';
import { adminRateLimit } from '@/server/admin/users';
import { stageEventImport } from '@/server/events/import';
import { route } from '@/server/http';
import { parseBody } from '@/server/validate';

/** D288: an admin uploads a list of events (CSV) to review. Nothing goes live until approved. */
export const POST = route(async (req) => {
  const { admin } = await requireAdmin(req);
  const input = await parseBody(req, eventImportSchema);
  await adminRateLimit(admin.id);
  const result = await stageEventImport(input.batch, input.csv);
  await audit(
    admin.id,
    'EVENT_IMPORT_STAGED',
    { type: 'eventImport' },
    {
      batch: input.batch,
      added: result.added,
    },
  );
  return NextResponse.json(result, { status: 201 });
});
