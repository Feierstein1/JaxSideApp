import type { z } from 'zod';
import type { placeEditSuggestSchema } from '@jax/shared';
import type { User } from '@/generated/prisma/client';
import { db } from '../db';
import { ApiError } from '../http';
import type { GeoPoint } from '../location/eligibility';
import { screenText } from '../moderation/screening';
import { normalizeName } from './osm';

/**
 * D276: "Suggest an edit" on a place. Someone standing at the place says what's wrong (name,
 * category, address, or the pin) and an admin approves it before anyone sees the change. One
 * open suggestion per person per place. The new pin is the server's own location reading,
 * never coordinates the app sends. The route has checked the account, limits and location.
 */
type Input = Omit<z.infer<typeof placeEditSuggestSchema>, 'reading'>;

export async function suggestPlaceEdit(
  user: Pick<User, 'id'>,
  placeId: string,
  here: GeoPoint,
  input: Input,
  now = new Date(),
) {
  const place = await db.businessPlace.findFirst({ where: { id: placeId, status: 'ACTIVE' } });
  if (!place) throw new ApiError(404, 'NOT_FOUND', 'Place not found');

  // Only what really differs from what's listed.
  const name = input.name && input.name !== place.name ? input.name : undefined;
  const category = input.category && input.category !== place.category ? input.category : undefined;
  const address = input.address && input.address !== place.address ? input.address : undefined;
  if (name !== undefined && !normalizeName(name)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Enter the place’s name');
  }
  if (name === undefined && category === undefined && address === undefined && !input.movePin) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'That’s what it already says. Change something first.');
  }
  // Names, addresses and notes go through text screening like posts (P5.4).
  for (const t of [name, address, input.note]) if (t) await screenText(t, 'edit', input);

  try {
    const row = await db.placeEditSuggestion.create({
      data: {
        placeId,
        userId: user.id,
        ...(name !== undefined ? { name } : {}),
        ...(category !== undefined ? { category } : {}),
        ...(address !== undefined ? { address } : {}),
        ...(input.movePin ? { latitude: here.latitude, longitude: here.longitude } : {}),
        ...(input.note ? { note: input.note } : {}),
        createdAt: now,
      },
    });
    return { id: row.id };
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') {
      throw new ApiError(
        409,
        'ALREADY_SUGGESTED',
        'You already have a suggestion for this place waiting for review.',
      );
    }
    throw e;
  }
}
