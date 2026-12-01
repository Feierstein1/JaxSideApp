import { NextResponse } from 'next/server';
import { placeEditSuggestSchema } from '@jax/shared';
import { requireUser } from '@/server/auth/require-actor';
import { activePlacePoint, idFrom, type IdCtx } from '@/server/discussions/handlers';
import { voterAllowed } from '@/server/directory/place-changes';
import { suggestPlaceEdit } from '@/server/directory/place-edits';
import { route } from '@/server/http';
import { assertLocationEligible } from '@/server/location/eligibility';
import { enforce } from '@/server/rate-limit';
import { parseBody } from '@/server/validate';

/**
 * D276: suggest an edit to a place (name, category, address, or the pin where you stand). You
 * must be within the place radius, like "Closed or doesn't exist?"; an admin approves it.
 */
export const POST = route<IdCtx>(async (req, ctx) => {
  const { user } = await requireUser(req, { requireVerifiedEmail: true });
  const placeId = await idFrom(ctx);
  const { reading, ...input } = await parseBody(req, placeEditSuggestSchema);
  await enforce([
    {
      key: `place-edit:user:${user.id}`,
      limitKey: 'rateLimit.placeEdit.perDay',
      windowSeconds: 86_400,
    },
  ]);
  await voterAllowed(user);
  const here = await assertLocationEligible({ kind: 'user', user }, reading, 'directory.verify', {
    kind: 'business',
    point: await activePlacePoint(placeId),
  });
  return NextResponse.json(await suggestPlaceEdit(user, placeId, here, input), { status: 201 });
});
