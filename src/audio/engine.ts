import type { AudioClip } from './types';

let sharedAudioCtx: AudioContext | null = null;

export function getAudioContext(): AudioContext {
  if (!sharedAudioCtx) {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume();
  }
  return sharedAudioCtx;
}

export async function decodeAudioFile(file: File): Promise<AudioBuffer> {
  const ctx = getAudioContext();
  const arrayBuffer = await file.arrayBuffer();
  return await ctx.decodeAudioData(arrayBuffer);
}

/**
 * Computes normalized peak amplitudes across all channels for fast waveform rendering.
 */
export function computePeaks(buffer: AudioBuffer, bucketCount = 1600): Float32Array {
  const channels = buffer.numberOfChannels;
  const totalSamples = buffer.length;
  const count = Math.min(bucketCount, Math.max(1, totalSamples));
  const peaks = new Float32Array(count);
  const blockSize = totalSamples / count;

  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * blockSize);
    const end = Math.min(totalSamples, Math.floor((i + 1) * blockSize));
    let maxVal = 0;

    for (let c = 0; c < channels; c++) {
      const data = buffer.getChannelData(c);
      // Sample stride for very long files so peak computation stays instant
      const stride = Math.max(1, Math.floor((end - start) / 64));
      for (let s = start; s < end; s += stride) {
        const abs = Math.abs(data[s]);
        if (abs > maxVal) maxVal = abs;
      }
    }
    peaks[i] = maxVal;
  }

  return peaks;
}

export function createClipFromBuffer(name: string, buffer: AudioBuffer, id?: string): AudioClip {
  return {
    id: id ?? crypto.randomUUID(),
    name,
    buffer,
    peaks: computePeaks(buffer),
    fadeIn: 0,
    fadeOut: 0,
    gain: 1,
  };
}

/**
 * Keeps only [startSec, endSec] of the given AudioBuffer.
 */
export function trimAudioBuffer(buffer: AudioBuffer, startSec: number, endSec: number): AudioBuffer {
  const sampleRate = buffer.sampleRate;
  const startSample = Math.max(0, Math.floor(startSec * sampleRate));
  const endSample = Math.min(buffer.length, Math.floor(endSec * sampleRate));
  const newLength = Math.max(1, endSample - startSample);

  const ctx = getAudioContext();
  const out = ctx.createBuffer(buffer.numberOfChannels, newLength, sampleRate);

  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    dst.set(src.subarray(startSample, startSample + newLength));
  }

  return out;
}

/**
 * Removes [startSec, endSec] and splices the before/after parts together
 * with a short 4ms micro-crossfade to prevent audible clicks.
 */
export function cutAudioBuffer(buffer: AudioBuffer, startSec: number, endSec: number): AudioBuffer {
  const sampleRate = buffer.sampleRate;
  const startSample = Math.max(0, Math.floor(startSec * sampleRate));
  const endSample = Math.min(buffer.length, Math.floor(endSec * sampleRate));

  const beforeLen = startSample;
  const afterLen = Math.max(0, buffer.length - endSample);
  const totalLen = Math.max(1, beforeLen + afterLen);

  const ctx = getAudioContext();
  const out = ctx.createBuffer(buffer.numberOfChannels, totalLen, sampleRate);
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.004), beforeLen, afterLen);

  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);

    if (beforeLen > 0) {
      dst.set(src.subarray(0, beforeLen), 0);
    }
    if (afterLen > 0) {
      dst.set(src.subarray(endSample, buffer.length), beforeLen);
    }

    // Smooth micro-fade at splice point
    if (fadeSamples > 1) {
      for (let i = 0; i < fadeSamples; i++) {
        const idxBefore = beforeLen - fadeSamples + i;
        const idxAfter = beforeLen + i;
        const t = i / fadeSamples;
        dst[idxBefore] *= 1 - t * 0.5;
        dst[idxAfter] *= 0.5 + t * 0.5;
      }
    }
  }

  return out;
}

/**
 * Bass-preserving center-channel vocal reduction (Karaoke mode).
 * Keeps frequencies below ~180 Hz intact so kick & bass stay punchy,
 * while subtracting centered vocals above 180 Hz.
 */
export function createKaraokeBuffer(buffer: AudioBuffer): AudioBuffer {
  const ctx = getAudioContext();
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const numChannels = buffer.numberOfChannels;

  const out = ctx.createBuffer(numChannels, length, sampleRate);

  if (numChannels < 2) {
    // Mono audio cannot be phase-cancelled; copy as-is
    out.getChannelData(0).set(buffer.getChannelData(0));
    return out;
  }

  const leftIn = buffer.getChannelData(0);
  const rightIn = buffer.getChannelData(1);
  const leftOut = out.getChannelData(0);
  const rightOut = out.getChannelData(1);

  // Simple 1-pole lowpass crossover at 180 Hz
  const cutoff = 180;
  const rc = 1 / (2 * Math.PI * cutoff);
  const dt = 1 / sampleRate;
  const alpha = dt / (rc + dt);

  let lowL = 0;
  let lowR = 0;

  for (let i = 0; i < length; i++) {
    const l = leftIn[i];
    const r = rightIn[i];

    lowL += alpha * (l - lowL);
    lowR += alpha * (r - lowR);

    const hiL = l - lowL;
    const hiR = r - lowR;

    // Subtract centered vocal band (hiL - hiR), blend with preserved bass
    const side = (hiL - hiR) * 0.85;
    leftOut[i] = Math.max(-1, Math.min(1, lowL + side));
    rightOut[i] = Math.max(-1, Math.min(1, lowR - side));
  }

  // Copy any extra channels unchanged
  for (let c = 2; c < numChannels; c++) {
    out.getChannelData(c).set(buffer.getChannelData(c));
  }

  return out;
}

/**
 * Splits an AudioBuffer at splitSec into two AudioBuffers.
 */
export function splitAudioBuffer(buffer: AudioBuffer, splitSec: number): [AudioBuffer, AudioBuffer] {
  const clamped = Math.max(0.05, Math.min(buffer.duration - 0.05, splitSec));
  const first = trimAudioBuffer(buffer, 0, clamped);
  const second = trimAudioBuffer(buffer, clamped, buffer.duration);
  return [first, second];
}

/**
 * Renders an ordered list of clips into a single merged AudioBuffer using OfflineAudioContext,
 * applying per-clip gain, fade-in, fade-out, and optional crossfade between adjacent clips.
 */
export async function mergeClipsToBuffer(
  clips: AudioClip[],
  crossfadeSec = 0
): Promise<AudioBuffer> {
  if (clips.length === 0) {
    throw new Error('No clips to merge.');
  }

  const targetSampleRate = clips[0].buffer.sampleRate;
  const maxChannels = Math.max(...clips.map((c) => c.buffer.numberOfChannels), 2);

  // Compute start offsets for each clip
  const startTimes: number[] = [];
  let cursor = 0;

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    if (i === 0) {
      startTimes.push(0);
      cursor = clip.buffer.duration;
    } else {
      const prevDur = clips[i - 1].buffer.duration;
      const overlap = Math.min(crossfadeSec, prevDur * 0.45, clip.buffer.duration * 0.45);
      const start = Math.max(0, cursor - overlap);
      startTimes.push(start);
      cursor = start + clip.buffer.duration;
    }
  }

  const totalDuration = Math.max(0.01, cursor);
  const totalSamples = Math.ceil(totalDuration * targetSampleRate);
  const offline = new OfflineAudioContext(maxChannels, totalSamples, targetSampleRate);

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    const dur = clip.buffer.duration;
    const startTime = startTimes[i];

    const source = offline.createBufferSource();
    source.buffer = clip.karaoke ? createKaraokeBuffer(clip.buffer) : clip.buffer;

    const gainNode = offline.createGain();
    const baseGain = clip.gain;

    // Effective fade-in (combine user fadeIn + crossfade overlap if i > 0)
    const prevOverlap = i > 0 ? Math.max(0, startTimes[i - 1] + clips[i - 1].buffer.duration - startTime) : 0;
    const effectiveFadeIn = Math.min(dur * 0.5, Math.max(clip.fadeIn, prevOverlap));

    // Effective fade-out (combine user fadeOut + crossfade overlap if i < clips.length - 1)
    const nextOverlap =
      i < clips.length - 1
        ? Math.max(0, startTime + dur - startTimes[i + 1])
        : 0;
    const effectiveFadeOut = Math.min(dur * 0.5, Math.max(clip.fadeOut, nextOverlap));

    if (effectiveFadeIn > 0.005) {
      gainNode.gain.setValueAtTime(0.0001, startTime);
      gainNode.gain.linearRampToValueAtTime(baseGain, startTime + effectiveFadeIn);
    } else {
      gainNode.gain.setValueAtTime(baseGain, startTime);
    }

    if (effectiveFadeOut > 0.005) {
      const fadeOutStart = Math.max(startTime + effectiveFadeIn, startTime + dur - effectiveFadeOut);
      gainNode.gain.setValueAtTime(baseGain, fadeOutStart);
      gainNode.gain.linearRampToValueAtTime(0.0001, startTime + dur);
    }

    source.connect(gainNode);
    gainNode.connect(offline.destination);
    source.start(startTime);
  }

  return await offline.startRendering();
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const cs = Math.floor((seconds % 1) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function parseTime(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Support MM:SS.ms or SS.ms
  if (trimmed.includes(':')) {
    const parts = trimmed.split(':');
    if (parts.length !== 2) return null;
    const mins = Number(parts[0]);
    const secs = Number(parts[1]);
    if (!Number.isFinite(mins) || !Number.isFinite(secs) || mins < 0 || secs < 0) return null;
    return mins * 60 + secs;
  }

  const secs = Number(trimmed);
  if (!Number.isFinite(secs) || secs < 0) return null;
  return secs;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
