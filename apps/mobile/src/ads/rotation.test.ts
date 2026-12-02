import type { AdCard } from '@jax/shared';
import { describe, expect, it } from 'vitest';
import { PAID_SHOWS, pickFromPool } from './rotation';

// D278 stage 3: the phone rotates its pool: paid first, free once the paid ones were seen enough.

const card = (id: string, group: string, paid: boolean) => ({ id, group, paid }) as AdCard;
const P1 = card('p1', 'a', true);
const P2 = card('p2', 'b', true);
const F1 = card('f1', 'c', false);
const F2 = card('f2', 'd', false);
const pool = [P1, P2, F1, F2];
const none = { inList: [], shows: new Map<string, number>(), cooling: new Set<string>() };
const ids = (ads: AdCard[]) => ads.map((a) => a.id);

describe('rotating the ad pool (D278)', () => {
  it('fills slots with paid ads before free ones', () => {
    expect(ids(pickFromPool(pool, 3, none))).toEqual(['p1', 'p2', 'f1']);
  });

  it('keeps showing paid ads until each was seen enough today, even while cooling down', () => {
    const cooling = new Set(['p1', 'p2']);
    const under = new Map([['p1', 1], ['p2', PAID_SHOWS - 1]]);
    expect(ids(pickFromPool(pool, 2, { ...none, cooling, shows: under }))).toEqual(['p1', 'p2']);
    const enough = new Map([['p1', PAID_SHOWS], ['p2', PAID_SHOWS]]);
    expect(ids(pickFromPool(pool, 2, { ...none, cooling, shows: enough }))).toEqual(['f1', 'f2']);
  });

  it('shows the least-seen first within a kind', () => {
    const shows = new Map([['p1', 5]]);
    expect(ids(pickFromPool(pool, 1, { ...none, shows }))).toEqual(['p2']);
  });

  it('a business at most twice per list and never twice in a row (D240)', () => {
    const same = [card('a1', 'x', true), card('a2', 'x', true), card('a3', 'x', true), F1];
    expect(ids(pickFromPool(same, 4, none))).toEqual(['a1', 'f1', 'a2']);
    // Continues a list: the last ad's business doesn't go next.
    expect(ids(pickFromPool(pool, 1, { ...none, inList: [P1] }))).toEqual(['p2']);
  });

  it('fills a slot with a cooling ad rather than leave it empty, never one already in the list', () => {
    const cooling = new Set(['p1', 'p2', 'f1', 'f2']);
    const shows = new Map([['p1', 9], ['p2', 9], ['f1', 1], ['f2', 2]]);
    expect(ids(pickFromPool(pool, 1, { ...none, cooling, shows, inList: [F2] }))).toEqual(['f1']);
  });
});
