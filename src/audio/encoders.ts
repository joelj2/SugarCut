import { Mp3Encoder } from '@breezystack/lamejs';
import type { Mp3Bitrate } from './types';

function floatToInt16(sample: number): number {
  const clamped = Math.max(-1, Math.min(1, sample));
  return clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
}

/**
 * Encodes an AudioBuffer as a standard 16-bit PCM WAV Blob.
 */
export function encodeWav(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;

  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // RIFF chunk descriptor
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');

  // fmt sub-chunk
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // Subchunk1Size (16 for PCM)
  view.setUint16(20, 1, true); // AudioFormat (1 = PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // BitsPerSample

  // data sub-chunk
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let c = 0; c < numChannels; c++) {
      view.setInt16(offset, floatToInt16(channels[c][i]), true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

/**
 * Encodes an AudioBuffer as an MP3 Blob using @breezystack/lamejs.
 */
export async function encodeMp3(
  buffer: AudioBuffer,
  kbps: Mp3Bitrate = 192,
  onProgress?: (pct: number) => void
): Promise<Blob> {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const encoder = new Mp3Encoder(numChannels, sampleRate, kbps);

  const leftFloat = buffer.getChannelData(0);
  const rightFloat = numChannels > 1 ? buffer.getChannelData(1) : leftFloat;

  const totalSamples = buffer.length;
  const blockSize = 1152;
  const mp3Chunks: Uint8Array[] = [];

  const leftInt = new Int16Array(blockSize);
  const rightInt = new Int16Array(blockSize);

  let processed = 0;
  let lastYield = performance.now();

  for (let i = 0; i < totalSamples; i += blockSize) {
    const len = Math.min(blockSize, totalSamples - i);

    for (let j = 0; j < len; j++) {
      leftInt[j] = floatToInt16(leftFloat[i + j]);
      if (numChannels > 1) {
        rightInt[j] = floatToInt16(rightFloat[i + j]);
      }
    }

    const leftSlice = len === blockSize ? leftInt : leftInt.subarray(0, len);
    const rightSlice = len === blockSize ? rightInt : rightInt.subarray(0, len);

    const mp3buf =
      numChannels > 1
        ? encoder.encodeBuffer(leftSlice, rightSlice)
        : encoder.encodeBuffer(leftSlice);

    if (mp3buf.length > 0) {
      mp3Chunks.push(new Uint8Array(mp3buf));
    }

    processed += len;
    if (performance.now() - lastYield > 24) {
      onProgress?.(Math.round((processed / totalSamples) * 100));
      await new Promise((resolve) => setTimeout(resolve, 0));
      lastYield = performance.now();
    }
  }

  const endBuf = encoder.flush();
  if (endBuf.length > 0) {
    mp3Chunks.push(new Uint8Array(endBuf));
  }

  onProgress?.(100);
  return new Blob(mp3Chunks, { type: 'audio/mpeg' });
}
