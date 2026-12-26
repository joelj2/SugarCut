import React, { useEffect, useRef, useState, useCallback } from 'react';
import type { SelectionRange } from '../audio/types';
import { formatTime } from '../audio/engine';

interface WaveformEditorProps {
  peaks: Float32Array;
  duration: number;
  currentTime: number;
  selection: SelectionRange;
  fadeIn: number;
  fadeOut: number;
  zoom: number;
  onSeek: (time: number) => void;
  onSelectionChange: (sel: SelectionRange) => void;
}

type DragMode = 'none' | 'start' | 'end' | 'new' | 'seek';

export const WaveformEditor: React.FC<WaveformEditorProps> = ({
  peaks,
  duration,
  currentTime,
  selection,
  fadeIn,
  fadeOut,
  zoom,
  onSeek,
  onSelectionChange,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [dragMode, setDragMode] = useState<DragMode>('none');
  const dragAnchorRef = useRef<number>(0);
  const [containerWidth, setContainerWidth] = useState<number>(320);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(Math.max(200, Math.floor(entry.contentRect.width)));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const canvasWidth = Math.max(containerWidth, Math.floor(containerWidth * zoom));
  const canvasHeight = containerWidth < 520 ? 156 : 184;

  const timeToX = useCallback(
    (t: number) => (duration > 0 ? (t / duration) * canvasWidth : 0),
    [duration, canvasWidth]
  );

  const xToTime = useCallback(
    (x: number) => {
      if (duration <= 0 || canvasWidth <= 0) return 0;
      return Math.max(0, Math.min(duration, (x / canvasWidth) * duration));
    },
    [duration, canvasWidth]
  );

  // Draw waveform, fades, selection, ruler, and playhead
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = canvasWidth * dpr;
    canvas.height = canvasHeight * dpr;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    // Background
    ctx.fillStyle = '#121216';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    const rulerHeight = 24;
    const waveTop = rulerHeight + 6;
    const waveHeight = canvasHeight - waveTop - 10;
    const midY = waveTop + waveHeight / 2;

    // Subtle center line
    ctx.strokeStyle = '#1f1f26';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(canvasWidth, midY);
    ctx.stroke();

    // Time ruler
    ctx.fillStyle = '#16161b';
    ctx.fillRect(0, 0, canvasWidth, rulerHeight);
    ctx.strokeStyle = '#23232a';
    ctx.beginPath();
    ctx.moveTo(0, rulerHeight);
    ctx.lineTo(canvasWidth, rulerHeight);
    ctx.stroke();

    if (duration > 0) {
      const targetTicks = Math.max(4, Math.floor(canvasWidth / 110));
      const rawStep = duration / targetTicks;
      const niceSteps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
      const step = niceSteps.find((s) => s >= rawStep) ?? 60;

      ctx.fillStyle = '#6f6f7b';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textBaseline = 'middle';

      for (let t = 0; t <= duration; t += step) {
        const x = timeToX(t);
        ctx.strokeStyle = '#2a2a33';
        ctx.beginPath();
        ctx.moveTo(x, rulerHeight - 6);
        ctx.lineTo(x, rulerHeight);
        ctx.stroke();

        const label = formatTime(t).slice(0, 5);
        if (x + 36 < canvasWidth) {
          ctx.fillText(label, x + 4, rulerHeight / 2);
        }
      }
    }

    // Selection background
    const selStartX = timeToX(selection.start);
    const selEndX = timeToX(selection.end);
    if (selEndX > selStartX) {
      ctx.fillStyle = 'rgba(255, 92, 53, 0.10)';
      ctx.fillRect(selStartX, waveTop, selEndX - selStartX, waveHeight);
    }

    // Waveform bars
    const barWidth = 2;
    const barGap = 1;
    const stride = barWidth + barGap;
    const numBars = Math.floor(canvasWidth / stride);

    for (let i = 0; i < numBars; i++) {
      const x = i * stride;
      const t = xToTime(x + barWidth / 2);
      const peakIdx = Math.min(
        peaks.length - 1,
        Math.floor((i / Math.max(1, numBars)) * peaks.length)
      );
      let amp = peaks[peakIdx] ?? 0;

      // Apply visual fade envelope
      if (fadeIn > 0 && t < fadeIn) {
        amp *= t / fadeIn;
      }
      if (fadeOut > 0 && t > duration - fadeOut) {
        amp *= Math.max(0, (duration - t) / fadeOut);
      }

      const barH = Math.max(2, amp * (waveHeight * 0.9));
      const inSelection = t >= selection.start && t <= selection.end;
      const isPlayed = t <= currentTime;

      if (inSelection) {
        ctx.fillStyle = isPlayed ? '#ff7a59' : '#ff5c35';
      } else {
        ctx.fillStyle = isPlayed ? '#7e7e8c' : '#3a3a44';
      }

      ctx.fillRect(x, midY - barH / 2, barWidth, barH);
    }

    // Selection handles
    const drawHandle = (x: number, isLeft: boolean) => {
      ctx.strokeStyle = '#ff5c35';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, rulerHeight);
      ctx.lineTo(x, canvasHeight);
      ctx.stroke();

      // Handle pill
      ctx.fillStyle = '#ff5c35';
      const pillW = 8;
      const pillH = 22;
      const pillX = isLeft ? x : x - pillW;
      ctx.beginPath();
      ctx.roundRect(pillX, midY - pillH / 2, pillW, pillH, 3);
      ctx.fill();
    };

    if (duration > 0) {
      drawHandle(selStartX, true);
      drawHandle(selEndX, false);
    }

    // Playhead
    if (duration > 0) {
      const playX = timeToX(currentTime);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(playX, rulerHeight);
      ctx.lineTo(playX, canvasHeight);
      ctx.stroke();

      // Playhead cap
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(playX - 5, rulerHeight);
      ctx.lineTo(playX + 5, rulerHeight);
      ctx.lineTo(playX, rulerHeight + 7);
      ctx.closePath();
      ctx.fill();
    }
  }, [peaks, duration, currentTime, selection, fadeIn, fadeOut, canvasWidth, canvasHeight, timeToX, xToTime]);

  const getLocalX = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(canvasWidth, e.clientX - rect.left));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (duration <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const x = getLocalX(e);
    const rect = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - rect.top;

    const startX = timeToX(selection.start);
    const endX = timeToX(selection.end);

    // Clicking on the top ruler always seeks
    if (y <= 24) {
      setDragMode('seek');
      onSeek(xToTime(x));
      return;
    }

    // Check handle proximity (12px tolerance)
    if (Math.abs(x - startX) <= 12) {
      setDragMode('start');
      return;
    }
    if (Math.abs(x - endX) <= 12) {
      setDragMode('end');
      return;
    }

    const clickedTime = xToTime(x);
    dragAnchorRef.current = clickedTime;
    setDragMode('new');
    onSeek(clickedTime);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragMode === 'none' || duration <= 0) return;
    const x = getLocalX(e);
    const t = xToTime(x);

    if (dragMode === 'seek') {
      onSeek(t);
    } else if (dragMode === 'start') {
      const clamped = Math.min(t, selection.end - 0.05);
      onSelectionChange({ start: Math.max(0, clamped), end: selection.end });
    } else if (dragMode === 'end') {
      const clamped = Math.max(t, selection.start + 0.05);
      onSelectionChange({ start: selection.start, end: Math.min(duration, clamped) });
    } else if (dragMode === 'new') {
      const anchor = dragAnchorRef.current;
      if (Math.abs(t - anchor) > 0.03) {
        onSelectionChange({
          start: Math.min(anchor, t),
          end: Math.max(anchor, t),
        });
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragMode !== 'none') {
      e.currentTarget.releasePointerCapture(e.pointerId);
      setDragMode('none');
    }
  };

  return (
    <div className="relative rounded-xl border border-[#23232a] bg-[#121216] overflow-hidden">
      <div
        ref={scrollRef}
        className="w-full overflow-x-auto overflow-y-hidden select-none"
      >
        <canvas
          ref={canvasRef}
          style={{ width: `${canvasWidth}px`, height: `${canvasHeight}px` }}
          className="block cursor-crosshair touch-none"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
        />
      </div>
    </div>
  );
};
