import { AD_PER_BUSINESS_IN_LIST, type AdCard } from '@jax/shared';

/**
 * D278 (stage 3): picking ads from the phone's pool for a list's slots. The server sends the
 * pool in order (boosted, then paid, then free; quieter ads first); the phone rotates it:
 *
 *  1. paid ads not cooling down, the ones shown least today first;
 *  2. paid ads still under `PAID_SHOWS` today, even while cooling down (owner: free ads come in
 *     only after the paid ones have been seen enough times);
 *  3. free ads not cooling down, shown least first;
 *  4. anything else, shown least first (D240: a slot is filled rather than left empty).
 *
 * Variety (D240) always holds: a business at most twice in a list, never twice in a row.
 */
export const PAID_SHOWS = 3;

export interface RotationState {
  /** Ads already in this list, in order. */
  inList: AdCard[];
  /** Ad id → times shown today on this phone. */
  shows: ReadonlyMap<string, number>;
  /** Ads still cooling down (shown within `ads.cooldownHours`). */
  cooling: ReadonlySet<string>;
}

const groupOf = (ad: AdCard) => ad.group ?? ad.id;

export function pickFromPool(pool: AdCard[], count: number, state: RotationState): AdCard[] {
  const list = [...state.inList];
  const out: AdCard[] = [];
  const used = new Set(list.map((a) => a.id));
  const shows = (ad: AdCard) => state.shows.get(ad.id) ?? 0;
  const rank = (ad: AdCard) => {
    const cool = state.cooling.has(ad.id);
    if (ad.paid) {
      if (!cool) return 0;
      if (shows(ad) < PAID_SHOWS) return 1;
      return 3;
    }
    return cool ? 3 : 2;
  };
  // The pool's own order breaks ties (boosted and quieter ads first).
  const order = pool.map((ad, i) => ({ ad, i }));
  for (let n = 0; n < count; n++) {
    const perGroup = new Map<string, number>();
    for (const a of list) perGroup.set(groupOf(a), (perGroup.get(groupOf(a)) ?? 0) + 1);
    const last = list.length ? groupOf(list[list.length - 1]!) : null;
    const ok = order.filter(
      ({ ad }) =>
        !used.has(ad.id) &&
        groupOf(ad) !== last &&
        (perGroup.get(groupOf(ad)) ?? 0) < AD_PER_BUSINESS_IN_LIST,
    );
    if (!ok.length) break;
    ok.sort((x, y) => rank(x.ad) - rank(y.ad) || shows(x.ad) - shows(y.ad) || x.i - y.i);
    const pick = ok[0]!.ad;
    out.push(pick);
    list.push(pick);
    used.add(pick.id);
  }
  return out;
}
