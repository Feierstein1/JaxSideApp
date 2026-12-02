import { NextResponse } from 'next/server';
import { adminBoostGiftSchema } from '@jax/shared';
import { requireAdmin } from '@/server/admin/auth';
import { uuidParam, type IdParams } from '@/server/admin/params';
import { giftBoostCredits } from '@/server/admin/plans';
import { adminRateLimit } from '@/server/admin/users';
import { route } from '@/server/http';
import { parseBody } from '@/server/validate';

/** D278: give a business or an organizer boost credits (notice + email). Audited. */
export const POST = route<IdParams>(async (req, ctx) => {
  const { admin } = await requireAdmin(req);
  const id = await uuidParam(ctx);
  const input = await parseBody(req, adminBoostGiftSchema);
  await adminRateLimit(admin.id);
  return NextResponse.json(await giftBoostCredits(admin.id, id, input), { status: 201 });
});
