import React, { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  GripVertical,
  Layers,
  MicOff,
  Plus,
  Trash2,
  Volume2,
} from 'lucide-react';
import type { AudioClip } from '../audio/types';
import { formatTime } from '../audio/engine';

interface ClipTimelineProps {
  clips: AudioClip[];
  activeClipId: string | null;
  crossfade: number;
  onSelectClip: (id: string) => void;
  onMoveClip: (id: string, dir: -1 | 1) => void;
  onReorderClip: (fromId: string, toId: string) => void;
  onDuplicateClip: (id: string) => void;
  onDeleteClip: (id: string) => void;
  onUpdateClip: (id: string, patch: Partial<Pick<AudioClip, 'fadeIn' | 'fadeOut' | 'gain' | 'karaoke'>>) => void;
  onCrossfadeChange: (val: number) => void;
  onAddFilesClick: () => void;
  onMergeAll: () => void;
}

export const ClipTimeline: React.FC<ClipTimelineProps> = ({
  clips,
  activeClipId,
  crossfade,
  onSelectClip,
  onMoveClip,
  onReorderClip,
  onDuplicateClip,
  onDeleteClip,
  onUpdateClip,
  onCrossfadeChange,
  onAddFilesClick,
  onMergeAll,
}) => {
  const activeClip = clips.find((c) => c.id === activeClipId) ?? null;
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  return (
    <div className="rounded-xl border border-[#23232a] bg-[#121216] p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="text-xs font-medium uppercase tracking-wider text-[#8e8e9a]">
            Merge Sequence
          </span>
          <span className="rounded-full bg-[#1d1d24] px-2 py-0.5 font-mono text-[11px] text-[#b4b4c0]">
            {clips.length} {clips.length === 1 ? 'clip' : 'clips'}
          </span>
        </div>

        <div className="flex items-center gap-4">
          {clips.length > 1 && (
            <label className="flex items-center gap-2 text-xs text-[#9c9ca8]">
              <span>Crossfade</span>
              <input
                type="range"
                min={0}
                max={3}
                step={0.1}
                value={crossfade}
                onChange={(e) => onCrossfadeChange(Number(e.target.value))}
                className="w-24 cursor-pointer"
              />
              <span className="font-mono text-[11px] text-[#f4f4f6] w-8 text-right">
                {crossfade.toFixed(1)}s
              </span>
            </label>
          )}

          <button
            type="button"
            onClick={onAddFilesClick}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2b2b34] bg-[#191920] px-3 py-1.5 text-xs font-medium text-[#e4e4ea] transition hover:border-[#3d3d48] hover:bg-[#22222b] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5 text-[#ff5c35]" />
            Add Audio
          </button>

          {clips.length > 1 && (
            <button
              type="button"
              onClick={onMergeAll}
              title="Combine all clips into one track"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#ff5c35] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#ff6e4a] cursor-pointer"
            >
              <Layers className="h-3.5 w-3.5" />
              Merge All
            </button>
          )}
        </div>
      </div>

      {/* Horizontal clip sequence */}
      <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1">
        {clips.map((clip, idx) => {
          const isActive = clip.id === activeClipId;
          return (
            <div
              key={clip.id}
              draggable={clips.length > 1}
              onDragStart={(e) => {
                setDraggedId(clip.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', clip.id);
              }}
              onDragOver={(e) => {
                if (!draggedId || draggedId === clip.id) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dragOverId !== clip.id) setDragOverId(clip.id);
              }}
              onDragLeave={() => {
                if (dragOverId === clip.id) setDragOverId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const fromId = draggedId || e.dataTransfer.getData('text/plain');
                if (fromId && fromId !== clip.id) {
                  onReorderClip(fromId, clip.id);
                }
                setDraggedId(null);
                setDragOverId(null);
              }}
              onDragEnd={() => {
                setDraggedId(null);
                setDragOverId(null);
              }}
              onClick={() => onSelectClip(clip.id)}
              className={`group relative flex flex-col justify-between rounded-lg border p-3 transition cursor-pointer ${
                clips.length === 1
                  ? 'w-full sm:w-auto sm:min-w-[200px] sm:max-w-[240px]'
                  : 'min-w-[185px] max-w-[220px] shrink-0'
              } ${
                draggedId === clip.id ? 'opacity-45' : ''
              } ${
                dragOverId === clip.id
                  ? 'border-[#ff5c35] ring-1 ring-[#ff5c35]/50 bg-[#1f181a]'
                  : isActive
                  ? 'border-[#ff5c35] bg-[#1a1618]'
                  : 'border-[#23232a] bg-[#16161b] hover:border-[#353540]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {clips.length > 1 && (
                      <GripVertical className="h-3.5 w-3.5 shrink-0 text-[#5e5e6a] group-hover:text-[#9c9ca8] cursor-grab active:cursor-grabbing" />
                    )}
                    <span
                      className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                        isActive
                          ? 'bg-[#ff5c35]/20 text-[#ff7a59]'
                          : 'bg-[#22222a] text-[#8e8e9a]'
                      }`}
                    >
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span className="truncate text-xs font-medium text-[#f4f4f6]">
                      {clip.name}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-[#7e7e8c]">
                    {formatTime(clip.buffer.duration)}
                  </div>
                </div>
              </div>

              {/* Mini waveform preview */}
              <div className="my-2.5 flex h-6 items-center gap-[2px] overflow-hidden opacity-75">
                {Array.from({ length: 36 }).map((_, i) => {
                  const pIdx = Math.floor((i / 36) * clip.peaks.length);
                  const h = Math.max(12, Math.round((clip.peaks[pIdx] ?? 0) * 100));
                  return (
                    <div
                      key={i}
                      style={{ height: `${h}%` }}
                      className={`w-[3px] flex-1 rounded-full ${
                        isActive ? 'bg-[#ff5c35]' : 'bg-[#4f4f5c]'
                      }`}
                    />
                  );
                })}
              </div>

              {/* Quick actions */}
              <div
                className="flex items-center justify-between border-t border-[#23232a] pt-2"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => onMoveClip(clip.id, -1)}
                    title="Move Left"
                    className="rounded p-1 text-[#8e8e9a] hover:bg-[#23232b] hover:text-white disabled:opacity-30 cursor-pointer disabled:cursor-default"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === clips.length - 1}
                    onClick={() => onMoveClip(clip.id, 1)}
                    title="Move Right"
                    className="rounded p-1 text-[#8e8e9a] hover:bg-[#23232b] hover:text-white disabled:opacity-30 cursor-pointer disabled:cursor-default"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onDuplicateClip(clip.id)}
                    title="Duplicate Clip"
                    className="rounded p-1 text-[#8e8e9a] hover:bg-[#23232b] hover:text-white cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteClip(clip.id)}
                    title="Remove Clip"
                    className="rounded p-1 text-[#8e8e9a] hover:bg-red-500/15 hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Active Clip Polish (Fade In, Fade Out, Volume) */}
      {activeClip && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 border-t border-[#1e1e24] pt-3 text-xs text-[#9c9ca8]">
          <span className="font-medium text-[#d4d4dc] truncate w-full sm:w-auto sm:max-w-[180px]">
            Clip FX: {activeClip.name}
          </span>

          <label className="flex items-center gap-2">
            <span>Fade In</span>
            <input
              type="range"
              min={0}
              max={Math.min(5, activeClip.buffer.duration / 2)}
              step={0.1}
              value={activeClip.fadeIn}
              onChange={(e) =>
                onUpdateClip(activeClip.id, { fadeIn: Number(e.target.value) })
              }
              className="w-20 cursor-pointer"
            />
            <span className="font-mono text-[11px] text-[#f4f4f6] w-8">
              {activeClip.fadeIn.toFixed(1)}s
            </span>
          </label>

          <label className="flex items-center gap-2">
            <span>Fade Out</span>
            <input
              type="range"
              min={0}
              max={Math.min(5, activeClip.buffer.duration / 2)}
              step={0.1}
              value={activeClip.fadeOut}
              onChange={(e) =>
                onUpdateClip(activeClip.id, { fadeOut: Number(e.target.value) })
              }
              className="w-20 cursor-pointer"
            />
            <span className="font-mono text-[11px] text-[#f4f4f6] w-8">
              {activeClip.fadeOut.toFixed(1)}s
            </span>
          </label>

          <label className="flex items-center gap-2">
            <Volume2 className="h-3.5 w-3.5 text-[#8e8e9a]" />
            <span>Gain</span>
            <input
              type="range"
              min={0}
              max={2}
              step={0.05}
              value={activeClip.gain}
              onChange={(e) =>
                onUpdateClip(activeClip.id, { gain: Number(e.target.value) })
              }
              className="w-20 cursor-pointer"
            />
            <span className="font-mono text-[11px] text-[#f4f4f6] w-10">
              {Math.round(activeClip.gain * 100)}%
            </span>
          </label>

          <button
            type="button"
            disabled={activeClip.buffer.numberOfChannels < 2}
            onClick={() =>
              onUpdateClip(activeClip.id, { karaoke: !activeClip.karaoke })
            }
            title={
              activeClip.buffer.numberOfChannels < 2
                ? 'Karaoke requires a stereo track'
                : 'Reduce centered vocals (preserves bass)'
            }
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer disabled:opacity-35 disabled:cursor-default ${
              activeClip.karaoke
                ? 'border-[#ff5c35] bg-[#ff5c35]/15 text-[#ff7a59]'
                : 'border-[#272730] bg-[#18181f] text-[#b4b4c0] hover:text-white'
            }`}
          >
            <MicOff className="h-3.5 w-3.5" />
            Karaoke
          </button>
        </div>
      )}
    </div>
  );
};
