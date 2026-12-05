/**
 * D195: shared with the owner website (see refused.ts); keep it self-contained.
 *
 * Reading MP4 / QuickTime files box by box (D75 voice, D102 video). Without a transcoder
 * the server checks uploads structurally and wipes metadata in place: boxes are zeroed and
 * renamed to `free` (which players skip), so sizes and offsets never move and the media
 * plays exactly as recorded.
 */

export interface Box {
  type: string;
  start: number;
  size: number;
  header: number;
}

export type Fail = (msg?: string) => Error;

export function boxes(buf: Buffer, start: number, end: number, bad: Fail): Box[] {
  const out: Box[] = [];
  let off = start;
  while (off < end) {
    if (off + 8 > end) throw bad();
    let size = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    let header = 8;
    if (size === 1) {
      if (off + 16 > end) throw bad();
      size = Number(buf.readBigUInt64BE(off + 8));
      header = 16;
    } else if (size === 0) {
      size = end - off; // runs to the end of its parent
    }
    if (size < header || off + size > end) throw bad();
    out.push({ type, start: off, size, header });
    off += size;
  }
  return out;
}

export const children = (buf: Buffer, b: Box, bad: Fail) =>
  boxes(buf, b.start + b.header, b.start + b.size, bad);
export const only = (list: Box[], type: string) => list.filter((b) => b.type === type);

/** Zeroes a box's contents and renames it `free`. */
export function blank(buf: Buffer, b: Box) {
  buf.write('free', b.start + 4, 'latin1');
  buf.fill(0, b.start + b.header, b.start + b.size);
}

/**
 * Metadata boxes (where a recorder puts a location or device name), plus padding boxes
 * (`free` / `skip` / `wide`): players skip padding, so before D295 any bytes could ride along
 * in it inside a "cleaned" file. All of them are zeroed.
 */
const METADATA = new Set(['udta', 'meta', 'uuid', 'free', 'skip', 'wide']);

/** Blanks the metadata and padding boxes in a list. */
export function scrubMetadata(buf: Buffer, list: Box[]) {
  for (const b of list) if (METADATA.has(b.type)) blank(buf, b);
}

/** Length in ms from the movie header (`mvhd`, version 0 or 1). */
export function durationMs(buf: Buffer, mvhd: Box, bad: Fail): number {
  const c = mvhd.start + mvhd.header;
  if (mvhd.size < mvhd.header + 32) throw bad();
  const version = buf[c];
  const [scale, dur] =
    version === 1
      ? [buf.readUInt32BE(c + 20), Number(buf.readBigUInt64BE(c + 24))]
      : [buf.readUInt32BE(c + 12), buf.readUInt32BE(c + 16)];
  if (!scale) throw bad();
  return Math.round((dur / scale) * 1000);
}

/** The handler type of a track (`soun` audio, `vide` video, `meta`/`mebx` metadata…). */
export function handler(buf: Buffer, trak: Box, bad: Fail): string {
  const mdia = only(children(buf, trak, bad), 'mdia')[0];
  const hdlr = mdia && only(children(buf, mdia, bad), 'hdlr')[0];
  if (!hdlr || hdlr.size < hdlr.header + 12) throw bad();
  return buf.toString('latin1', hdlr.start + hdlr.header + 8, hdlr.start + hdlr.header + 12);
}

/** A track's sample table (`moov/trak/mdia/minf/stbl`). */
function sampleTable(buf: Buffer, trak: Box, bad: Fail): Box[] | null {
  const mdia = only(children(buf, trak, bad), 'mdia')[0];
  const minf = mdia && only(children(buf, mdia, bad), 'minf')[0];
  const stbl = minf && only(children(buf, minf, bad), 'stbl')[0];
  return stbl ? children(buf, stbl, bad) : null;
}

/**
 * Zeroes every sample of a track in the media data, using its sample table: chunk offsets
 * (`stco`/`co64`), samples per chunk (`stsc`) and sample sizes (`stsz`). Used to remove
 * timed metadata tracks (e.g. an iPhone's), whose samples could carry location details.
 *
 * The counts in these tables come from the uploader, so the work must stay in step with the
 * file's size: every table must fit inside its own box, the chunk runs are walked once
 * (they're in ascending order, as the format requires), and fixed-size samples are zeroed
 * a chunk at a time. An earlier version looped over every run for every chunk, and one
 * crafted 25 MB upload could keep the server busy for close to an hour.
 */
export function zeroTrackSamples(buf: Buffer, trak: Box, bad: Fail) {
  const stbl = sampleTable(buf, trak, bad);
  if (!stbl) return;
  const stsz = only(stbl, 'stsz')[0];
  const stsc = only(stbl, 'stsc')[0];
  const stco = only(stbl, 'stco')[0] ?? only(stbl, 'co64')[0];
  if (!stsz || !stsc || !stco) return;
  const body = (b: Box) => b.start + b.header;
  const bodySize = (b: Box) => b.size - b.header;
  /** A table of `count` entries of `entry` bytes after `skip` bytes must fit in its box. */
  const fits = (b: Box, skip: number, count: number, entry: number) =>
    bodySize(b) >= skip && (bodySize(b) - skip) / entry >= count;

  // Chunk offsets.
  if (!fits(stco, 8, 0, 1)) throw bad();
  const co = body(stco);
  const chunkCount = buf.readUInt32BE(co + 4);
  const wide = stco.type === 'co64';
  if (!fits(stco, 8, chunkCount, wide ? 8 : 4)) throw bad();
  const offsetOf = (chunk: number) =>
    wide ? Number(buf.readBigUInt64BE(co + 8 + chunk * 8)) : buf.readUInt32BE(co + 8 + chunk * 4);

  // Sample sizes.
  if (!fits(stsz, 12, 0, 1)) throw bad();
  const sz = body(stsz);
  const fixed = buf.readUInt32BE(sz + 4);
  const sampleCount = buf.readUInt32BE(sz + 8);
  if (!fixed && !fits(stsz, 12, sampleCount, 4)) throw bad();
  const sizeOf = (i: number) => buf.readUInt32BE(sz + 12 + i * 4);

  // Samples per chunk: runs of chunks, each starting at `first` (1-based, ascending).
  if (!fits(stsc, 8, 0, 1)) throw bad();
  const sc = body(stsc);
  const runs = buf.readUInt32BE(sc + 4);
  if (!fits(stsc, 8, runs, 12)) throw bad();
  const runFirst = (i: number) => buf.readUInt32BE(sc + 8 + i * 12);
  const runSamples = (i: number) => buf.readUInt32BE(sc + 12 + i * 12);
  for (let i = 0; i < runs; i++) {
    if (runFirst(i) < 1 || (i > 0 && runFirst(i) <= runFirst(i - 1))) throw bad();
  }

  const zero = (from: number, to: number) => {
    const a = Math.max(0, from);
    const b = Math.min(buf.length, to);
    if (a < b) buf.fill(0, a, b);
  };
  let sample = 0;
  let run = -1; // the run the current chunk belongs to (none before the first run starts)
  for (let chunk = 1; chunk <= chunkCount && sample < sampleCount; chunk++) {
    while (run + 1 < runs && runFirst(run + 1) <= chunk) run++;
    const samples = run < 0 ? 0 : Math.min(runSamples(run), sampleCount - sample);
    if (!samples) continue;
    const pos = offsetOf(chunk - 1);
    if (fixed) {
      // One range for the whole chunk instead of one step per sample.
      zero(pos, pos + samples * fixed);
      sample += samples;
      continue;
    }
    let at = pos;
    for (let k = 0; k < samples; k++, sample++) {
      const len = sizeOf(sample);
      if (at >= 0 && at + len <= buf.length) buf.fill(0, at, at + len);
      at += len;
    }
  }
}

/** Width and height (pixels) from a track header (`tkhd`, fixed-point 16.16 at its end). */
export function trackSize(buf: Buffer, trak: Box, bad: Fail): { width: number; height: number } {
  const tkhd = only(children(buf, trak, bad), 'tkhd')[0];
  if (!tkhd || tkhd.size < tkhd.header + 84) return { width: 0, height: 0 };
  const end = tkhd.start + tkhd.size;
  return {
    width: Math.round(buf.readUInt32BE(end - 8) / 65536),
    height: Math.round(buf.readUInt32BE(end - 4) / 65536),
  };
}
