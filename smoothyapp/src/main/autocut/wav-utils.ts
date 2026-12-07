/**
 * Shared WAV reading, RMS energy calculation, and bounded subprocess output helpers.
 */

import fs from 'fs';
import os from 'os';

const IS_LITTLE_ENDIAN = os.endianness() === 'LE';

/**
 * Read a 16-bit PCM WAV file into an Int16Array without doubling memory on
 * little-endian platforms when the PCM data chunk is 2-byte aligned.
 */
export function readWavFile(filePath: string): Int16Array {
  const buffer = fs.readFileSync(filePath);

  if (buffer.length < 12 || buffer.toString('ascii', 0, 4) !== 'RIFF') {
    throw new Error('Not a valid WAV file');
  }

  let dataOffset = 12;
  let dataChunkSize = buffer.length - dataOffset;
  while (dataOffset < buffer.length - 8) {
    const chunkId = buffer.toString('ascii', dataOffset, dataOffset + 4);
    const chunkSize = buffer.readUInt32LE(dataOffset + 4);

    if (chunkId === 'data') {
      dataOffset += 8;
      dataChunkSize = Math.min(chunkSize, buffer.length - dataOffset);
      break;
    }
    dataOffset += 8 + chunkSize;
  }

  const dataLength = Math.max(0, Math.floor(dataChunkSize / 2));
  if (dataLength === 0) return new Int16Array(0);

  if (IS_LITTLE_ENDIAN) {
    const absOffset = buffer.byteOffset + dataOffset;
    if (absOffset % 2 === 0) {
      return new Int16Array(buffer.buffer, absOffset, dataLength);
    }
    // Copy only the PCM slice into a 2-byte aligned buffer and wrap a view.
    const aligned = Buffer.allocUnsafe(dataLength * 2);
    buffer.copy(aligned, 0, dataOffset, dataOffset + dataLength * 2);
    return new Int16Array(aligned.buffer, aligned.byteOffset, dataLength);
  }

  const samples = new Int16Array(dataLength);
  for (let i = 0; i < dataLength; i++) {
    samples[i] = buffer.readInt16LE(dataOffset + i * 2);
  }
  return samples;
}

/** Compute normalized RMS (0..1) over a slice of 16-bit PCM samples. */
export function calculateRMS(samples: Int16Array, start: number, length: number): number {
  const end = Math.min(start + length, samples.length);
  const count = end - start;
  if (count <= 0) return 0;

  let sum = 0;
  for (let i = start; i < end; i++) {
    const s = samples[i];
    sum += s * s;
  }

  return Math.sqrt(sum / count) / 32768;
}

/** Append chunk to a bounded tail buffer so long-running subprocess logs cannot leak RAM. */
export function appendTail(current: string, chunk: string, maxChars = 16_384): string {
  const next = current + chunk;
  return next.length > maxChars ? next.slice(-maxChars) : next;
}
