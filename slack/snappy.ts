/**
 * Raw Snappy block decompression — port of Zig `src/slack/desktop/snappy.zig`.
 * LevelDB table blocks use this.
 */
const MAX_OUTPUT = 64 * 1024 * 1024;

function varint(src: Uint8Array, pos: { i: number }): number {
  let result = 0;
  let shift = 0;
  while (pos.i < src.length) {
    const b = src[pos.i++]!;
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return result >>> 0;
    if (shift >= 28) throw new Error("corrupt");
    shift += 7;
  }
  throw new Error("corrupt");
}

/** Decompress a Snappy block; throws on corrupt input. */
export function snappyDecompress(src: Uint8Array): Uint8Array {
  const pos = { i: 0 };
  const outLen = varint(src, pos);
  if (outLen > MAX_OUTPUT) throw new Error("corrupt");
  const out = new Uint8Array(outLen);
  let o = 0;
  while (pos.i < src.length) {
    const tag = src[pos.i++]!;
    const kind = tag & 3;
    if (kind === 0) {
      let len = tag >> 2;
      if (len >= 60) {
        const extra = len - 59;
        if (pos.i + extra > src.length) throw new Error("corrupt");
        len = 0;
        for (let i = 0; i < extra; i++) len |= src[pos.i++]! << (8 * i);
      }
      len += 1;
      if (pos.i + len > src.length || o + len > out.length) throw new Error("corrupt");
      out.set(src.subarray(pos.i, pos.i + len), o);
      pos.i += len;
      o += len;
    } else {
      let len: number;
      let offset: number;
      if (kind === 1) {
        if (pos.i + 1 > src.length) throw new Error("corrupt");
        len = 4 + ((tag >> 2) & 7);
        offset = ((tag >> 5) << 8) | src[pos.i++]!;
      } else if (kind === 2) {
        if (pos.i + 2 > src.length) throw new Error("corrupt");
        len = 1 + (tag >> 2);
        offset = src[pos.i]! | (src[pos.i + 1]! << 8);
        pos.i += 2;
      } else {
        if (pos.i + 4 > src.length) throw new Error("corrupt");
        len = 1 + (tag >> 2);
        offset =
          src[pos.i]! |
          (src[pos.i + 1]! << 8) |
          (src[pos.i + 2]! << 16) |
          (src[pos.i + 3]! << 24);
        pos.i += 4;
      }
      if (offset === 0 || offset > o || o + len > out.length) throw new Error("corrupt");
      for (let i = 0; i < len; i++) out[o + i] = out[o + i - offset]!;
      o += len;
    }
  }
  if (o !== out.length) throw new Error("corrupt");
  return out;
}
