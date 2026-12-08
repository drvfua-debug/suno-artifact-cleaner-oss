import { makeTemporalCurve } from "./analysis";
import { makeHannWindow, fft } from "./stft";
import { ampToDb, clamp, dbToAmp, estimateLufs, peak } from "./metrics";
import type { AudioAnalysis, AudioBufferData, ProcessingParams, ProcessingResult } from "./types";

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

const FFT_SIZE = 2048;
const HOP_SIZE = 512;

function safeFrequency(sampleRate: number, freq: number): number {
  return clamp(freq, 20, Math.max(20, sampleRate * 0.48));
}

function highpass(sampleRate: number, freq: number, q = 0.707): Biquad {
  const w0 = (2 * Math.PI * safeFrequency(sampleRate, freq)) / sampleRate;
  const alpha = Math.sin(w0) / (2 * q);
  const cos = Math.cos(w0);
  const b0 = (1 + cos) / 2;
  const b1 = -(1 + cos);
  const b2 = (1 + cos) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

function peaking(sampleRate: number, freq: number, q: number, gainDb: number): Biquad {
  const a = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * safeFrequency(sampleRate, freq)) / sampleRate;
  const alpha = Math.sin(w0) / (2 * q);
  const cos = Math.cos(w0);
  const b0 = 1 + alpha * a;
  const b1 = -2 * cos;
  const b2 = 1 - alpha * a;
  const a0 = 1 + alpha / a;
  const a1 = -2 * cos;
  const a2 = 1 - alpha / a;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

function runBiquad(input: Float32Array, coeff: Biquad): Float32Array {
  const out = new Float32Array(input.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = Number.isFinite(input[i]) ? input[i] : 0;
    const y = coeff.b0 * x + coeff.b1 * x1 + coeff.b2 * x2 - coeff.a1 * y1 - coeff.a2 * y2;
    out[i] = Number.isFinite(y) ? y : 0;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
  }
  return out;
}

function removeDcOffset(input: Float32Array): Float32Array {
  let sum = 0;
  for (let i = 0; i < input.length; i++) sum += Number.isFinite(input[i]) ? input[i] : 0;
  const mean = sum / Math.max(1, input.length);
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = (Number.isFinite(input[i]) ? input[i] : 0) - mean;
  return out;
}

function estimateBufferLufs(channels: Float32Array[]): number {
  if (!channels.length || !channels[0].length) return -Infinity;
  const length = channels[0].length;
  const mono = new Float32Array(length);
  for (const channel of channels) {
    for (let i = 0; i < length; i++) mono[i] += (channel[i] ?? 0) / channels.length;
  }
  return estimateLufs(mono);
}

function applyGain(channels: Float32Array[], gain: number): Float32Array[] {
  return channels.map((channel) => {
    const out = new Float32Array(channel.length);
    for (let i = 0; i < channel.length; i++) out[i] = (Number.isFinite(channel[i]) ? channel[i] : 0) * gain;
    return out;
  });
}

function lookaheadLimiter(samples: Float32Array, ceilingDb = -1, lookaheadSamples = 256): Float32Array {
  const ceiling = dbToAmp(Math.min(ceilingDb, -0.01));
  const out = new Float32Array(samples.length);
  let gain = 1;
  for (let i = 0; i < samples.length; i++) {
    let futurePeak = 0;
    const end = Math.min(samples.length, i + lookaheadSamples);
    for (let j = i; j < end; j++) futurePeak = Math.max(futurePeak, Math.abs(samples[j] || 0));
    const target = futurePeak > ceiling ? ceiling / Math.max(1e-9, futurePeak) : 1;
    gain = target < gain ? target : Math.min(1, gain * 0.9992 + target * 0.0008);
    out[i] = clamp(Math.tanh(((samples[i] || 0) * gain) / ceiling) * ceiling, -ceiling, ceiling);
  }
  return out;
}

function frameRms(input: Float32Array, start: number, size: number): number {
  let sum = 0;
  for (let i = 0; i < size; i++) {
    const x = input[start + i] ?? 0;
    sum += x * x;
  }
  return Math.sqrt(sum / size);
}

function minMaskForFrequency(freq: number, amount: number): number {
  const open = clamp(amount, 0, 100) / 100;
  const base =
    freq >= 18000 ? 0.32 :
    freq >= 14000 ? 0.52 :
    freq >= 10000 ? 0.46 :
    freq >= 6000 ? 0.66 :
    1;
  return clamp(base + (1 - open) * 0.18, 0.24, 0.92);
}

function spectralGate(input: Float32Array, sampleRate: number, amount: number): { processed: Float32Array; removed: Float32Array } {
  if (input.length < HOP_SIZE || amount <= 0) {
    return { processed: new Float32Array(input), removed: new Float32Array(input.length) };
  }

  const window = makeHannWindow(FFT_SIZE);
  const starts: number[] = [];
  const energies: number[] = [];
  for (let start = 0; start < input.length; start += HOP_SIZE) {
    starts.push(start);
    energies.push(frameRms(input, start, FFT_SIZE));
  }
  const sorted = [...energies].sort((a, b) => a - b);
  const threshold = sorted[Math.max(0, Math.floor(sorted.length * 0.18) - 1)] ?? 0;
  const noiseProfile = new Float32Array(FFT_SIZE / 2 + 1);
  const noiseCounts = new Uint16Array(FFT_SIZE / 2 + 1);
  const real = new Float32Array(FFT_SIZE);
  const imag = new Float32Array(FFT_SIZE);

  for (let frame = 0; frame < starts.length; frame++) {
    if (energies[frame] > threshold * 1.2) continue;
    real.fill(0); imag.fill(0);
    const start = starts[frame];
    for (let i = 0; i < FFT_SIZE; i++) real[i] = (input[start + i] ?? 0) * window[i];
    fft(real, imag, false);
    for (let bin = 1; bin <= FFT_SIZE / 2; bin++) {
      const freq = (bin * sampleRate) / FFT_SIZE;
      if (freq < 6000) continue;
      noiseProfile[bin] += Math.hypot(real[bin], imag[bin]);
      noiseCounts[bin]++;
    }
  }

  for (let bin = 1; bin <= FFT_SIZE / 2; bin++) {
    noiseProfile[bin] = noiseCounts[bin] ? noiseProfile[bin] / noiseCounts[bin] : 0;
  }

  const out = new Float32Array(input.length);
  const weights = new Float32Array(input.length);
  const gateWet = clamp(0.72 + (amount / 100) * 0.28, 0.72, 1);

  for (let start = 0; start < input.length; start += HOP_SIZE) {
    real.fill(0); imag.fill(0);
    for (let i = 0; i < FFT_SIZE; i++) real[i] = (input[start + i] ?? 0) * window[i];
    fft(real, imag, false);

    let highMean = 0;
    let highCount = 0;
    for (let bin = 1; bin <= FFT_SIZE / 2; bin++) {
      const freq = (bin * sampleRate) / FFT_SIZE;
      if (freq >= 6000 && freq <= Math.min(20000, sampleRate / 2)) {
        highMean += Math.hypot(real[bin], imag[bin]);
        highCount++;
      }
    }
    highMean = highCount ? highMean / highCount : 0;

    for (let bin = 1; bin < FFT_SIZE / 2; bin++) {
      const freq = (bin * sampleRate) / FFT_SIZE;
      if (freq < 6000) continue;
      const mag = Math.hypot(real[bin], imag[bin]);
      const floor = noiseProfile[bin] || highMean * 0.42 || 1e-8;
      const overNoise = mag / Math.max(floor, 1e-8);
      const openness = clamp((overNoise - 1.18) / 4.2, 0, 1);
      const minMask = minMaskForFrequency(freq, amount);
      const softMask = minMask + (1 - minMask) * openness;
      const mask = 1 - (1 - softMask) * gateWet;
      real[bin] *= mask;
      imag[bin] *= mask;
      const mirror = FFT_SIZE - bin;
      real[mirror] *= mask;
      imag[mirror] *= mask;
    }

    fft(real, imag, true);
    for (let i = 0; i < FFT_SIZE; i++) {
      const index = start + i;
      if (index < input.length) {
        const w = window[i];
        out[index] += real[i] * w;
        weights[index] += w * w;
      }
    }
  }

  const removed = new Float32Array(input.length);
  for (let i = 0; i < out.length; i++) {
    out[i] = weights[i] > 1e-8 ? out[i] / weights[i] : input[i];
    removed[i] = clamp((input[i] ?? 0) - out[i], -1, 1);
  }
  return { processed: out, removed };
}

function highBandRebuild(input: Float32Array, sampleRate: number, params: ProcessingParams, analysis?: AudioAnalysis): Float32Array {
  const loss = clamp((analysis?.highFrequencyLossScore ?? 0) / 100, 0, 1);
  const control = clamp(Math.max(params.highBandRebuild ?? 0, 55), 0, 100) / 100;
  if (loss < 0.16 && control < 0.2) return new Float32Array(input.length);
  let band = runBiquad(input, highpass(sampleRate, 7600, 0.72));
  band = runBiquad(band, peaking(sampleRate, 10200, 0.9, 3.2));
  const shaped = new Float32Array(input.length);
  const drive = 1.2 + loss * 1.6 + control * 0.8;
  for (let i = 0; i < input.length; i++) {
    const x = band[i] * drive;
    shaped[i] = Math.tanh(x) - band[i] * 0.72;
  }
  let layer = runBiquad(shaped, highpass(sampleRate, 11800, 0.8));
  layer = runBiquad(layer, peaking(sampleRate, 15200, 0.75, 4.2));
  const wet = clamp((0.08 + loss * 0.12 + control * 0.05), 0.08, 0.25);
  let power = 0;
  let max = 0;
  for (let i = 0; i < layer.length; i++) {
    layer[i] *= wet;
    power += layer[i] * layer[i];
    max = Math.max(max, Math.abs(layer[i]));
  }
  const rms = Math.sqrt(power / Math.max(1, layer.length));
  const rmsLimit = dbToAmp(-20);
  const peakLimit = dbToAmp(-10);
  const gain = Math.min(1, rms > rmsLimit ? rmsLimit / rms : 1, max > peakLimit ? peakLimit / max : 1);
  if (gain < 1) {
    for (let i = 0; i < layer.length; i++) layer[i] *= gain;
  }
  return layer;
}

function dynamicBandTame(input: Float32Array, sampleRate: number, params: ProcessingParams, analysis?: AudioAnalysis): Float32Array {
  const amount = clamp(Math.max(params.dynamicBandTame ?? 0, 58), 0, 100) / 100;
  const sibilance = clamp((analysis?.scores.sibilance ?? 45) / 100, 0, 1);
  const metallic = clamp((analysis?.scores.metallic ?? 45) / 100, 0, 1);
  const hiss = clamp((analysis?.scores.hiss ?? 45) / 100, 0, 1);
  const sibCut = -(1 + sibilance * 1.6) * amount;
  const glassCut = -(3 + Math.max(metallic, hiss) * 3) * amount;
  const edgeCut = -(6 + hiss * 5) * amount;
  let out = runBiquad(input, peaking(sampleRate, 6600, 1.7, sibCut));
  out = runBiquad(out, peaking(sampleRate, 11800, 1.0, glassCut));
  out = runBiquad(out, peaking(sampleRate, safeFrequency(sampleRate, 19000), 0.55, edgeCut));
  return out;
}

export function processIrisFoldOpen(
  data: AudioBufferData,
  params: ProcessingParams,
  analysis?: AudioAnalysis
): ProcessingResult {
  const sampleRate = data.sampleRate;
  const stftGateAmount = clamp(Math.max(params.stftGateAmount ?? 0, 72), 0, 100);
  const highBandRebuildAmount = clamp(Math.max(params.highBandRebuild ?? 0, 55), 0, 100);
  const dynamicBandTameAmount = clamp(Math.max(params.dynamicBandTame ?? 0, 62), 0, 100);
  const openParams = {
    ...params,
    stftGateAmount,
    highBandRebuild: highBandRebuildAmount,
    dynamicBandTame: dynamicBandTameAmount,
    masteringEnabled: true,
    autoLoudness: true,
    targetLufs: -14,
    truePeakCeilingDb: -1,
    lookaheadLimiter: true
  };

  let removedLayer: Float32Array[] = data.channels.map((channel) => new Float32Array(channel.length));
  let addedLayer: Float32Array[] = data.channels.map((channel) => new Float32Array(channel.length));
  let channels: Float32Array[] = data.channels.map((channel, index) => {
    const cleaned = runBiquad(removeDcOffset(channel), highpass(sampleRate, 20));
    const gated = spectralGate(cleaned, sampleRate, stftGateAmount);
    let tamed = dynamicBandTame(gated.processed, sampleRate, openParams, analysis);
    const layer = highBandRebuild(tamed, sampleRate, openParams, analysis);
    const out = new Float32Array(tamed.length);
    for (let i = 0; i < out.length; i++) {
      out[i] = (Number.isFinite(tamed[i]) ? tamed[i] : 0) + (Number.isFinite(layer[i]) ? layer[i] : 0);
      removedLayer[index][i] = clamp((cleaned[i] ?? 0) - (tamed[i] ?? 0), -1, 1);
      addedLayer[index][i] = clamp(layer[i] ?? 0, -1, 1);
    }
    return out;
  });

  const currentLufs = estimateBufferLufs(channels);
  if (Number.isFinite(currentLufs)) {
    const gain = dbToAmp(clamp(-14 - currentLufs, -8, 6));
    channels = applyGain(channels, gain);
    removedLayer = applyGain(removedLayer, gain);
    addedLayer = applyGain(addedLayer, gain);
  }

  const lookahead = Math.floor(sampleRate * 0.006);
  channels = channels.map((channel) => lookaheadLimiter(channel, -1, lookahead));
  removedLayer = removedLayer.map((channel) => lookaheadLimiter(channel, -1, lookahead));
  addedLayer = addedLayer.map((channel) => lookaheadLimiter(channel, -1, lookahead));
  const maxPeak = Math.max(0, ...channels.map((channel) => peak(channel)));

  return {
    audio: { sampleRate, channels },
    chain: [
      "Iris Fold Open: DC offset removal",
      "Iris Fold Open: 20Hz high-pass",
      "Iris Fold Open: STFT spectral gate 2048/512",
      "Iris Fold Open: high-band rebuild",
      "Iris Fold Open: dynamic band tame",
      "Iris Fold Open: -14 LUFS approximate finalize",
      "Iris Fold Open: lookahead true peak limiter"
    ],
    peakDb: ampToDb(maxPeak),
    temporalProcessingCurve: analysis?.temporalProcessingCurve ?? makeTemporalCurve(analysis?.timelineMetrics ?? []),
    addedLayer: { sampleRate, channels: addedLayer },
    removedLayer: { sampleRate, channels: removedLayer },
    irisFold: {
      enabled: true,
      mode: "open",
      safetyGuard: false,
      stftGateAmount,
      highBandRebuild: highBandRebuildAmount,
      dynamicBandTame: dynamicBandTameAmount,
      targetLufs: -14,
      truePeakCeilingDb: -1
    }
  };
}
