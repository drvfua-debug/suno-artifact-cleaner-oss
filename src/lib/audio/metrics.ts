import type { AudioBufferData, ChannelLevel } from "./types";

const EPS = 1e-12;
const CLIP_THRESHOLD = 0.999;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function ampToDb(value: number): number {
  return 20 * Math.log10(Math.max(EPS, Math.abs(value)));
}

export function dbToAmp(db: number): number {
  return Math.pow(10, db / 20);
}

export function peak(samples: Float32Array): number {
  let p = 0;
  for (let i = 0; i < samples.length; i++) p = Math.max(p, Math.abs(samples[i]));
  return p;
}

export function rms(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

export function mean(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i];
  return sum / samples.length;
}

export function mergeToMono(data: AudioBufferData, start = 0, end = data.channels[0]?.length ?? 0): Float32Array {
  const length = Math.max(0, end - start);
  const out = new Float32Array(length);
  if (!data.channels.length) return out;
  for (const channel of data.channels) {
    for (let i = 0; i < length; i++) out[i] += channel[start + i] ?? 0;
  }
  const gain = 1 / data.channels.length;
  for (let i = 0; i < length; i++) out[i] *= gain;
  return out;
}

export function clippingCount(samples: Float32Array, threshold = CLIP_THRESHOLD): number {
  let count = 0;
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]) >= threshold) count++;
  }
  return count;
}

export function estimateTruePeak(samples: Float32Array): number {
  // Approximate intersample peaks with 4x Catmull-Rom interpolation.
  let p = peak(samples);
  for (let i = 0; i < samples.length - 1; i++) {
    const p1 = samples[i];
    const p0 = samples[i - 1] ?? p1;
    const p2 = samples[i + 1];
    const p3 = samples[i + 2] ?? p2;
    for (let k = 1; k < 4; k++) {
      const t = k / 4;
      const t2 = t * t;
      const t3 = t2 * t;
      const interpolated = 0.5 * (
        2 * p1 +
        (-p0 + p2) * t +
        (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
        (-p0 + 3 * p1 - 3 * p2 + p3) * t3
      );
      p = Math.max(p, Math.abs(interpolated));
    }
  }
  return p;
}

// RMS approximation, not gated BS.1770. Average channel power, not signed amplitudes.
function loudnessFromRms(value: number): number {
  return ampToDb(value) - 0.691;
}

export function estimateLufs(samples: Float32Array): number {
  return loudnessFromRms(rms(samples));
}

export function estimatePlaybackLufs(channels: Float32Array[]): number {
  if (!channels[0]?.length) return -Infinity;
  const meanPower = channels.reduce((sum, channel) => sum + rms(channel) ** 2, 0) / channels.length;
  return loudnessFromRms(Math.sqrt(meanPower));
}

function levels(peakValue: number, power: number, sampleCount: number, clippedFrames: number) {
  const rmsValue = Math.sqrt(power / Math.max(1, sampleCount));
  return {
    peakDb: ampToDb(peakValue),
    rmsDb: ampToDb(rmsValue),
    crestFactor: peakValue / Math.max(EPS, rmsValue),
    estimatedLufs: loudnessFromRms(rmsValue),
    clippingCount: clippedFrames
  };
}

// Never meter a mono fold-down: one loud side can be attenuated or completely cancelled.
export function measureLevels({ channels, sampleRate }: AudioBufferData, chunkFrames: number) {
  if (!Number.isSafeInteger(chunkFrames) || chunkFrames < 1) throw new RangeError("Expected a positive chunk length.");
  const length = channels[0]?.length ?? 0;
  const chunks = [];
  const peaks = channels.map(() => 0);
  // Interpolate the whole channel once so a chunk boundary cannot hide an intersample peak.
  const channelLevels: ChannelLevel[] = channels.map((samples) => ({
    peakDb: ampToDb(0), estimatedTruePeakDb: ampToDb(estimateTruePeak(samples)),
    clippingCount: 0, firstClippingSec: null
  }));
  let totalPower = 0;
  let totalClips = 0;
  for (let start = 0; start < length; start += chunkFrames) {
    const end = Math.min(length, start + chunkFrames);
    let chunkPeak = 0;
    let power = 0;
    let clips = 0;
    for (let i = start; i < end; i++) {
      let framePeak = 0;
      for (let c = 0; c < channels.length; c++) {
        const value = Math.abs(channels[c][i] ?? 0);
        power += value * value;
        framePeak = Math.max(framePeak, value);
        peaks[c] = Math.max(peaks[c], value);
        if (value >= CLIP_THRESHOLD) {
          channelLevels[c].clippingCount++;
          channelLevels[c].firstClippingSec ??= i / sampleRate;
        }
      }
      // A simultaneous L/R hit is one affected frame, not two.
      if (framePeak >= CLIP_THRESHOLD) clips++;
      chunkPeak = Math.max(chunkPeak, framePeak);
    }
    totalPower += power;
    totalClips += clips;
    chunks.push(levels(chunkPeak, power, (end - start) * channels.length, clips));
  }
  channelLevels.forEach((channel, i) => { channel.peakDb = ampToDb(peaks[i]); });
  const overall = {
    ...levels(Math.max(0, ...peaks), totalPower, length * channels.length, totalClips),
    estimatedTruePeakDb: Math.max(ampToDb(0), ...channelLevels.map((channel) => channel.estimatedTruePeakDb)),
    channelLevels
  };
  return { overall, chunks };
}

export function dynamicRangeApprox(samples: Float32Array, frameSize = 2048): number {
  const values: number[] = [];
  for (let i = 0; i + frameSize <= samples.length; i += frameSize) {
    values.push(ampToDb(rms(samples.subarray(i, i + frameSize))));
  }
  if (values.length < 2) return 0;
  values.sort((a, b) => a - b);
  const low = values[Math.floor(values.length * 0.1)];
  const high = values[Math.floor(values.length * 0.95)];
  return high - low;
}

export function transientDensityApprox(samples: Float32Array): number {
  if (samples.length < 3) return 0;
  let hits = 0;
  let avg = 0;
  for (let i = 1; i < samples.length; i++) avg += Math.abs(samples[i] - samples[i - 1]);
  avg /= samples.length - 1;
  const threshold = avg * 4;
  for (let i = 1; i < samples.length; i++) {
    if (Math.abs(samples[i] - samples[i - 1]) > threshold) hits++;
  }
  return clamp((hits / samples.length) * 1000, 0, 100);
}

export function stereoWidthApprox(data: AudioBufferData, start: number, end: number): number {
  if (data.channels.length < 2) return 0;
  const left = data.channels[0].subarray(start, end);
  const right = data.channels[1].subarray(start, end);
  let side = 0;
  let mid = 0;
  for (let i = 0; i < left.length; i++) {
    const m = (left[i] + right[i]) * 0.5;
    const s = (left[i] - right[i]) * 0.5;
    mid += m * m;
    side += s * s;
  }
  return clamp(Math.sqrt(side / Math.max(EPS, mid)), 0, 2);
}
