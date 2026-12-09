// src/lib/whatsapp/webmToOgg.ts
//
// Rewrites an Opus recording from WebM (what Chrome and Edge record) into Ogg
// Opus (what WhatsApp accepts and plays as a voice note). The sound is not
// re-encoded: the same Opus packets are moved from Matroska blocks into Ogg
// pages (RFC 7845).

// ─── WebM (Matroska / EBML) reading ─────────────────────────────────────────
const ID = {
  Segment: 0x18538067,
  Cluster: 0x1f43b675,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  Audio: 0xe1,
  BlockGroup: 0xa0,
  TrackNumber: 0xd7,
  CodecID: 0x86,
  CodecPrivate: 0x63a2,
  Channels: 0x9f,
  SimpleBlock: 0xa3,
  Block: 0xa1,
};
const MASTERS = new Set([ID.Segment, ID.Cluster, ID.Tracks, ID.TrackEntry, ID.Audio, ID.BlockGroup]);

/** EBML variable-length integer at `pos`: its value (marker removed, or kept for an id) and length. */
function vint(buf: Buffer, pos: number, keepMarker: boolean): { value: number; length: number; unknown: boolean } {
  const first = buf[pos];
  if (first === undefined) throw new Error("truncated");
  let length = 1;
  while (length <= 8 && !(first & (0x80 >> (length - 1)))) length++;
  if (length > 8) throw new Error("bad vint");
  if (pos + length > buf.length) throw new Error("truncated");
  let value = keepMarker ? first : first & (0xff >> length);
  let allOnes = value === (0xff >> length);
  for (let i = 1; i < length; i++) {
    value = value * 256 + buf[pos + i];
    if (buf[pos + i] !== 0xff) allOnes = false;
  }
  return { value, length, unknown: !keepMarker && allOnes };
}

type Track = { number: number; codec: string; codecPrivate: Buffer | null; channels: number };

function readWebm(buf: Buffer): { head: Buffer | null; channels: number; packets: Buffer[] } {
  const tracks: Track[] = [];
  let current: Track | null = null;
  const blocks: { track: number; data: Buffer }[] = [];

  let pos = 0;
  while (pos < buf.length) {
    let id, size;
    try {
      id = vint(buf, pos, true);
      size = vint(buf, pos + id.length, false);
    } catch {
      break; // a recording cut short: keep what was read
    }
    const start = pos + id.length + size.length;
    if (MASTERS.has(id.value)) {
      if (id.value === ID.TrackEntry) {
        current = { number: 0, codec: "", codecPrivate: null, channels: 1 };
        tracks.push(current);
      }
      pos = start; // read the children in place, whatever the (often unknown) size
      continue;
    }
    if (size.unknown) throw new Error("unknown size on a leaf element");
    const end = Math.min(start + size.value, buf.length);
    const body = buf.subarray(start, end);
    if (id.value === ID.TrackNumber && current) current.number = body.readUIntBE(0, Math.min(body.length, 6));
    else if (id.value === ID.CodecID && current) current.codec = body.toString("latin1").replace(/\0+$/, "");
    else if (id.value === ID.CodecPrivate && current) current.codecPrivate = Buffer.from(body);
    else if (id.value === ID.Channels && current) current.channels = body.readUIntBE(0, Math.min(body.length, 6)) || 1;
    else if (id.value === ID.SimpleBlock || id.value === ID.Block) {
      const track = vint(body, 0, false);
      const flags = body[track.length + 2];
      if (flags & 0x06) throw new Error("laced blocks are not supported");
      blocks.push({ track: track.value, data: Buffer.from(body.subarray(track.length + 3)) });
    }
    pos = end;
  }

  const opus = tracks.find((t) => t.codec === "A_OPUS");
  if (!opus) throw new Error("no Opus track");
  const packets = blocks.filter((b) => b.track === opus.number && b.data.length > 0).map((b) => b.data);
  if (!packets.length) throw new Error("no audio");
  const head = opus.codecPrivate && opus.codecPrivate.subarray(0, 8).toString("latin1") === "OpusHead" ? opus.codecPrivate : null;
  return { head, channels: opus.channels, packets };
}

// ─── Opus packet duration (RFC 6716 §3.1) ───────────────────────────────────
/** Samples (at 48 kHz) in one Opus packet. */
export function opusPacketSamples(packet: Buffer): number {
  const toc = packet[0];
  const config = toc >> 3;
  const frame =
    config < 12 ? [480, 960, 1920, 2880][config & 3] :
    config < 16 ? [480, 960][config & 1] :
    [120, 240, 480, 960][config & 3];
  const code = toc & 3;
  const frames = code === 0 ? 1 : code === 3 ? (packet[1] ?? 0) & 0x3f : 2;
  return frame * frames;
}

// ─── Ogg writing ────────────────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

function oggCrc(data: Buffer): number {
  let crc = 0;
  for (const b of data) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) & 0xff) ^ b]) >>> 0;
  return crc;
}

function lacing(length: number): number[] {
  const out: number[] = [];
  let left = length;
  while (left >= 255) { out.push(255); left -= 255; }
  out.push(left);
  return out;
}

function page(packets: Buffer[], granule: bigint, serial: number, seq: number, flags: number): Buffer {
  const segs = packets.flatMap((p) => lacing(p.length));
  const header = Buffer.alloc(27 + segs.length);
  header.write("OggS", 0, "latin1");
  header[4] = 0;
  header[5] = flags;
  header.writeBigInt64LE(granule, 6);
  header.writeUInt32LE(serial, 14);
  header.writeUInt32LE(seq, 18);
  header.writeUInt32LE(0, 22);
  header[26] = segs.length;
  segs.forEach((v, i) => (header[27 + i] = v));
  const out = Buffer.concat([header, ...packets]);
  out.writeUInt32LE(oggCrc(out), 22);
  return out;
}

function opusHead(channels: number): Buffer {
  const b = Buffer.alloc(19);
  b.write("OpusHead", 0, "latin1");
  b[8] = 1;
  b[9] = channels;
  b.writeUInt16LE(312, 10); // usual encoder delay
  b.writeUInt32LE(48000, 12);
  b.writeInt16LE(0, 16);
  b[18] = 0;
  return b;
}

function opusTags(): Buffer {
  const vendor = Buffer.from("AssurPilot", "latin1");
  const b = Buffer.alloc(8 + 4 + vendor.length + 4);
  b.write("OpusTags", 0, "latin1");
  b.writeUInt32LE(vendor.length, 8);
  vendor.copy(b, 12);
  b.writeUInt32LE(0, 12 + vendor.length);
  return b;
}

/** WebM with an Opus track -> Ogg Opus file. Throws when the input is not that. */
export function webmOpusToOgg(webm: Buffer): Buffer {
  const { head, channels, packets } = readWebm(webm);
  const serial = (Math.random() * 0xffffffff) >>> 0;
  const pages: Buffer[] = [
    page([head ?? opusHead(channels)], 0n, serial, 0, 0x02),
    page([opusTags()], 0n, serial, 1, 0),
  ];
  let seq = 2;
  let granule = 0n;
  let batch: Buffer[] = [];
  let segs = 0;
  let bytes = 0;
  const flush = (last: boolean) => {
    pages.push(page(batch, granule, serial, seq++, last ? 0x04 : 0));
    batch = [];
    segs = 0;
    bytes = 0;
  };
  packets.forEach((p, i) => {
    const n = lacing(p.length).length;
    if (batch.length && (segs + n > 255 || bytes + p.length > 8000)) flush(false);
    batch.push(p);
    segs += n;
    bytes += p.length;
    granule += BigInt(opusPacketSamples(p));
    if (i === packets.length - 1) flush(true);
  });
  return Buffer.concat(pages);
}
