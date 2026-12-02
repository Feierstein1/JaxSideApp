import type { AdCard, AdContext, AdPoolResponse } from '@jax/shared';
import { api } from '@/api';
import { getFreshReading } from '@/location/device';
import { applyLayout } from './api';
import { pickFromPool } from './rotation';
import { recentlyShown } from './shown';

/**
 * D278 (stage 3): the area feed's and topics' ads come from a pool the phone loads once
 * (`POST /ads/pool`) and keeps for the server's `ttlSeconds`, then rotates itself (see
 * `rotation.ts`). Views are still reported in batches (`adSeen`). Place pages keep `POST /ads`.
 */

type PoolContext = Extract<AdContext, { kind: 'feed' | 'topic' }>;
interface Cached {
  ads: AdCard[];
  expires: number;
}

const pools = new Map<string, Cached>();
const loading = new Map<string, Promise<AdCard[]>>();
const keyOf = (c: PoolContext) => (c.kind === 'feed' ? 'feed' : `topic:${c.id}`);

/** Ad id → times shown today on this phone (for "paid first until seen enough"). */
let shows = new Map<string, number>();
let showsDay = new Date().toDateString();

export function countShow(adId: string) {
  const today = new Date().toDateString();
  if (today !== showsDay) {
    shows = new Map();
    showsDay = today;
  }
  shows.set(adId, (shows.get(adId) ?? 0) + 1);
}

/** The pool for a screen: the cached one while it lasts, else a new one (`force`: pull to refresh). */
export function loadPool(context: PoolContext, force = false): Promise<AdCard[]> {
  const key = keyOf(context);
  const have = pools.get(key);
  if (!force && have && have.expires > Date.now()) return Promise.resolve(have.ads);
  const running = loading.get(key);
  if (running) return running;
  const p = (async () => {
    const res = await api.post<AdPoolResponse>('/api/v1/ads/pool', {
      reading: await getFreshReading(),
      context,
    });
    if (res.layout) applyLayout(res.layout);
    pools.set(key, { ads: res.ads, expires: Date.now() + res.ttlSeconds * 1000 });
    return res.ads;
  })().finally(() => loading.delete(key));
  loading.set(key, p);
  return p;
}

/** Ads for `count` slots of a list that already shows `inList`. */
export async function adsFromPool(context: PoolContext, count: number, inList: AdCard[]) {
  const pool = await loadPool(context);
  const cooling = new Set(await recentlyShown());
  return pickFromPool(pool, count, { inList, shows, cooling });
}

/** Not interested: that business's ads leave every pool on this phone right away. */
export function dropBusinessOf(adId: string) {
  for (const [key, p] of pools) {
    const group = p.ads.find((a) => a.id === adId)?.group;
    pools.set(key, {
      ...p,
      ads: p.ads.filter((a) => a.id !== adId && (group === undefined || a.group !== group)),
    });
  }
}
