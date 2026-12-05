import { z } from 'zod';
import { route } from '@/server/http';
import { checkSignature, findServablePhoto } from '@/server/media/photos';
import { assertMediaUnderLimit } from '@/server/media/serve-limit';
import { objectStore, type ByteRange } from '@/server/media/store';

export const dynamic = 'force-dynamic';

const notFound = () => new Response('Not found', { status: 404 });

/** `bytes=a-b`, `bytes=a-` or `bytes=-n`; anything else (several ranges, junk) is ignored. */
function parseRange(header: string | null): ByteRange | undefined {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return undefined;
  if (!m[1]) return { suffix: Number(m[2]) };
  const start = Number(m[1]);
  if (m[2] && Number(m[2]) < start) return undefined;
  return m[2] ? { start, end: Number(m[2]) } : { start };
}

/**
 * P6.4: serves a photo, voice clip or video through a short-lived signed link (posts and
 * profiles carry the links; the storage bucket itself is private). Expired or forged links get
 * 403; removed, unattached-and-stale, or unknown photos 404. Security review 2026-12-05: the
 * file is streamed from storage (and byte ranges are read as ranges), and each IP has a cap.
 */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, ctx) => {
  assertMediaUnderLimit(req);
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return notFound();
  const q = new URL(req.url).searchParams;
  if (!checkSignature(id, q.get('exp'), q.get('sig'))) {
    return new Response('Link expired', { status: 403 });
  }
  const photo = await findServablePhoto(id);
  if (!photo) return notFound();
  // D75: audio players (iPhone especially) fetch voice clips and videos in byte ranges.
  const range = parseRange(req.headers.get('range'));
  const obj = await objectStore().open(photo.storageKey, range);
  if (!obj) return notFound();
  if ('unsatisfiable' in obj) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${obj.size}` } });
  }
  const headers: Record<string, string> = {
    'Content-Type': photo.mimeType,
    'Content-Length': String(obj.end - obj.start + 1),
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': 'inline',
    // Media is never a page: if a browser ever opened one as a document, nothing in it may run.
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Accept-Ranges': 'bytes',
  };
  if (obj.partial) headers['Content-Range'] = `bytes ${obj.start}-${obj.end}/${obj.size}`;
  return new Response(obj.body, { status: obj.partial ? 206 : 200, headers });
});
