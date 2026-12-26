export interface AudioClip {
  id: string;
  name: string;
  buffer: AudioBuffer;
  peaks: Float32Array;
  fadeIn: number; // seconds
  fadeOut: number; // seconds
  gain: number; // linear multiplier, default 1.0
  karaoke?: boolean; // bass-preserving center-vocal reduction
}

export type ExportFormat = 'wav' | 'mp3';
export type Mp3Bitrate = 128 | 192 | 320;

export interface SelectionRange {
  start: number; // seconds
  end: number; // seconds
}
