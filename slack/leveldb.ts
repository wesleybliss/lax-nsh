/**
 * Minimal read-only LevelDB reader — port of Zig `src/slack/desktop/leveldb.zig`.
 * Finds the newest value whose key ends with a suffix (Chromium Local Storage).
 */
import { snappyDecompress } from "./snappy";

const TABLE_MAGIC = 0xdb4775248b80fb57n;
const FOOTER_LEN = 48;
const LOG_BLOCK = 32768;
const LOG_HEADER = 7;

type Kind = 0 | 1; // deletion | value

type Entry = { key: Uint8Array; value: Uint8Array; seq: number };

export class LevelDbScanner {
  best: Entry | null = null;
  bestDeletedSeq = 0;

  constructor(private suffix: string) {}

  take(): Entry | null {
    const e = this.best;
    this.best = null;
    if (!e) return null;
    if (this.bestDeletedSeq > e.seq) return null;
    return e;
  }

  private endsWithSuffix(key: Uint8Array): boolean {
    const s = this.suffix;
    if (key.length < s.length) return false;
    for (let i = 0; i < s.length; i++) {
      if (key[key.length - s.length + i] !== s.charCodeAt(i)) return false;
    }
    return true;
  }

  offer(key: Uint8Array, seq: number, kind: Kind, value: Uint8Array) {
    if (!this.endsWithSuffix(key)) return;
    if (kind === 0) {
      this.bestDeletedSeq = Math.max(this.bestDeletedSeq, seq);
      return;
    }
    if (this.best && this.best.seq >= seq) return;
    this.best = {
      key: key.slice(),
      value: value.slice(),
      seq,
    };
  }

  offerInternal(internalKey: Uint8Array, value: Uint8Array) {
    if (internalKey.length < 8) throw new Error("corrupt");
    const split = internalKey.length - 8;
    let tag = 0n;
    for (let i = 0; i < 8; i++) tag |= BigInt(internalKey[split + i]!) << BigInt(8 * i);
    const seq = Number(tag >> 8n);
    const kind = Number(tag & 0xffn) as Kind;
    this.offer(internalKey.subarray(0, split), seq, kind, value);
  }
}

function varint(data: Uint8Array, pos: { i: number }): number {
  let result = 0n;
  let shift = 0n;
  while (pos.i < data.length && shift < 64n) {
    const b = data[pos.i++]!;
    result |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) return Number(result);
    shift += 7n;
  }
  throw new Error("corrupt");
}

function take(data: Uint8Array, pos: { i: number }, n: number): Uint8Array {
  if (n > data.length - pos.i) throw new Error("corrupt");
  const out = data.subarray(pos.i, pos.i + n);
  pos.i += n;
  return out;
}

function readHandle(data: Uint8Array, pos: { i: number }): { offset: number; size: number } {
  return { offset: varint(data, pos), size: varint(data, pos) };
}

function readU64LE(buf: Uint8Array, off: number): bigint {
  let v = 0n;
  for (let i = 0; i < 8; i++) v |= BigInt(buf[off + i]!) << BigInt(8 * i);
  return v;
}

function readU32LE(buf: Uint8Array, off: number): number {
  return (
    buf[off]! |
    (buf[off + 1]! << 8) |
    (buf[off + 2]! << 16) |
    (buf[off + 3]! << 24)
  ) >>> 0;
}

function readU16LE(buf: Uint8Array, off: number): number {
  return buf[off]! | (buf[off + 1]! << 8);
}

function readBlock(file: Uint8Array, h: { offset: number; size: number }): Uint8Array {
  if (h.offset > file.length || h.size > file.length - h.offset) throw new Error("corrupt");
  const off = h.offset;
  const size = h.size;
  if (off + size + 5 > file.length) throw new Error("corrupt");
  const raw = file.subarray(off, off + size);
  const type = file[off + size]!;
  if (type === 0) return raw;
  if (type === 1) return snappyDecompress(raw);
  throw new Error("corrupt");
}

class BlockIter {
  data: Uint8Array;
  pos = 0;
  key: number[] = [];

  constructor(block: Uint8Array) {
    if (block.length < 4) throw new Error("corrupt");
    const restarts = readU32LE(block, block.length - 4);
    const tail = 4 + 4 * restarts;
    if (tail > block.length) throw new Error("corrupt");
    this.data = block.subarray(0, block.length - tail);
  }

  next(): { key: Uint8Array; value: Uint8Array } | null {
    if (this.pos >= this.data.length) return null;
    const p = { i: this.pos };
    const shared = varint(this.data, p);
    const nonShared = varint(this.data, p);
    const valueLen = varint(this.data, p);
    if (shared > this.key.length) throw new Error("corrupt");
    const delta = take(this.data, p, nonShared);
    const value = take(this.data, p, valueLen);
    this.key.length = shared;
    for (let i = 0; i < delta.length; i++) this.key.push(delta[i]!);
    this.pos = p.i;
    return { key: Uint8Array.from(this.key), value };
  }
}

export function scanTable(s: LevelDbScanner, file: Uint8Array): void {
  if (file.length < FOOTER_LEN) throw new Error("corrupt");
  const footer = file.subarray(file.length - FOOTER_LEN);
  if (readU64LE(footer, 40) !== TABLE_MAGIC) throw new Error("corrupt");
  const fp = { i: 0 };
  readHandle(footer, fp); // metaindex
  const indexHandle = readHandle(footer, fp);
  const index = new BlockIter(readBlock(file, indexHandle));
  let entry = index.next();
  while (entry) {
    const hp = { i: 0 };
    const h = readHandle(entry.value, hp);
    const it = new BlockIter(readBlock(file, h));
    let kv = it.next();
    while (kv) {
      s.offerInternal(kv.key, kv.value);
      kv = it.next();
    }
    entry = index.next();
  }
}

function scanBatch(s: LevelDbScanner, data: Uint8Array): void {
  if (data.length < 12) throw new Error("corrupt");
  let seq = Number(readU64LE(data, 0));
  const count = readU32LE(data, 8);
  const pos = { i: 12 };
  for (let n = 0; n < count; n++) {
    if (pos.i >= data.length) throw new Error("corrupt");
    const kind = data[pos.i++]! as Kind;
    const key = take(data, pos, varint(data, pos));
    const value = kind === 1 ? take(data, pos, varint(data, pos)) : new Uint8Array(0);
    s.offer(key, seq, kind, value);
    seq += 1;
  }
}

export function scanLog(s: LevelDbScanner, file: Uint8Array): void {
  let batch: number[] = [];
  let pos = 0;
  while (pos < file.length) {
    const blockLeft = LOG_BLOCK - (pos % LOG_BLOCK);
    if (blockLeft < LOG_HEADER) {
      pos += blockLeft;
      continue;
    }
    if (pos + LOG_HEADER > file.length) break;
    const len = readU16LE(file, pos + 4);
    const kind = file[pos + 6]!;
    if (kind === 0 && len === 0) {
      pos += blockLeft;
      continue;
    }
    pos += LOG_HEADER;
    if (len > blockLeft - LOG_HEADER || pos + len > file.length) break;
    const frag = file.subarray(pos, pos + len);
    pos += len;
    switch (kind) {
      case 1:
        batch = [];
        scanBatch(s, frag);
        break;
      case 2:
        batch = Array.from(frag);
        break;
      case 3:
        for (let i = 0; i < frag.length; i++) batch.push(frag[i]!);
        break;
      case 4:
        for (let i = 0; i < frag.length; i++) batch.push(frag[i]!);
        scanBatch(s, Uint8Array.from(batch));
        batch = [];
        break;
      default:
        throw new Error("corrupt");
    }
  }
}

/** Chromium Local Storage values: 0 = UTF-16LE, 1 = Latin-1 — Zig `decodeLocalStorageValue`. */
export function decodeLocalStorageValue(raw: Uint8Array): string {
  if (raw.length === 0) throw new Error("format changed");
  if (raw[0] === 1) {
    const bytes: number[] = [];
    for (let i = 1; i < raw.length; i++) {
      const b = raw[i]!;
      if (b < 0x80) bytes.push(b);
      else {
        bytes.push(0xc0 | (b >> 6));
        bytes.push(0x80 | (b & 0x3f));
      }
    }
    return new TextDecoder().decode(Uint8Array.from(bytes));
  }
  if (raw[0] === 0) {
    if ((raw.length - 1) % 2 !== 0) throw new Error("format changed");
    return new TextDecoder("utf-16le").decode(raw.subarray(1));
  }
  throw new Error("format changed");
}
