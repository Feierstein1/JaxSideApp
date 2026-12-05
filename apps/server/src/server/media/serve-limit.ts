import { ipSubject } from '../client-ip';
import { ApiError } from '../http';

/**
 * Security review 2026-12-05: a cap on media downloads (photos, voice, videos, event, ad and
 * business pictures) per IP address. Signed links already stop strangers; this stops one
 * leaked link, or one client, from being replayed thousands of times a minute.
 *
 * Kept in this process's memory, not in Postgres: every picture on a screen is a request, and a
 * database write for each would cost more than it saves. There is one app server; a restart
 * only resets the counts. Scrolling a busy feed is around 100 a minute, well under the cap.
 */
export const MEDIA_PER_MINUTE = 600;
const WINDOW_MS = 60_000;
const MAX_TRACKED = 20_000;

const windows = new Map<string, { start: number; count: number }>();

export function assertMediaUnderLimit(req: Request, now = Date.now()): void {
  const key = ipSubject(req);
  let w = windows.get(key);
  if (!w || now - w.start >= WINDOW_MS) {
    if (!w && windows.size >= MAX_TRACKED) {
      // Drop finished windows; if every entry is still live, start over rather than grow.
      for (const [k, v] of windows) if (now - v.start >= WINDOW_MS) windows.delete(k);
      if (windows.size >= MAX_TRACKED) windows.clear();
    }
    w = { start: now, count: 0 };
    windows.set(key, w);
  }
  w.count++;
  if (w.count > MEDIA_PER_MINUTE) {
    const wait = Math.max(1, Math.ceil((w.start + WINDOW_MS - now) / 1000));
    throw new ApiError(429, 'RATE_LIMITED', 'Too many requests. Try again shortly.', {
      retryAfterSeconds: wait,
    });
  }
}

/** Tests: forget all counts. */
export function resetMediaLimit(): void {
  windows.clear();
}
