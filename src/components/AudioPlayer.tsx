"use client";

import { Download, FastForward, Pause, Play, Repeat, Rewind, Wand2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { makeDifference } from "@/lib/audio/dsp";
import { encodeWav } from "@/lib/audio/encodeWav";
import { clamp, dbToAmp, estimatePlaybackLufs } from "@/lib/audio/metrics";
import type { AudioBufferData, ProcessingResult } from "@/lib/audio/types";

type Mode = "original" | "processed" | "removed" | "added";

type Props = {
  original?: AudioBufferData;
  processed?: AudioBufferData;
  loop: { start: number; end: number } | undefined;
  setLoop: (loop: { start: number; end: number } | undefined) => void;
  loudnessMatch: boolean;
  outputFileName: string;
  onWavSaved: () => void;
  onProcess: () => void;
  busy: boolean;
  canProcess: boolean;
  hasPositiveEnhancements: boolean;
  result?: ProcessingResult;
};

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00";
  const min = Math.floor(seconds / 60);
  const sec = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${min}:${sec}`;
}

function downloadProcessedWav(processed: AudioBufferData, fileName: string) {
  const blob = encodeWav(processed, 16);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

function createAudioContext(): AudioContext {
  const AudioContextCtor = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextCtor) throw new Error("Web Audio API is not available in this browser.");
  return new AudioContextCtor();
}

export function AudioPlayer({ original, processed, loop, setLoop, loudnessMatch, outputFileName, onWavSaved, onProcess, busy, canProcess, hasPositiveEnhancements, result }: Props) {
  const [mode, setMode] = useState<Mode>("original");
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const ctxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const bufferCacheRef = useRef<Partial<Record<Mode, { data: AudioBufferData; buffer: AudioBuffer }>>>({});
  const startedAtRef = useRef(0);
  const offsetRef = useRef(0);
  const playingRef = useRef(false);
  const modeRef = useRef<Mode>("original");
  const positionRef = useRef(0);
  const previousLoop = useRef(loop);

  const removedBuf = useMemo(
    () => result?.removedLayer ?? (original && processed ? makeDifference(original, processed, "removed") : undefined),
    [result?.removedLayer, original, processed],
  );

  const addedBuf = useMemo(
    () => result?.addedLayer ?? (original && processed && hasPositiveEnhancements ? makeDifference(original, processed, "added") : undefined),
    [result?.addedLayer, hasPositiveEnhancements, original, processed],
  );

  const playbackMatchGain = useMemo(() => {
    if (!original || !processed || !loudnessMatch) return 1;
    const originalLufs = estimatePlaybackLufs(original.channels);
    const processedLufs = estimatePlaybackLufs(processed.channels);
    if (!Number.isFinite(originalLufs) || !Number.isFinite(processedLufs)) return 1;
    return dbToAmp(clamp(originalLufs - processedLufs, -8, 8));
  }, [original, processed, loudnessMatch]);

  const resolveActive = useCallback(
    (target: Mode) =>
      target === "processed" ? processed : target === "removed" ? removedBuf : target === "added" ? addedBuf : original,
    [original, processed, removedBuf, addedBuf],
  );

  const active = resolveActive(mode);
  const duration = active ? active.channels[0].length / active.sampleRate : 0;
  const loopAnchor = position >= duration ? 0 : position;

  // Keep refs in sync
  useEffect(() => { playingRef.current = playing; }, [playing]);
  useEffect(() => { modeRef.current = mode; }, [mode]);
  useEffect(() => { positionRef.current = position; }, [position]);

  const stop = useCallback(() => {
    try {
      sourceRef.current?.stop();
    } catch {
      // source may already be stopped
    }
    sourceRef.current?.disconnect();
    sourceRef.current = null;
    setPlaying(false);
  }, []);

  const getAudioContext = useCallback(async () => {
    const ctx = ctxRef.current ?? createAudioContext();
    ctxRef.current = ctx;
    if (ctx.state === "suspended") await ctx.resume();
    return ctx;
  }, []);

  const getCachedBuffer = useCallback((ctx: AudioContext, target: Mode, data: AudioBufferData) => {
    const cached = bufferCacheRef.current[target];
    if (cached?.data === data && cached.buffer.sampleRate === data.sampleRate) return cached.buffer;
    const buffer = ctx.createBuffer(data.channels.length, data.channels[0].length, data.sampleRate);
    data.channels.forEach((channel, index) => {
      const copy = new Float32Array(channel.length);
      copy.set(channel);
      buffer.copyToChannel(copy, index);
    });
    bufferCacheRef.current[target] = { data, buffer };
    return buffer;
  }, []);

  const play = useCallback(async (offset?: number, target?: Mode) => {
    const useTarget = target ?? modeRef.current;
    const useOffset = offset ?? positionRef.current;
    const nextActive = useTarget === "processed" ? processed : useTarget === "removed" ? removedBuf : useTarget === "added" ? addedBuf : original;
    if (!nextActive) return;
    stop();
    const ctx = await getAudioContext();
    const buffer = getCachedBuffer(ctx, useTarget, nextActive);
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    gain.gain.value = useTarget === "processed" ? playbackMatchGain : 1;
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(ctx.destination);
    const maxOffset = Math.max(0, buffer.duration - 0.05);
    const loopStart = Math.max(0, loop?.start ?? 0);
    const loopEnd = Math.min(buffer.duration, loop?.end ?? 0);
    source.loop = loopEnd > loopStart;
    if (source.loop) {
      source.loopStart = loopStart;
      source.loopEnd = loopEnd;
    }
    const startOffset = source.loop
      ? (useOffset >= loopStart && useOffset < loopEnd ? useOffset : loopStart)
      : clamp(useOffset, 0, maxOffset);
    source.start(0, startOffset);
    startedAtRef.current = ctx.currentTime;
    offsetRef.current = startOffset;
    sourceRef.current = source;
    setPosition(startOffset);
    setPlaying(true);
    source.onended = () => {
      if (sourceRef.current === source) setPlaying(false);
    };
  }, [addedBuf, getAudioContext, getCachedBuffer, loop, original, playbackMatchGain, processed, removedBuf, stop]);

  const seekTo = useCallback((nextPosition: number, keepPlaying = playingRef.current) => {
    if (!active) return;
    const max = Math.max(0, duration - 0.05);
    const bounded = Math.min(Math.max(0, nextPosition), max);
    setPosition(bounded);
    if (keepPlaying) void play(bounded, modeRef.current);
    else offsetRef.current = bounded;
  }, [active, duration, play]);

  const skip = useCallback((seconds: number) => {
    seekTo(positionRef.current + seconds, playingRef.current);
  }, [seekTo]);

  // The audio engine loops sample-accurately, even when the interval is throttled.
  useEffect(() => {
    const id = window.setInterval(() => {
      const ctx = ctxRef.current;
      if (!ctx || !playingRef.current) return;
      const pos = offsetRef.current + (ctx.currentTime - startedAtRef.current);
      const source = sourceRef.current;
      if (source?.loop && pos >= source.loopEnd) {
        setPosition(source.loopStart + (pos - source.loopStart) % (source.loopEnd - source.loopStart));
      } else setPosition(Math.min(pos, duration));
    }, 120);
    return () => window.clearInterval(id);
  }, [duration]);

  // Clear cache when source data changes
  useEffect(() => {
    bufferCacheRef.current = {};
    stop();
    setPosition(0);
    setLoop(undefined);
  }, [original, setLoop, stop]);

  // Selecting a new incident must seek there, even if the playhead is past it.
  useEffect(() => {
    if (previousLoop.current === loop) return;
    previousLoop.current = loop;
    if (loop) seekTo(loop.start);
    else if (playingRef.current && sourceRef.current?.loop) seekTo(positionRef.current);
  }, [loop, seekTo]);

  // Clear processed/difference cache when processed changes
  useEffect(() => {
    delete bufferCacheRef.current.processed;
    delete bufferCacheRef.current.removed;
    delete bufferCacheRef.current.added;
  }, [processed, removedBuf, addedBuf]);

  // Switch mode preserving position
  const switchMode = useCallback((next: Mode) => {
    const wasPlaying = playingRef.current;
    const pos = positionRef.current;
    stop();
    setMode(next);
    window.setTimeout(() => {
      if (wasPlaying) void play(pos, next);
    }, 0);
  }, [play, stop]);

  // If current mode becomes unavailable, fall back
  useEffect(() => {
    if (mode === "processed" && !processed) setMode("original");
    if (mode === "removed" && !removedBuf) setMode("original");
    if (mode === "added" && !addedBuf) setMode("original");
  }, [mode, processed, removedBuf, addedBuf]);

  const modeButtons: Array<{ id: Mode; label: string }> = [
    { id: "original", label: "Original" },
    { id: "processed", label: "Processed" },
    { id: "removed", label: "Removed" },
    { id: "added", label: "Added" },
  ];

  return (
    <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-slate-950/95 px-3 py-2 backdrop-blur sm:px-4">
      <div className="mx-auto grid max-w-[1600px] gap-2">
        {/* Row 1: Transport + Seek */}
        <div className="grid grid-cols-[42px_42px_42px_5rem_1fr] items-center gap-2 sm:grid-cols-[44px_44px_44px_5.75rem_1fr]">
          <button
            className="flex min-h-[44px] items-center justify-center rounded bg-slate-800 p-2 text-sky-200 disabled:opacity-40"
            onClick={() => skip(-10)}
            disabled={!active}
            title="10秒戻る"
          >
            <Rewind className="h-5 w-5" />
          </button>
          <button
            className="flex min-h-[44px] items-center justify-center rounded bg-sky-300 p-2 text-slate-950 disabled:opacity-40"
            onClick={() => (playing ? stop() : void play())}
            disabled={!active}
            title={playing ? "停止" : "再生"}
          >
            {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
          </button>
          <button
            className="flex min-h-[44px] items-center justify-center rounded bg-slate-800 p-2 text-sky-200 disabled:opacity-40"
            onClick={() => skip(10)}
            disabled={!active}
            title="10秒進む"
          >
            <FastForward className="h-5 w-5" />
          </button>
          <div className="whitespace-nowrap text-center text-xs text-muted sm:text-sm">
            {formatTime(position)} / {formatTime(duration)}
          </div>
          <input
            className="range min-w-0"
            type="range"
            min={0}
            max={Math.max(0, duration)}
            step={0.05}
            value={Math.min(position, duration)}
            disabled={!active}
            onChange={(event) => seekTo(Number(event.currentTarget.value), false)}
            onPointerUp={(event) => seekTo(Number((event.currentTarget as HTMLInputElement).value), playingRef.current)}
          />
        </div>

        {/* Row 2: Original / Processed / Removed / Added */}
        <div className="grid grid-cols-4 gap-2">
          {modeButtons.map((item) => {
            const disabled =
              item.id === "processed" ? !processed :
              item.id === "removed" ? !removedBuf :
              item.id === "added" ? !addedBuf :
              false;
            const active = mode === item.id;
            return (
              <button
                key={item.id}
                onClick={() => switchMode(item.id)}
                disabled={disabled}
                className={`min-h-[40px] rounded border text-xs font-semibold transition-colors sm:text-sm ${
                  active
                    ? "border-sky-400 bg-sky-400 text-slate-950"
                    : disabled
                      ? "border-line bg-slate-900 text-muted opacity-40"
                      : "border-line bg-slate-800 text-slate-200 hover:bg-slate-700"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Row 3: Loop / Apply / Save */}
        <div className="grid grid-cols-3 gap-2">
          <button
            className={`inline-flex min-h-[40px] items-center justify-center gap-1 rounded border px-2 py-1 text-xs font-semibold sm:text-sm ${
              loop
                ? "border-sky-400 bg-sky-400/20 text-sky-200"
                : "border-line text-slate-200"
            } disabled:opacity-40`}
            disabled={!original}
            onClick={() =>
              setLoop(
                loop
                  ? undefined
                  : { start: loopAnchor, end: Math.min(duration, loopAnchor + 10) },
              )
            }
          >
            <Repeat className="h-4 w-4 shrink-0" />
            <span className="truncate">
              {!loop ? "Loop" : loop.end - loop.start < 1
                ? `${(1000 * (loop.end - loop.start)).toFixed(0)} ms`
                : `${formatTime(loop.start)}-${formatTime(loop.end)}`}
            </span>
          </button>
          <button
            className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded bg-fuchsia-300 px-2 py-1 text-xs font-semibold text-slate-950 disabled:opacity-40 sm:text-sm"
            disabled={!canProcess || busy}
            onClick={onProcess}
          >
            <Wand2 className="h-4 w-4 shrink-0" />
            <span className="sm:hidden">適用</span>
            <span className="hidden sm:inline">現在の設定を適用</span>
          </button>
          <button
            className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded bg-emerald-300 px-2 py-1 text-xs font-semibold text-slate-950 disabled:opacity-40 sm:text-sm"
            disabled={!processed}
            onClick={() => {
              if (!processed) return;
              downloadProcessedWav(processed, outputFileName);
              onWavSaved();
            }}
          >
            <Download className="h-4 w-4 shrink-0" />
            <span>保存</span>
          </button>
        </div>
      </div>
    </div>
  );
}
