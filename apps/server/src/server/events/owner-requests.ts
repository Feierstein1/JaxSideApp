import type { User } from '@/generated/prisma/client';
import type { EVENT_REQUEST_KINDS } from '@jax/shared';
import { db } from '../db';
import { ApiError } from '../http';
import { adminDecideEvent } from './admin';

/*
 * D291: the people whose events JaxSide listed from public information can ask for them to be
 * taken down (answered within a day, and a removal cannot be refused) or to be taken over
 * (they then post it themselves as an organizer on the website; the listing comes down).
 */

type Input = {
  kind: (typeof EVENT_REQUEST_KINDS)[number];
  name: string;
  contactEmail: string;
  message?: string;
};

export async function createEventOwnerRequest(user: User, eventId: string, input: Input) {
  const event = await db.event.findFirst({
    where: { id: eventId, sourceName: { not: null }, status: { in: ['APPROVED', 'CANCELLED'] } },
    select: { id: true, title: true },
  });
  if (!event) throw new ApiError(404, 'NOT_FOUND', 'Event not found');
  try {
    await db.eventOwnerRequest.create({
      data: {
        eventId: event.id,
        eventTitle: event.title,
        userId: user.id,
        kind: input.kind === 'claim' ? 'CLAIM' : 'REMOVE',
        name: input.name,
        contactEmail: input.contactEmail,
        message: input.message ?? null,
      },
    });
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') {
      throw new ApiError(
        409,
        'ALREADY_ASKED',
        'You already asked about this event. We’ll be in touch.',
      );
    }
    throw e;
  }
  return { ok: true as const };
}

export async function listEventOwnerRequests() {
  const rows = await db.eventOwnerRequest.findMany({
    where: { status: 'OPEN' },
    orderBy: { createdAt: 'asc' },
    take: 200,
    include: { user: { select: { username: true } } },
  });
  return {
    total: await db.eventOwnerRequest.count({ where: { status: 'OPEN' } }),
    rows: rows.map((r) => ({
      id: r.id,
      eventId: r.eventId,
      eventTitle: r.eventTitle,
      kind: r.kind,
      name: r.name,
      contactEmail: r.contactEmail,
      message: r.message,
      from: r.user?.username ?? null,
      createdAt: r.createdAt,
    })),
  };
}

/** Decides a request; what the person typed (name, email, message) is wiped once it's decided. */
export async function decideEventOwnerRequest(
  adminId: string,
  id: string,
  decision: 'removeEvent' | 'done' | 'deny',
) {
  const row = await db.eventOwnerRequest.findFirst({ where: { id, status: 'OPEN' } });
  if (!row) throw new ApiError(409, 'ALREADY_DECIDED', 'Someone decided it first.');
  if (decision === 'removeEvent' && row.eventId) {
    const live = await db.event.findFirst({
      where: { id: row.eventId, status: { in: ['APPROVED', 'CANCELLED'] } },
      select: { id: true },
    });
    if (live) {
      await adminDecideEvent(adminId, row.eventId, {
        action: 'remove',
        reason: 'Taken down at the organizer’s request',
      });
    }
  }
  const r = await db.eventOwnerRequest.updateMany({
    where: { id, status: 'OPEN' },
    data: {
      status: decision === 'deny' ? 'DENIED' : 'DONE',
      decidedById: adminId,
      decidedAt: new Date(),
      name: null,
      contactEmail: null,
      message: null,
    },
  });
  if (r.count !== 1) throw new ApiError(409, 'ALREADY_DECIDED', 'Someone decided it first.');
}
