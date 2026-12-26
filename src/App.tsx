import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioWaveform,
  Crop,
  Download,
  Loader2,
  Mic,
  Pause,
  Play,
  Plus,
  Redo2,
  Repeat,
  Scissors,
  SplitSquareHorizontal,
  Square,
  Sparkles,
  Undo2,
  Upload,
  ZoomIn,
} from 'lucide-react';
import type { AudioClip, SelectionRange } from './audio/types';
import {
  computePeaks,
  createClipFromBuffer,
  createKaraokeBuffer,
  cutAudioBuffer,
  decodeAudioFile,
  formatTime,
  getAudioContext,
  mergeClipsToBuffer,
  parseTime,
  splitAudioBuffer,
  trimAudioBuffer,
} from './audio/engine';
import { WaveformEditor } from './components/WaveformEditor';
import { ClipTimeline } from './components/ClipTimeline';
import { ExportModal } from './components/ExportModal';

interface HistoryState {
  clips: AudioClip[];
  activeClipId: string | null;
}

export function App() {
  const [clips, setClips] = useState<AudioClip[]>([]);
  const [activeClipId, setActiveClipId] = useState<string | null>(null);
  const [crossfade, setCrossfade] = useState<number>(0);

  const [history, setHistory] = useState<HistoryState[]>([]);
  const [redoStack, setRedoStack] = useState<HistoryState[]>([]);

  const [selection, setSelection] = useState<SelectionRange>({ start: 0, end: 0 });
  const [startInput, setStartInput] = useState('00:00.00');
  const [endInput, setEndInput] = useState('00:00.00');

  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopSelection, setLoopSelection] = useState(false);
  const [previewMix, setPreviewMix] = useState(false);
  const [zoom, setZoom] = useState(1);

  const [isLoading, setIsLoading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [mixPreviewBuffer, setMixPreviewBuffer] = useState<AudioBuffer | null>(null);
  const [mixPreviewPeaks, setMixPreviewPeaks] = useState<Float32Array>(new Float32Array(0));

  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const playStartCtxTimeRef = useRef<number>(0);
  const playOffsetRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);

  const activeClip = clips.find((c) => c.id === activeClipId) ?? null;

  // Determine which buffer is currently shown/played
  const displayBuffer = previewMix && clips.length > 1 ? mixPreviewBuffer : activeClip?.buffer ?? null;
  const displayDuration = displayBuffer?.duration ?? 0;

  // Sync timecode input strings when selection changes
  useEffect(() => {
    setStartInput(formatTime(selection.start));
    setEndInput(formatTime(selection.end));
  }, [selection.start, selection.end]);

  // Rebuild mix preview buffer whenever clips or crossfade change while in mix mode
  useEffect(() => {
    let cancelled = false;
    if (previewMix && clips.length > 1) {
      mergeClipsToBuffer(clips, crossfade)
        .then((buf) => {
          if (!cancelled) {
            setMixPreviewBuffer(buf);
            setMixPreviewPeaks(computePeaks(buf));
            setSelection({ start: 0, end: buf.duration });
            setCurrentTime(0);
          }
        })
        .catch(() => { });
    } else if (clips.length <= 1 && previewMix) {
      setPreviewMix(false);
    }
    return () => {
      cancelled = true;
    };
  }, [previewMix, clips, crossfade]);

  const stopPlayback = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.onended = null;
        sourceNodeRef.current.stop();
        sourceNodeRef.current.disconnect();
      } catch {
        // Ignore already stopped
      }
      sourceNodeRef.current = null;
    }
    setIsPlaying(false);
  }, []);

  const pushHistory = useCallback(
    (nextClips: AudioClip[], nextActiveId: string | null) => {
      setHistory((prev) => [...prev.slice(-29), { clips, activeClipId }]);
      setRedoStack([]);
      setClips(nextClips);
      setActiveClipId(nextActiveId);
    },
    [clips, activeClipId]
  );

  const handleUndo = useCallback(() => {
    if (history.length === 0) return;
    stopPlayback();
    const prev = history[history.length - 1];
    setRedoStack((r) => [...r, { clips, activeClipId }]);
    setHistory((h) => h.slice(0, -1));
    setClips(prev.clips);
    setActiveClipId(prev.activeClipId);
    const target = prev.clips.find((c) => c.id === prev.activeClipId);
    if (target) {
      setSelection({ start: 0, end: target.buffer.duration });
      setCurrentTime(0);
    }
  }, [history, clips, activeClipId, stopPlayback]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    stopPlayback();
    const next = redoStack[redoStack.length - 1];
    setHistory((h) => [...h, { clips, activeClipId }]);
    setRedoStack((r) => r.slice(0, -1));
    setClips(next.clips);
    setActiveClipId(next.activeClipId);
    const target = next.clips.find((c) => c.id === next.activeClipId);
    if (target) {
      setSelection({ start: 0, end: target.buffer.duration });
      setCurrentTime(0);
    }
  }, [redoStack, clips, activeClipId, stopPlayback]);

  const startPlayback = useCallback(
    (fromTime?: number) => {
      if (!displayBuffer) return;
      stopPlayback();

      const ctx = getAudioContext();
      const startAt = fromTime ?? currentTime;
      const clampedStart =
        startAt >= displayBuffer.duration - 0.02 ? 0 : Math.max(0, startAt);

    const source = ctx.createBufferSource();
    source.buffer =
      !previewMix && activeClip?.karaoke
        ? createKaraokeBuffer(displayBuffer)
        : displayBuffer;

      const gainNode = ctx.createGain();
      if (!previewMix && activeClip) {
        gainNode.gain.value = activeClip.gain;
      }

      if (loopSelection && selection.end - selection.start > 0.05) {
        source.loop = true;
        source.loopStart = selection.start;
        source.loopEnd = selection.end;
      }

      source.connect(gainNode);
      gainNode.connect(ctx.destination);

      const playStart =
        loopSelection && (clampedStart < selection.start || clampedStart >= selection.end)
          ? selection.start
          : clampedStart;

      playStartCtxTimeRef.current = ctx.currentTime;
      playOffsetRef.current = playStart;

      source.onended = () => {
        if (!source.loop) {
          stopPlayback();
          setCurrentTime(0);
        }
      };

      source.start(0, playStart);
      sourceNodeRef.current = source;
      setIsPlaying(true);

      const tick = () => {
        const elapsed = ctx.currentTime - playStartCtxTimeRef.current;
        let pos = playOffsetRef.current + elapsed;

        if (loopSelection && selection.end > selection.start) {
          const loopLen = selection.end - selection.start;
          if (pos >= selection.end) {
            pos = selection.start + ((pos - selection.start) % loopLen);
          }
        } else if (pos >= displayBuffer.duration) {
          setCurrentTime(displayBuffer.duration);
          stopPlayback();
          return;
        }

        setCurrentTime(pos);
        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [displayBuffer, currentTime, loopSelection, selection, previewMix, activeClip, stopPlayback]
  );

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      stopPlayback();
    } else {
      startPlayback();
    }
  }, [isPlaying, stopPlayback, startPlayback]);

  const handleSeek = useCallback(
    (time: number) => {
      setCurrentTime(time);
      if (isPlaying) {
        startPlayback(time);
      }
    },
    [isPlaying, startPlayback]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, handleUndo, handleRedo]);

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setIsLoading(true);
    setErrorMsg(null);
    stopPlayback();

    try {
      const newClips: AudioClip[] = [];
      for (const file of files) {
        const buffer = await decodeAudioFile(file);
        const cleanName = file.name.replace(/\.[^/.]+$/, '');
        newClips.push(createClipFromBuffer(cleanName, buffer));
      }

      const nextClips = [...clips, ...newClips];
      const nextActive = newClips[0].id;
      pushHistory(nextClips, nextActive);
      setPreviewMix(false);
      setSelection({ start: 0, end: newClips[0].buffer.duration });
      setCurrentTime(0);
      setZoom(1);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `Could not decode audio: ${err.message}`
          : 'Unsupported or corrupted audio file.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleLoadDemo = () => {
    stopPlayback();
    const ctx = getAudioContext();
    const sampleRate = ctx.sampleRate;
    const duration = 12;
    const length = sampleRate * duration;
    const buffer = ctx.createBuffer(2, length, sampleRate);

    // Warm electric-piano style chord progression (Cmaj7 -> Am7 -> Fmaj7 -> G6)
    const chords = [
      [261.63, 329.63, 392.0, 493.88],
      [220.0, 261.63, 329.63, 392.0],
      [174.61, 220.0, 261.63, 329.63],
      [196.0, 246.94, 293.66, 329.63],
    ];

    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c);
      for (let i = 0; i < length; i++) {
        const t = i / sampleRate;
        const chordIdx = Math.min(3, Math.floor(t / 3));
        const localT = t % 3;
        const env = Math.min(1, localT / 0.04) * Math.exp(-localT * 0.75);
        const freqs = chords[chordIdx];

        let sample = 0;
        for (let n = 0; n < freqs.length; n++) {
          const detune = c === 0 ? 1 : 1.002;
          sample += Math.sin(2 * Math.PI * freqs[n] * detune * t) * (0.22 / freqs.length);
          sample += Math.sin(2 * Math.PI * freqs[n] * 2 * t) * (0.04 / freqs.length);
        }
        // Subtle pulse
        const beat = Math.sin(2 * Math.PI * 2 * t) * 0.15 + 0.85;
        data[i] = sample * env * beat * 1.8;
      }
    }

    const demoClip = createClipFromBuffer('Warm Chords Demo', buffer);
    const nextClips = [...clips, demoClip];
    pushHistory(nextClips, demoClip.id);
    setPreviewMix(false);
    setSelection({ start: 0, end: demoClip.buffer.duration });
    setCurrentTime(0);
    setZoom(1);
  };

  const handleSelectClip = (id: string) => {
    stopPlayback();
    setPreviewMix(false);
    setActiveClipId(id);
    const clip = clips.find((c) => c.id === id);
    if (clip) {
      setSelection({ start: 0, end: clip.buffer.duration });
      setCurrentTime(0);
    }
  };

  const handleTrim = () => {
    if (!activeClip || previewMix) return;
    if (selection.end - selection.start < 0.05) return;
    stopPlayback();

    const trimmed = trimAudioBuffer(activeClip.buffer, selection.start, selection.end);
    const updated = createClipFromBuffer(activeClip.name, trimmed, activeClip.id);
    updated.fadeIn = Math.min(activeClip.fadeIn, trimmed.duration / 2);
    updated.fadeOut = Math.min(activeClip.fadeOut, trimmed.duration / 2);
    updated.gain = activeClip.gain;
    updated.karaoke = activeClip.karaoke;

    const nextClips = clips.map((c) => (c.id === activeClip.id ? updated : c));
    pushHistory(nextClips, updated.id);
    setSelection({ start: 0, end: trimmed.duration });
    setCurrentTime(0);
  };

  const handleCut = () => {
    if (!activeClip || previewMix) return;
    if (selection.end - selection.start < 0.05) return;
    if (selection.start <= 0.01 && selection.end >= activeClip.buffer.duration - 0.01) {
      setErrorMsg('Cannot cut the entire clip. Use the trash icon to remove it.');
      return;
    }
    stopPlayback();

    const cut = cutAudioBuffer(activeClip.buffer, selection.start, selection.end);
    const updated = createClipFromBuffer(activeClip.name, cut, activeClip.id);
    updated.fadeIn = Math.min(activeClip.fadeIn, cut.duration / 2);
    updated.fadeOut = Math.min(activeClip.fadeOut, cut.duration / 2);
    updated.gain = activeClip.gain;
    updated.karaoke = activeClip.karaoke;

    const nextClips = clips.map((c) => (c.id === activeClip.id ? updated : c));
    pushHistory(nextClips, updated.id);
    setSelection({ start: 0, end: cut.duration });
    setCurrentTime(Math.min(selection.start, cut.duration));
  };

  const handleSplit = () => {
    if (!activeClip || previewMix) return;
    if (currentTime <= 0.05 || currentTime >= activeClip.buffer.duration - 0.05) {
      setErrorMsg('Move the playhead inside the clip to split it.');
      return;
    }
    stopPlayback();

    const [bufA, bufB] = splitAudioBuffer(activeClip.buffer, currentTime);
    const clipA = createClipFromBuffer(`${activeClip.name} (1)`, bufA);
    const clipB = createClipFromBuffer(`${activeClip.name} (2)`, bufB);

    const idx = clips.findIndex((c) => c.id === activeClip.id);
    const nextClips = [...clips.slice(0, idx), clipA, clipB, ...clips.slice(idx + 1)];
    pushHistory(nextClips, clipA.id);
    setSelection({ start: 0, end: clipA.buffer.duration });
    setCurrentTime(0);
  };

  const handleMergeAll = async () => {
    if (clips.length < 2) return;
    stopPlayback();
    setIsLoading(true);
    setErrorMsg(null);

    try {
      const mergedBuffer = await mergeClipsToBuffer(clips, crossfade);
      const mergedClip = createClipFromBuffer('Merged Mix', mergedBuffer);
      pushHistory([mergedClip], mergedClip.id);
      setPreviewMix(false);
      setCrossfade(0);
      setSelection({ start: 0, end: mergedBuffer.duration });
      setCurrentTime(0);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to merge clips.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleMoveClip = (id: string, dir: -1 | 1) => {
    const idx = clips.findIndex((c) => c.id === id);
    const targetIdx = idx + dir;
    if (idx < 0 || targetIdx < 0 || targetIdx >= clips.length) return;
    const next = [...clips];
    [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
    pushHistory(next, activeClipId);
  };

  const handleReorderClip = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    const fromIdx = clips.findIndex((c) => c.id === fromId);
    const toIdx = clips.findIndex((c) => c.id === toId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...clips];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    pushHistory(next, activeClipId);
  };

  const applySelectionPreset = (seconds: number) => {
    if (!activeClip || previewMix) return;
    const dur = activeClip.buffer.duration;
    const start = currentTime < dur - 0.1 ? currentTime : 0;
    const end = Math.min(dur, start + seconds);
    setSelection({ start, end });
  };

  const stopRecording = useCallback(() => {
    if (recordTimerRef.current !== null) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  }, []);

  const startRecording = async () => {
    if (isRecording) {
      stopRecording();
      return;
    }
    stopPlayback();
    setErrorMsg(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStreamRef.current = stream;
      recordedChunksRef.current = [];

      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        recordStreamRef.current?.getTracks().forEach((t) => t.stop());
        recordStreamRef.current = null;

        const blob = new Blob(recordedChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (blob.size === 0) return;

        setIsLoading(true);
        try {
          const ctx = getAudioContext();
          const arrayBuf = await blob.arrayBuffer();
          const audioBuf = await ctx.decodeAudioData(arrayBuf);
          const recName = `Recording ${clips.length + 1}`;
          const newClip = createClipFromBuffer(recName, audioBuf);
          const nextClips = [...clips, newClip];
          pushHistory(nextClips, newClip.id);
          setPreviewMix(false);
          setSelection({ start: 0, end: audioBuf.duration });
          setCurrentTime(0);
        } catch (err) {
          setErrorMsg(
            err instanceof Error
              ? `Could not decode recording: ${err.message}`
              : 'Failed to process recorded audio.'
          );
        } finally {
          setIsLoading(false);
          setRecordingSec(0);
        }
      };

      recorder.start(200);
      setIsRecording(true);
      setRecordingSec(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSec((s) => s + 1);
      }, 1000);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `Microphone access denied: ${err.message}`
          : 'Could not access microphone.'
      );
    }
  };

  const handleDuplicateClip = (id: string) => {
    const idx = clips.findIndex((c) => c.id === id);
    if (idx < 0) return;
    const orig = clips[idx];
    const copy: AudioClip = {
      ...orig,
      id: crypto.randomUUID(),
      name: `${orig.name} copy`,
    };
    const next = [...clips.slice(0, idx + 1), copy, ...clips.slice(idx + 1)];
    pushHistory(next, copy.id);
    setSelection({ start: 0, end: copy.buffer.duration });
    setCurrentTime(0);
  };

  const handleDeleteClip = (id: string) => {
    stopPlayback();
    const next = clips.filter((c) => c.id !== id);
    const nextActive = next[0]?.id ?? null;
    pushHistory(next, nextActive);
    if (next[0]) {
      setSelection({ start: 0, end: next[0].buffer.duration });
    } else {
      setSelection({ start: 0, end: 0 });
    }
    setCurrentTime(0);
  };

  const handleUpdateClip = (
    id: string,
    patch: Partial<Pick<AudioClip, 'fadeIn' | 'fadeOut' | 'gain' | 'karaoke'>>
  ) => {
    if (patch.karaoke !== undefined && isPlaying && id === activeClipId && !previewMix) {
      stopPlayback();
    }
    setClips((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const commitStartInput = () => {
    const parsed = parseTime(startInput);
    if (parsed !== null && parsed < selection.end - 0.05) {
      setSelection({ start: Math.max(0, parsed), end: selection.end });
    } else {
      setStartInput(formatTime(selection.start));
    }
  };

  const commitEndInput = () => {
    const parsed = parseTime(endInput);
    if (parsed !== null && parsed > selection.start + 0.05) {
      setSelection({ start: selection.start, end: Math.min(displayDuration, parsed) });
    } else {
      setEndInput(formatTime(selection.end));
    }
  };

  const canEditSelection =
    !previewMix &&
    activeClip !== null &&
    (selection.start > 0.01 || selection.end < activeClip.buffer.duration - 0.01);

  return (
    <div
      className="min-h-[100dvh] bg-[#0d0d0f] text-[#f4f4f6] flex flex-col overflow-x-hidden"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingOver(false);
        if (e.dataTransfer.files.length > 0) {
          void handleFiles(e.dataTransfer.files);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Minimal Top Bar */}
      <header className="border-b border-[#1d1d24] bg-[#0d0d0f]/90 backdrop-blur sticky top-0 z-30">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 sm:px-5 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#ff5c35] text-white shadow-sm">
              <AudioWaveform className="h-4 w-4" />
            </div>
            <span className="text-sm sm:text-base font-semibold tracking-tight truncate">SugarCut</span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void startRecording()}
              title={isRecording ? 'Stop Recording' : 'Record from Microphone'}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 py-2 text-xs font-medium transition cursor-pointer ${
                isRecording
                  ? 'border-red-500/60 bg-red-500/20 text-red-300 animate-pulse'
                  : 'border-[#23232a] bg-[#141419] text-[#e4e4ea] hover:border-[#343440] hover:bg-[#1c1c22]'
              }`}
            >
              <Mic className={`h-3.5 w-3.5 ${isRecording ? 'text-red-400' : 'text-[#ff5c35]'}`} />
              <span className={isRecording ? 'inline font-mono' : 'hidden sm:inline'}>
                {isRecording
                  ? `${String(Math.floor(recordingSec / 60)).padStart(2, '0')}:${String(recordingSec % 60).padStart(2, '0')}`
                  : 'Record'}
              </span>
            </button>

            {clips.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={history.length === 0}
                  title="Undo (Cmd+Z)"
                  className="rounded-lg border border-[#23232a] bg-[#141419] p-2 text-[#b4b4c0] transition hover:border-[#343440] hover:text-white disabled:opacity-30 cursor-pointer disabled:cursor-default"
                >
                  <Undo2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={redoStack.length === 0}
                  title="Redo (Cmd+Shift+Z)"
                  className="rounded-lg border border-[#23232a] bg-[#141419] p-2 text-[#b4b4c0] transition hover:border-[#343440] hover:text-white disabled:opacity-30 cursor-pointer disabled:cursor-default"
                >
                  <Redo2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-[#23232a] bg-[#141419] px-3 py-2 text-xs font-medium text-[#e4e4ea] transition hover:border-[#343440] hover:bg-[#1c1c22] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Track
                </button>
                <button
                  type="button"
                  onClick={() => setExportOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#ff5c35] px-3 sm:px-3.5 py-2 text-xs font-medium text-white transition hover:bg-[#ff6e4a] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export</span>
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-3 sm:px-5 py-4 sm:py-5">
        {errorMsg && (
          <div className="mb-4 flex items-center justify-between rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-red-300 hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {clips.length === 0 ? (
          /* Minimal Dropzone Empty State */
          <div
            onClick={() => fileInputRef.current?.click()}
            className={`group flex flex-col items-center justify-center rounded-2xl border border-dashed p-6 sm:p-12 text-center transition cursor-pointer ${isDraggingOver
                ? 'border-[#ff5c35] bg-[#ff5c35]/5'
                : 'border-[#282832] bg-[#121216] hover:border-[#3a3a48]'
              }`}
          >
            {isLoading ? (
              <Loader2 className="h-10 w-10 animate-spin text-[#ff5c35]" />
            ) : (
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#272730] bg-[#18181f] text-[#ff5c35] transition group-hover:scale-105">
                <Upload className="h-6 w-6" />
              </div>
            )}

            <h1 className="mt-5 text-lg font-medium text-[#f4f4f6]">
              {isLoading ? 'Decoding audio...' : 'Drop songs or audio clips here'}
            </h1>
            <p className="mt-1.5 max-w-md text-xs text-[#8e8e9a]">
              Cut, trim, split, and merge tracks right in your browser. Export lossless{' '}
              <span className="text-[#d4d4dc]">WAV</span> or{' '}
              <span className="text-[#d4d4dc]">MP3</span> with zero server uploads.
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[#ff5c35] px-4 py-2.5 text-xs font-medium text-white transition hover:bg-[#ff6e4a] cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                Choose Audio Files
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void startRecording();
                }}
                className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium transition cursor-pointer ${
                  isRecording
                    ? 'border-red-500/60 bg-red-500/20 text-red-300 animate-pulse'
                    : 'border-[#272730] bg-[#18181f] text-[#d4d4dc] hover:border-[#3a3a48] hover:text-white'
                }`}
              >
                <Mic className={`h-3.5 w-3.5 ${isRecording ? 'text-red-400' : 'text-[#ff5c35]'}`} />
                {isRecording ? `Stop (${recordingSec}s)` : 'Record Mic'}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleLoadDemo();
                }}
                className="inline-flex items-center gap-2 rounded-xl border border-[#272730] bg-[#18181f] px-4 py-2.5 text-xs font-medium text-[#d4d4dc] transition hover:border-[#3a3a48] hover:text-white cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#ff5c35]" />
                Load Demo Track
              </button>
            </div>

            <div className="mt-6 font-mono text-[11px] text-[#5e5e6a]">
              MP3 · WAV · M4A · AAC · OGG · FLAC
            </div>
          </div>
        ) : (
          /* Active Editor Workspace */
          <div className="space-y-4">
            {/* Top Mode & Info Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                {clips.length > 1 && (
                  <div className="inline-flex shrink-0 rounded-lg border border-[#23232a] bg-[#121216] p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        stopPlayback();
                        setPreviewMix(false);
                        if (activeClip) {
                          setSelection({ start: 0, end: activeClip.buffer.duration });
                          setCurrentTime(0);
                        }
                      }}
                      className={`rounded-md px-3 py-1 font-medium transition cursor-pointer ${!previewMix
                          ? 'bg-[#23232c] text-white'
                          : 'text-[#8e8e9a] hover:text-white'
                        }`}
                    >
                      Edit Clip
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        stopPlayback();
                        setPreviewMix(true);
                      }}
                      className={`rounded-md px-3 py-1 font-medium transition cursor-pointer ${previewMix
                          ? 'bg-[#ff5c35] text-white'
                          : 'text-[#8e8e9a] hover:text-white'
                        }`}
                    >
                      Preview Mix
                    </button>
                  </div>
                )}

                <span className="text-xs font-medium text-[#d4d4dc] truncate min-w-0">
                  {previewMix ? 'Merged Mix Preview' : activeClip?.name}
                </span>
              </div>

              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-xs text-[#8e8e9a]">
                  <ZoomIn className="h-3.5 w-3.5" />
                  <input
                    type="range"
                    min={1}
                    max={8}
                    step={0.5}
                    value={zoom}
                    onChange={(e) => setZoom(Number(e.target.value))}
                    className="w-20 cursor-pointer"
                  />
                  <span className="font-mono text-[11px] w-6">{zoom}x</span>
                </label>
              </div>
            </div>

            {/* Waveform Canvas */}
            {displayBuffer && (
              <WaveformEditor
                peaks={
                  previewMix
                    ? mixPreviewPeaks
                    : activeClip?.peaks ?? new Float32Array(0)
                }
                duration={displayDuration}
                currentTime={currentTime}
                selection={selection}
                fadeIn={previewMix ? 0 : activeClip?.fadeIn ?? 0}
                fadeOut={previewMix ? 0 : activeClip?.fadeOut ?? 0}
                zoom={zoom}
                onSeek={handleSeek}
                onSelectionChange={setSelection}
              />
            )}

            {/* Transport & Edit Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 rounded-xl border border-[#23232a] bg-[#121216] p-3 sm:p-3.5">
              {/* Transport */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={togglePlay}
                  title="Play / Pause (Space)"
                  className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#ff5c35] text-white transition hover:bg-[#ff6e4a] cursor-pointer"
                >
                  {isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <Play className="h-4 w-4 fill-current ml-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    stopPlayback();
                    setCurrentTime(0);
                  }}
                  title="Stop"
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#23232a] bg-[#18181f] text-[#b4b4c0] transition hover:text-white cursor-pointer"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                </button>

                <button
                  type="button"
                  onClick={() => setLoopSelection((l) => !l)}
                  title="Loop Selection"
                  className={`flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition cursor-pointer ${loopSelection
                      ? 'border-[#ff5c35]/60 bg-[#ff5c35]/15 text-[#ff7a59]'
                      : 'border-[#23232a] bg-[#18181f] text-[#8e8e9a] hover:text-white'
                    }`}
                >
                  <Repeat className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Loop</span>
                </button>

                <div className="ml-2 font-mono text-xs text-[#e4e4ea]">
                  {formatTime(currentTime)}
                  <span className="text-[#5e5e6a]"> / {formatTime(displayDuration)}</span>
                </div>
              </div>

              {/* Precision Selection Inputs */}
              {!previewMix && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <div className="flex items-center gap-1.5 rounded-lg border border-[#23232a] bg-[#0e0e12] px-2.5 py-1.5">
                    <span className="text-[10px] uppercase text-[#6f6f7b]">In</span>
                    <input
                      type="text"
                      value={startInput}
                      onChange={(e) => setStartInput(e.target.value)}
                      onBlur={commitStartInput}
                      onKeyDown={(e) => e.key === 'Enter' && commitStartInput()}
                      className="w-16 bg-transparent font-mono text-xs text-white outline-none"
                    />
                  </div>

                  <div className="flex items-center gap-1.5 rounded-lg border border-[#23232a] bg-[#0e0e12] px-2.5 py-1.5">
                    <span className="text-[10px] uppercase text-[#6f6f7b]">Out</span>
                    <input
                      type="text"
                      value={endInput}
                      onChange={(e) => setEndInput(e.target.value)}
                      onBlur={commitEndInput}
                      onKeyDown={(e) => e.key === 'Enter' && commitEndInput()}
                      className="w-16 bg-transparent font-mono text-xs text-white outline-none"
                    />
                  </div>

                  <span className="font-mono text-[11px] text-[#8e8e9a] px-1">
                    Δ {formatTime(Math.max(0, selection.end - selection.start))}
                  </span>

                  <div className="flex items-center gap-1 pl-1 border-l border-[#23232a]">
                    {[15, 30, 60].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => applySelectionPreset(sec)}
                        title={`Select ${sec} seconds from playhead`}
                        className="rounded-md border border-[#23232a] bg-[#18181f] px-2 py-1 font-mono text-[11px] text-[#9c9ca8] transition hover:border-[#ff5c35]/50 hover:text-white cursor-pointer"
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Edit Actions */}
              {!previewMix && (
                <div className="flex w-full sm:w-auto items-center gap-2">
                  <button
                    type="button"
                    disabled={!canEditSelection}
                    onClick={handleTrim}
                    title="Keep only selected region"
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#272730] bg-[#18181f] px-3 py-2 text-xs font-medium text-[#e4e4ea] transition hover:border-[#ff5c35]/60 hover:text-white disabled:opacity-35 cursor-pointer disabled:cursor-default"
                  >
                    <Crop className="h-3.5 w-3.5 text-[#ff5c35]" />
                    Trim
                  </button>

                  <button
                    type="button"
                    disabled={!canEditSelection}
                    onClick={handleCut}
                    title="Delete selected region and splice"
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#272730] bg-[#18181f] px-3 py-2 text-xs font-medium text-[#e4e4ea] transition hover:border-[#ff5c35]/60 hover:text-white disabled:opacity-35 cursor-pointer disabled:cursor-default"
                  >
                    <Scissors className="h-3.5 w-3.5 text-[#ff5c35]" />
                    Cut
                  </button>

                  <button
                    type="button"
                    onClick={handleSplit}
                    title="Split clip at playhead"
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#272730] bg-[#18181f] px-3 py-2 text-xs font-medium text-[#e4e4ea] transition hover:border-[#ff5c35]/60 hover:text-white cursor-pointer"
                  >
                    <SplitSquareHorizontal className="h-3.5 w-3.5 text-[#ff5c35]" />
                    Split
                  </button>
                </div>
              )}
            </div>

            {/* Multi-Clip Merge Timeline */}
            <ClipTimeline
              clips={clips}
              activeClipId={activeClipId}
              crossfade={crossfade}
              onSelectClip={handleSelectClip}
              onMoveClip={handleMoveClip}
              onReorderClip={handleReorderClip}
              onDuplicateClip={handleDuplicateClip}
              onDeleteClip={handleDeleteClip}
              onUpdateClip={handleUpdateClip}
              onCrossfadeChange={setCrossfade}
              onAddFilesClick={() => fileInputRef.current?.click()}
              onMergeAll={handleMergeAll}
            />
          </div>
        )}
      </main>

      {/* Export Modal */}
      <ExportModal
        isOpen={exportOpen}
        clips={clips}
        crossfade={crossfade}
        defaultFilename={
          clips.length === 1 ? clips[0].name : 'sugarcut-mix'
        }
        onClose={() => setExportOpen(false)}
      />
    </div>
  );
}

export default App;
