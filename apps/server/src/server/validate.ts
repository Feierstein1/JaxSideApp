import type { z } from 'zod';
import { ApiError } from './http';
import { withReviewReading } from './review';

/** The limit is in characters (as it always was); 16 K characters are at most 64 KB of UTF-8. */
const MAX_BODY_CHARS = 16 * 1024;
const MAX_BODY_READ_BYTES = MAX_BODY_CHARS * 4;

const tooLarge = () => new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');

/**
 * Security review 2026-12-05: reads the body but stops once it is clearly too large, instead of
 * taking everything the proxy lets through (30 MB) into memory first.
 */
async function readText(req: Request): Promise<string> {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_READ_BYTES) throw tooLarge();
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BODY_READ_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks)); // like req.text(): UTF-8, BOM dropped
}

/**
 * Reads and validates a JSON body against a strict schema (§17).
 * Error details list field paths and messages only, never the submitted values.
 */
export async function parseBody<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  const text = await readText(req);
  if (text.length > MAX_BODY_CHARS) throw tooLarge();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(400, 'INVALID_JSON', 'Request body must be valid JSON');
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'Some fields are invalid',
      result.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.code === 'unrecognized_keys' ? 'Unexpected field' : i.message,
        ...(i.code === 'unrecognized_keys' ? { fields: i.keys } : {}),
      })),
    );
  }
  // D268: a review account's reading becomes the review point (after sign-in, which every
  // location route does before reading the body).
  return withReviewReading(req, result.data);
}
