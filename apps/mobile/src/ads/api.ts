import { AppState } from 'react-native';
import { CONFIG_DEFAULTS, type AdContext, type AdLayout, type AdsResponse } from '@jax/shared';
import { api } from '@/api';
import { getFreshReading } from '@/location/device';
import { countShow, dropBusinessOf } from './pool';
import { markShown, recentlyShown, setCooldownHours } from './shown';

/**
 * D206 / B3.6: ads in the feeds. The server picks the ads; the phone asks for as many as the
 * page has slots, places them, and reports which were seen (half on screen for a second).
 */

/** The admin's spacing, from the last answer (defaults until the first one). */
let layout: AdLayout = {
  first: CONFIG_DEFAULTS['ads.firstSlot'],
  every: CONFIG_DEFAULTS['ads.every'],
  cooldownHours: CONFIG_DEFAULTS['ads.cooldownHours'],
};
export const adLayout = () => layout;

/** The admin's spacing and cooldown, from any ad answer. */
export function applyLayout(next: AdLayout) {
  layout = next;
  setCooldownHours(next.cooldownHours);
}

/**
 * `inList`: the ads already in this list, in order (D240: the server keeps one large ad per
 * list, and a business at most twice and never twice in a row).
 */
export async function fetchAds(
  context: AdContext,
  count: number,
  inList: string[] = [],
  /** D265: extra ads for the end of a business's own place page (the server decides). */
  extra = 0,
) {
  const reading = await getFreshReading();
  const res = await api.post<AdsResponse>('/api/v1/ads', {
    reading,
    context,
    count,
    ...(extra ? { extra } : {}),
    seen: await recentlyShown(),
    ...(inList.length ? { inList: inList.slice(-60) } : {}),
  });
  if (res.layout) applyLayout(res.layout);
  return { ads: res.ads, showcase: res.showcase === true };
}

/** D216: the link button was used (after "You're leaving JaxSide"); never bothers anyone. */
export function adLinkTapped(adId: string) {
  return api.post(`/api/v1/ads/${adId}/tap`, {}).catch(() => undefined);
}

export async function setAdInterest(adId: string, choice: 'INTERESTED' | 'NOT_INTERESTED' | null) {
  const res = await api.post<{ choice: typeof choice }>(`/api/v1/ads/${adId}/interest`, { choice });
  // D278: the pool on this phone stops showing that business at once.
  if (choice === 'NOT_INTERESTED') dropBusinessOf(adId);
  return res;
}

// ── Views: collected and sent in batches (D278: every 30 seconds, and when the app goes away) ──

const BATCH_MS = 30_000;

const VIEWS_MAX = 50;
let pending = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;

async function flush() {
  timer = null;
  if (!pending.size) return;
  const adIds = [...pending].slice(0, VIEWS_MAX);
  pending = new Set([...pending].slice(VIEWS_MAX));
  // A lost batch only means a few uncounted views; never bother the person about it.
  await api.post('/api/v1/ads/views', { adIds }).catch(() => undefined);
  if (pending.size) timer = setTimeout(() => void flush(), BATCH_MS);
}

/** An ad was on screen (half of it, for a second): count it and start its cooldown. */
export function adSeen(adId: string) {
  markShown(adId);
  countShow(adId);
  pending.add(adId);
  timer ??= setTimeout(() => void flush(), BATCH_MS);
}

AppState.addEventListener('change', (s) => {
  if (s !== 'active') void flush();
});
