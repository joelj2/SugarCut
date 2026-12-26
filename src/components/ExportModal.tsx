import React, { useState } from 'react';
import { Download, Loader2, X } from 'lucide-react';
import type { AudioClip, ExportFormat, Mp3Bitrate } from '../audio/types';
import { formatBytes, formatTime, mergeClipsToBuffer } from '../audio/engine';
import { encodeMp3, encodeWav } from '../audio/encoders';

interface ExportModalProps {
  isOpen: boolean;
  clips: AudioClip[];
  crossfade: number;
  defaultFilename: string;
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  clips,
  crossfade,
  defaultFilename,
  onClose,
}) => {
  const [filename, setFilename] = useState(defaultFilename);
  const [format, setFormat] = useState<ExportFormat>('mp3');
  const [bitrate, setBitrate] = useState<Mp3Bitrate>(192);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  // Estimate duration
  const totalDuration = clips.reduce((acc, clip, idx) => {
    if (idx === 0) return clip.buffer.duration;
    const prev = clips[idx - 1].buffer.duration;
    const overlap = Math.min(crossfade, prev * 0.45, clip.buffer.duration * 0.45);
    return acc + clip.buffer.duration - overlap;
  }, 0);

  const sampleRate = clips[0]?.buffer.sampleRate ?? 44100;
  const channels = Math.max(...clips.map((c) => c.buffer.numberOfChannels), 2);
  const estimatedBytes =
    format === 'wav'
      ? Math.round(totalDuration * sampleRate * channels * 2) + 44
      : Math.round((totalDuration * bitrate * 1000) / 8);

  const handleExport = async () => {
    setExporting(true);
    setProgress(0);
    setError(null);

    try {
      const mergedBuffer = await mergeClipsToBuffer(clips, crossfade);
      let blob: Blob;
      if (format === 'wav') {
        blob = encodeWav(mergedBuffer);
        setProgress(100);
      } else {
        blob = await encodeMp3(mergedBuffer, bitrate, setProgress);
      }

      const cleanName = (filename.trim() || 'sugarcut-export').replace(/\.(wav|mp3)$/i, '');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${cleanName}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export audio.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#272730] bg-[#141419] p-6 shadow-2xl space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#f4f4f6]">Export Audio</h2>
            <p className="text-xs text-[#8e8e9a] mt-0.5">
              {clips.length} {clips.length === 1 ? 'clip' : 'merged clips'} ·{' '}
              <span className="font-mono">{formatTime(totalDuration)}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={exporting}
            className="rounded-lg p-1.5 text-[#8e8e9a] hover:bg-[#22222a] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Filename */}
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[#b4b4c0]">File Name</label>
          <div className="flex items-center rounded-lg border border-[#272730] bg-[#0e0e12] px-3 py-2 focus-within:border-[#ff5c35]">
            <input
              type="text"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              placeholder="sugarcut-mix"
              className="w-full bg-transparent text-sm text-white outline-none"
            />
            <span className="font-mono text-xs text-[#6f6f7b]">.{format}</span>
          </div>
        </div>

        {/* Format */}
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-[#b4b4c0]">Format</label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setFormat('mp3')}
              className={`rounded-lg border p-3 text-left transition cursor-pointer ${
                format === 'mp3'
                  ? 'border-[#ff5c35] bg-[#ff5c35]/10'
                  : 'border-[#272730] bg-[#18181f] hover:border-[#363642]'
              }`}
            >
              <div className="text-sm font-medium text-white">MP3</div>
              <div className="text-[11px] text-[#8e8e9a]">Compact, universal</div>
            </button>

            <button
              type="button"
              onClick={() => setFormat('wav')}
              className={`rounded-lg border p-3 text-left transition cursor-pointer ${
                format === 'wav'
                  ? 'border-[#ff5c35] bg-[#ff5c35]/10'
                  : 'border-[#272730] bg-[#18181f] hover:border-[#363642]'
              }`}
            >
              <div className="text-sm font-medium text-white">WAV</div>
              <div className="text-[11px] text-[#8e8e9a]">Lossless 16-bit PCM</div>
            </button>
          </div>
        </div>

        {/* Bitrate for MP3 */}
        {format === 'mp3' && (
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#b4b4c0]">MP3 Quality</label>
            <div className="grid grid-cols-3 gap-2">
              {([128, 192, 320] as Mp3Bitrate[]).map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => setBitrate(rate)}
                  className={`rounded-lg border py-2 text-center font-mono text-xs transition cursor-pointer ${
                    bitrate === rate
                      ? 'border-[#ff5c35] bg-[#ff5c35]/15 text-white'
                      : 'border-[#272730] bg-[#18181f] text-[#9c9ca8] hover:text-white'
                  }`}
                >
                  {rate} kbps
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Summary & Progress */}
        <div className="flex items-center justify-between rounded-lg bg-[#0e0e12] px-3 py-2.5 text-xs text-[#8e8e9a]">
          <span>Estimated size</span>
          <span className="font-mono text-[#e4e4ea]">~{formatBytes(estimatedBytes)}</span>
        </div>

        {exporting && (
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-[#b4b4c0]">
              <span>Encoding {format.toUpperCase()}...</span>
              <span className="font-mono">{progress}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#22222a]">
              <div
                className="h-full bg-[#ff5c35] transition-all duration-150"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {error && (
          <p className="rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-xs text-red-400">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={handleExport}
          disabled={exporting}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#ff5c35] py-2.5 text-sm font-medium text-white transition hover:bg-[#ff6e4a] disabled:opacity-60 cursor-pointer"
        >
          {exporting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Rendering...
            </>
          ) : (
            <>
              <Download className="h-4 w-4" />
              Download .{format.toUpperCase()}
            </>
          )}
        </button>
      </div>
    </div>
  );
};
