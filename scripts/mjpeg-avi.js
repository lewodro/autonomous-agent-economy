// Motion-JPEG writer reused from the existing BYOA capture harness.
const FPS=8;
const u32 = value => { const buffer = Buffer.alloc(4); buffer.writeUInt32LE(value); return buffer; };

export function jpegSize(buffer) {
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) { offset++; continue; }
    const marker = buffer[offset + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    if (marker === 0xd8 || marker === 0xd9) { offset += 2; continue; }
    offset += 2 + buffer.readUInt16BE(offset + 2);
  }
  throw new Error('Could not read JPEG dimensions');
}

/** Minimal RIFF/AVI muxer for Motion JPEG frames. */
export function muxAvi(frames, { width, height, fps = FPS }) {
  const chunks = frames.map(frame => {
    const header = Buffer.alloc(8);
    header.write('00dc', 0, 'ascii');
    header.writeUInt32LE(frame.length, 4);
    return Buffer.concat([header, frame, frame.length % 2 ? Buffer.from([0]) : Buffer.alloc(0)]);
  });
  const moviData = Buffer.concat(chunks);
  const movi = Buffer.concat([Buffer.from('LIST'), u32(4 + moviData.length), Buffer.from('movi'), moviData]);
  const largest = frames.reduce((max, frame) => Math.max(max, frame.length), 0);

  const avih = Buffer.alloc(56);
  avih.writeUInt32LE(Math.round(1_000_000 / fps), 0);
  avih.writeUInt32LE(largest * fps, 4);
  avih.writeUInt32LE(0, 8);
  avih.writeUInt32LE(0, 12);
  avih.writeUInt32LE(frames.length, 16);
  avih.writeUInt32LE(0, 20);
  avih.writeUInt32LE(1, 24);
  avih.writeUInt32LE(largest, 28);
  avih.writeUInt32LE(width, 32);
  avih.writeUInt32LE(height, 36);

  const strh = Buffer.alloc(56);
  strh.write('vids', 0, 'ascii'); strh.write('MJPG', 4, 'ascii');
  strh.writeUInt32LE(0, 8); strh.writeUInt16LE(0, 12); strh.writeUInt16LE(0, 14);
  strh.writeUInt32LE(0, 16); strh.writeUInt32LE(1, 20); strh.writeUInt32LE(fps, 24);
  strh.writeUInt32LE(0, 28); strh.writeUInt32LE(frames.length, 32); strh.writeUInt32LE(largest, 36);
  strh.writeUInt32LE(0xffffffff, 40); strh.writeUInt32LE(0, 44);
  strh.writeInt16LE(0, 48); strh.writeInt16LE(0, 50); strh.writeInt16LE(width, 52); strh.writeInt16LE(height, 54);

  const strf = Buffer.alloc(40);
  strf.writeUInt32LE(40, 0); strf.writeInt32LE(width, 4); strf.writeInt32LE(height, 8);
  strf.writeUInt16LE(1, 12); strf.writeUInt16LE(24, 14); strf.writeUInt32LE(0x47504a4d, 16);
  strf.writeUInt32LE(width * height * 3, 20);

  const strl = Buffer.concat([Buffer.from('LIST'), u32(4 + strh.length + strf.length), Buffer.from('strl'), strh, strf]);
  const hdrl = Buffer.concat([Buffer.from('LIST'), u32(4 + avih.length + strl.length), Buffer.from('hdrl'), avih, strl]);
  const body = Buffer.concat([Buffer.from('AVI '), hdrl, movi]);
  return Buffer.concat([Buffer.from('RIFF'), u32(body.length), body]);
}

