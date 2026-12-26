import { open } from 'node:fs/promises';

/**
 * Whether an MP4 has its movie header, without which players cannot open it. A recording written in fragments has
 * one from the first fragment on, even when the recorder stopped before finishing the file.
 */
export async function isPlayableMp4(path: string): Promise<boolean> {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    const header = Buffer.alloc(16);
    for (let offset = 0; offset + 8 <= size; ) {
      await file.read(header, 0, 16, offset);
      let length = header.readUInt32BE(0);
      if (length === 1) length = Number(header.readBigUInt64BE(8));
      // A box that runs past the end of the file was cut off.
      if (length < 8 || offset + length > size) return false;
      if (header.toString('latin1', 4, 8) === 'moov') return true;
      offset += length;
    }
    return false;
  } finally {
    await file.close();
  }
}
