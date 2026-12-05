import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getEnv } from '../env';

/**
 * Private object storage for photos (§12, D13, D25). Only the server talks to it; the
 * bucket is never public and the app never gets a storage URL (P6.4). Swappable so
 * tests can use memory.
 */
export interface ObjectStore {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  /**
   * Streams an object, or one byte range of it, without holding it all in memory (security
   * review 2026-12-05: a video player asks for many ranges, and each used to load the whole
   * 25 MB file). Null when missing; 'unsatisfiable' (with the size) for a range past the end.
   */
  open(key: string, range?: ByteRange): Promise<ObjectRead | Unsatisfiable | null>;
  delete(key: string): Promise<void>;
}

/** `bytes=a-b` / `bytes=a-` (start, optional end) or `bytes=-n` (the last n bytes). */
export type ByteRange = { start: number; end?: number } | { suffix: number };

export interface ObjectRead {
  body: ReadableStream<Uint8Array>;
  /** The whole object's size. */
  size: number;
  /** First and last byte sent (inclusive). */
  start: number;
  end: number;
  partial: boolean;
}

export interface Unsatisfiable {
  unsatisfiable: true;
  size: number;
}

const rangeHeader = (r: ByteRange) =>
  'suffix' in r ? `bytes=-${r.suffix}` : `bytes=${r.start}-${r.end ?? ''}`;

/** "bytes 0-99/1234" → [0, 99, 1234]. */
function parseContentRange(v: string | undefined): [number, number, number] | null {
  const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(v ?? '');
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

class S3Store implements ObjectStore {
  private client: S3Client;
  private bucket: string;
  private ready: Promise<void> | null = null;

  constructor() {
    const env = getEnv();
    this.bucket = env.S3_BUCKET_MEDIA;
    this.client = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: true,
      credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
    });
  }

  /** Dev convenience: create the private bucket the first time it's needed. */
  private ensureBucket() {
    this.ready ??= this.client
      .send(new HeadBucketCommand({ Bucket: this.bucket }))
      .then(() => undefined)
      .catch(async () => {
        await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      });
    return this.ready;
  }

  async put(key: string, body: Buffer, contentType: string) {
    await this.ensureBucket();
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }),
    );
  }

  async get(key: string) {
    try {
      const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return r.Body ? Buffer.from(await r.Body.transformToByteArray()) : null;
    } catch {
      return null;
    }
  }

  async open(key: string, range?: ByteRange): Promise<ObjectRead | Unsatisfiable | null> {
    try {
      const r = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          ...(range ? { Range: rangeHeader(range) } : {}),
        }),
      );
      if (!r.Body) return null;
      const body = r.Body.transformToWebStream() as ReadableStream<Uint8Array>;
      const cr = parseContentRange(r.ContentRange);
      if (cr) return { body, start: cr[0], end: cr[1], size: cr[2], partial: true };
      const size = r.ContentLength ?? 0;
      return { body, start: 0, end: Math.max(0, size - 1), size, partial: false };
    } catch (err) {
      const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (range && (e.name === 'InvalidRange' || e.$metadata?.httpStatusCode === 416)) {
        const head = await this.client
          .send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }))
          .catch(() => null);
        return head ? { unsatisfiable: true, size: head.ContentLength ?? 0 } : null;
      }
      return null;
    }
  }

  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

export class MemoryStore implements ObjectStore {
  readonly objects = new Map<string, { body: Buffer; contentType: string }>();
  async put(key: string, body: Buffer, contentType: string) {
    this.objects.set(key, { body, contentType });
  }
  async get(key: string) {
    return this.objects.get(key)?.body ?? null;
  }
  /** Same range rules as S3 (RFC 9110). */
  async open(key: string, range?: ByteRange): Promise<ObjectRead | Unsatisfiable | null> {
    const o = this.objects.get(key);
    if (!o) return null;
    const size = o.body.length;
    let start = 0;
    let end = size - 1;
    if (range && 'suffix' in range) {
      if (range.suffix === 0) return { unsatisfiable: true, size };
      start = Math.max(0, size - range.suffix);
    } else if (range) {
      if (range.start >= size) return { unsatisfiable: true, size };
      start = range.start;
      end = Math.min(range.end ?? size - 1, size - 1);
    }
    const bytes = new Uint8Array(o.body.subarray(start, end + 1));
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes);
        c.close();
      },
    });
    return { body, size, start, end, partial: !!range };
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
}

let store: ObjectStore | null = null;
export function objectStore(): ObjectStore {
  store ??= new S3Store();
  return store;
}
/** Tests swap in a MemoryStore. */
export function setObjectStore(s: ObjectStore) {
  store = s;
}
