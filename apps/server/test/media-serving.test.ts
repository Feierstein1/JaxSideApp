import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { GET as photoGET } from '@/app/api/v1/photos/[id]/route';
import { ApiError } from '@/server/http';
import { MEDIA_PER_MINUTE, resetMediaLimit } from '@/server/media/serve-limit';
import { MemoryStore, type ByteRange } from '@/server/media/store';
import { parseBody } from '@/server/validate';
import type { AnyHandler as H } from './route-call';

// Security review 2026-12-05: media is streamed by range, capped per IP, and JSON bodies stop
// being read once they're too large.

describe('streaming media by byte range', () => {
  const store = new MemoryStore();
  const bytes = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));
  beforeEach(() => store.put('k', bytes, 'video/mp4'));

  async function read(range?: ByteRange) {
    const r = await store.open('k', range);
    if (!r || 'unsatisfiable' in r) return r;
    return { ...r, data: Buffer.from(await new Response(r.body).arrayBuffer()) };
  }

  it('serves the whole file, a range, an open-ended range and the last n bytes', async () => {
    expect(await read()).toMatchObject({ start: 0, end: 999, size: 1000, partial: false });
    const mid = await read({ start: 100, end: 199 });
    expect(mid).toMatchObject({ start: 100, end: 199, partial: true });
    expect((mid as { data: Buffer }).data.equals(bytes.subarray(100, 200))).toBe(true);
    expect(await read({ start: 990 })).toMatchObject({ start: 990, end: 999 });
    expect(await read({ start: 900, end: 5000 })).toMatchObject({ start: 900, end: 999 });
    expect(await read({ suffix: 10 })).toMatchObject({ start: 990, end: 999 });
    expect(await read({ suffix: 5000 })).toMatchObject({ start: 0, end: 999 });
  });

  it('a range past the end is unsatisfiable; a missing object is null', async () => {
    expect(await read({ start: 1000 })).toEqual({ unsatisfiable: true, size: 1000 });
    expect(await store.open('nope')).toBeNull();
  });
});

describe('media download cap per IP', () => {
  beforeEach(() => resetMediaLimit());

  // 🔒 One client replaying links is slowed down before any storage read.
  it(`allows ${MEDIA_PER_MINUTE} requests a minute, then 429 with Retry-After`, async () => {
    const get = () =>
      (photoGET as H)(new Request('http://localhost/api/v1/photos/not-a-uuid'), {
        params: Promise.resolve({ id: 'not-a-uuid' }),
      } as never);
    for (let i = 0; i < MEDIA_PER_MINUTE; i++) expect((await get()).status).toBe(404);
    const over = await get();
    expect(over.status).toBe(429);
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

describe('JSON body size', () => {
  const schema = z.strictObject({ text: z.string() });
  const req = (body: string, headers: Record<string, string> = {}) =>
    new Request('http://localhost/x', { method: 'POST', body, headers });

  it('accepts 16 K characters, even when they take more than 16 KB', async () => {
    const text = '🙂'.repeat(4_000); // 8,000 characters, 16,000 bytes
    await expect(parseBody(req(JSON.stringify({ text })), schema)).resolves.toEqual({ text });
  });

  // 🔒 A huge body is refused without being read into memory first.
  it('refuses a large body by its declared length and by what actually arrives', async () => {
    const big = JSON.stringify({ text: 'x'.repeat(200_000) });
    for (const r of [req(big, { 'content-length': String(big.length) }), req(big)]) {
      const err = await parseBody(r, schema).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect(err).toMatchObject({ status: 413, code: 'PAYLOAD_TOO_LARGE' });
    }
    const justOver = JSON.stringify({ text: 'x'.repeat(16 * 1024) });
    await expect(parseBody(req(justOver), schema)).rejects.toMatchObject({ status: 413 });
  });
});
