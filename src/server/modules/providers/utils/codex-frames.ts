interface Frame {
  opcode: number;
  payload: Buffer;
}
const limit = 64 * 1024 * 1024;
function applyMask(bytes: Buffer, key: Buffer) {
  for (let i = 0; i < bytes.length; i++) bytes[i] ^= key[i % 4];
}
export function encodeFrame(opcode: number, payload: Buffer, key?: Buffer) {
  const length = payload.length;
  const extra = length <= 125 ? 0 : length <= 65535 ? 2 : 8;
  const offset = 2 + extra + (key ? 4 : 0);
  const wire = Buffer.alloc(offset + length);
  wire[0] = 128 | opcode;
  wire[1] = (key ? 128 : 0) | (extra === 0 ? length : extra === 2 ? 126 : 127);
  if (extra === 2) wire.writeUInt16BE(length, 2);
  if (extra === 8) wire.writeBigUInt64BE(BigInt(length), 2);
  payload.copy(wire, offset);
  if (key) {
    key.copy(wire, offset - 4);
    applyMask(wire.subarray(offset), key);
  }
  return wire;
}
export function decodeFrames(masked: boolean) {
  let buffer = Buffer.alloc(0),
    used = 0;
  let fragments: Buffer[] = [];
  let total = 0;
  return (chunk: Buffer) => {
    if (used + chunk.length > buffer.length) {
      const next = Buffer.alloc(
        Math.max(used + chunk.length, buffer.length * 2),
      );
      buffer.copy(next, 0, 0, used);
      buffer = next;
    }
    chunk.copy(buffer, used);
    used += chunk.length;
    const frames: Frame[] = [];
    let pos = 0;
    while (used - pos >= 2) {
      const first = buffer[pos],
        second = buffer[pos + 1];
      const opcode = first & 15,
        final = Boolean(first & 128);
      if (
        first & 112 ||
        Boolean(second & 128) !== masked ||
        ![0, 1, 8, 9, 10].includes(opcode)
      )
        throw new Error("Invalid frame");
      const size = second & 127;
      const header =
        2 + (size === 127 ? 8 : size === 126 ? 2 : 0) + (masked ? 4 : 0);
      if (used - pos < header) break;
      const length =
        size === 127
          ? Number(buffer.readBigUInt64BE(pos + 2))
          : size === 126
            ? buffer.readUInt16BE(pos + 2)
            : size;
      if (opcode >= 8 ? !final || length > 125 : length + total > limit)
        throw new Error("Invalid frame length");
      const start = pos + header;
      if (used < start + length) break;
      const payload = Buffer.from(buffer.subarray(start, start + length));
      if (masked) applyMask(payload, buffer.subarray(start - 4, start));
      pos = start + length;
      if (opcode >= 8) {
        frames.push({ opcode, payload });
        continue;
      }
      if ((opcode === 0) !== fragments.length > 0)
        throw new Error("Invalid continuation");
      fragments.push(payload);
      total += length;
      if (final) {
        frames.push({ opcode: 1, payload: Buffer.concat(fragments, total) });
        fragments = [];
        total = 0;
      }
    }
    if (pos) buffer.copyWithin(0, pos, used);
    used -= pos;
    return frames;
  };
}
