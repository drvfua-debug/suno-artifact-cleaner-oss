import { describe, expect, it } from "vitest";
import { analyzeAudio } from "@/lib/audio/analysis";
import {
  applyHighPass, lookaheadSoftLimiterStereo, makeDifference, processAudio, removeDcOffset, simpleLimiter, simpleLimiterStereo
} from "@/lib/audio/dsp";
import { applyPreset, defaultParams } from "@/lib/audio/presets";
import { clippingCount, dbToAmp, mean, peak, rms } from "@/lib/audio/metrics";
import type { AudioBufferData } from "@/lib/audio/types";

function tone(freq: number, duration = 1, sampleRate = 44100, gain = 0.5): Float32Array {
  const out = new Float32Array(duration * sampleRate);
  for (let i = 0; i < out.length; i++) out[i] = gain * Math.sin(2 * Math.PI * freq * i / sampleRate);
  return out;
}

const zeroScoreSeverity = {
  harshness: { score: 0, raw: 0, overLimit: 0, saturated: false },
  sibilance: { score: 0, raw: 0, overLimit: 0, saturated: false },
  metallic: { score: 0, raw: 0, overLimit: 0, saturated: false },
  hiss: { score: 0, raw: 0, overLimit: 0, saturated: false },
  mud: { score: 0, raw: 0, overLimit: 0, saturated: false },
  clipping: { score: 0, raw: 0, overLimit: 0, saturated: false },
  truePeak: { score: 0, raw: 0, overLimit: 0, saturated: false },
  degradation: { score: 0, raw: 0, overLimit: 0, saturated: false },
  highFrequencyLoss: { score: 0, raw: 0, overLimit: 0, saturated: false }
};

describe("dsp", () => {
  it.each(["silence", "near peak", "high-frequency noise"])("keeps default repair safe: %s", (signal) => {
    const sampleRate = 48000;
    // Differentiate seeded noise to emphasize the upper band.
    let state = 7;
    let previous = 0;
    const left = Float32Array.from({ length: sampleRate }, (_, i) => {
      if (signal === "silence") return 0;
      if (signal === "near peak") return 0.998 * Math.sin(2 * Math.PI * 1000 * i / sampleRate);
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const next = state / 2 ** 32;
      const value = (next - previous) * 0.2;
      previous = next;
      return value;
    });
    const channels = [left, left.map((x) => x * 0.5)];
    const input = { sampleRate, channels };
    const before = analyzeAudio(input);
    const output = processAudio(input, defaultParams, before).audio;
    expect(output.sampleRate).toBe(sampleRate);
    expect(output.channels).toHaveLength(2);
    for (const channel of output.channels) {
      expect(channel).toHaveLength(sampleRate);
      expect(channel.every(Number.isFinite)).toBe(true);
      expect(clippingCount(channel)).toBe(0);
      expect(peak(channel)).toBeLessThanOrEqual(dbToAmp(defaultParams.truePeakCeilingDb) + 1e-7);
    }

    const after = analyzeAudio(output);
    expect(after.duration).toBe(before.duration);
    expect([after.estimatedLufs, after.peakDb, after.estimatedTruePeakDb].every(Number.isFinite)).toBe(true);
    if (signal === "silence") {
      expect(output.channels.map(peak)).toEqual([0, 0]);
      expect(after.estimatedLufs).toBe(before.estimatedLufs);
    } else {
      // The default chain reserves headroom; it does not normalize to target LUFS.
      expect(peak(output.channels[0])).toBeGreaterThan(peak(output.channels[1]));
      expect(peak(output.channels[1])).toBeGreaterThan(0);
      expect(after.estimatedLufs).toBeLessThan(before.estimatedLufs);
      expect(after.peakDb).toBeLessThan(before.peakDb);
    }
  });

  it("removes DC offset", () => {
    const input = new Float32Array([0.3, 0.4, 0.5, 0.6]);
    const out = removeDcOffset(input);
    expect(Math.abs(mean(out))).toBeLessThan(1e-6);
  });

  it("reduces low-frequency content after high-pass", () => {
    const input = tone(8, 2, 44100, 0.7);
    const out = applyHighPass(input, 44100, 20);
    expect(rms(out)).toBeLessThan(rms(input) * 0.7);
  });

  it("limiter prevents 0dBFS overs", () => {
    const input = new Float32Array([0, 1.4, -1.3, 0.8]);
    const out = simpleLimiter(input, -0.5);
    expect(peak(out)).toBeLessThanOrEqual(1);
  });

  it("passes a -12 dBFS stereo tone through the lookahead limiter bit for bit", () => {
    const input = [tone(440, 0.1, 48000, dbToAmp(-12)), tone(900, 0.1, 48000, dbToAmp(-12))];
    expect(lookaheadSoftLimiterStereo(input)).toEqual(input);
  });

  it.each([simpleLimiterStereo, lookaheadSoftLimiterStereo])("preserves stereo balance with %s", (limit) => {
    const left = Float32Array.of(0.4, 0.82, 1.4, 0.4);
    const right = Float32Array.of(0.2, -0.2, 0.2, 0.2);
    const [outLeft, outRight] = limit([left, right], -1);
    expect(outRight[2]).toBeLessThan(right[2]);
    expect(peak(outLeft)).toBeLessThanOrEqual(dbToAmp(-1) + 1e-7);
    for (let i = 0; i < left.length; i++) {
      expect(outLeft[i] / left[i]).toBeCloseTo(outRight[i] / right[i], 6);
    }
  });

  it("applies the lookahead gain before a peak and uses a linked soft knee", () => {
    const [left, right] = lookaheadSoftLimiterStereo(
      [Float32Array.of(0.83, 0.4, 1.4), Float32Array.of(0.2, 0.2, 0.2)],
      -1,
      1
    );
    expect(left[0]).toBeLessThan(0.83);
    expect(left[0] / Math.fround(0.83)).toBeCloseTo(right[0] / Math.fround(0.2), 6);
    expect(left[1]).toBeCloseTo(0.4 * dbToAmp(-1) / 1.4, 6);
  });

  it.each(["mono EQ", "stereo width"])("keeps temporal %s active across 0.25 s boundaries", (mode) => {
    const sampleRate = 48000;
    const frequency = mode === "mono EQ" ? 3700 : 6500;
    const signal = Float32Array.from({ length: sampleRate * 2 }, (_, i) => 0.4 * Math.cos(2 * Math.PI * frequency * i / sampleRate));
    const audio = { sampleRate, channels: mode === "mono EQ" ? [signal] : [signal, signal.map((value) => -value)] };
    const analysis = {
      ...analyzeAudio(audio),
      temporalProcessingCurve: [{
        startSec: 0, endSec: 2, harshnessReduction: 100, sibilanceReduction: 0, metallicReduction: 0,
        hissReduction: 0, mudReduction: 0, stereoWidthReduction: 100, outputGain: 0, limiterAmount: 0
      }]
    };
    const params = {
      ...defaultParams,
      repairAmount: 100,
      harshnessReduction: mode === "mono EQ" ? 100 : 0,
      stereoWidthReduction: mode === "stereo width" ? 100 : 0,
      toneLeveling: 0, bassEnhance: 0, vocalForward: 0, layeredSpectralRepair: 0, highTextureRepair: 0,
      highAirRecover: 0, vocalBody: 0, mixWarmth: 0, bypassLimiter: true
    };
    const staticOnly = processAudio(audio, { ...params, longSongDecayFix: false }, analysis).audio.channels[0];
    const temporal = processAudio(audio, { ...params, longSongDecayFix: true }, analysis).audio.channels[0];
    for (let boundary = sampleRate / 2; boundary < signal.length; boundary += sampleRate / 4) {
      expect(temporal[boundary] / staticOnly[boundary]).toBeLessThan(0.95);
      const derivative = (i: number) => temporal[i] - temporal[i - 1];
      expect(Math.abs(derivative(boundary))).toBeLessThan(0.15);
    }
  });

  it("applies artifact headroom before repair processing", () => {
    const sampleRate = 44100;
    const source = tone(440, 1, sampleRate, 0.5);
    const flatParams = {
      ...defaultParams,
      repairAmount: 0,
      harshnessReduction: 0,
      sibilanceReduction: 0,
      metallicReduction: 0,
      hissReduction: 0,
      mudReduction: 0,
      toneLeveling: 0,
      bassEnhance: 0,
      vocalForward: 0,
      stereoWidthReduction: 0,
      layeredSpectralRepair: 0,
      highTextureRepair: 0,
      highAirRecover: 0,
      outputGainDb: 0,
      truePeakCeilingDb: -0.1,
      longSongDecayFix: false
    };
    const withHeadroom = processAudio({ sampleRate, channels: [source] }, { ...flatParams, artifactHeadroomDb: -3 });
    const withoutHeadroom = processAudio({ sampleRate, channels: [source] }, { ...flatParams, artifactHeadroomDb: 0 });
    expect(withHeadroom.peakDb).toBeLessThan(withoutHeadroom.peakDb - 2.5);
    expect(withHeadroom.chain.some((item) => item.includes("Artifact safety headroom -3.0dB"))).toBe(true);
  });

  it("burns mobile player EQ preset into exported processing", () => {
    const sampleRate = 44100;
    const source = tone(64, 1, sampleRate, 0.12);
    const neutralParams = {
      ...defaultParams,
      repairAmount: 0,
      harshnessReduction: 0,
      sibilanceReduction: 0,
      metallicReduction: 0,
      hissReduction: 0,
      mudReduction: 0,
      toneLeveling: 0,
      bassEnhance: 0,
      vocalForward: 0,
      stereoWidthReduction: 0,
      layeredSpectralRepair: 0,
      highTextureRepair: 0,
      highAirRecover: 0,
      artifactHeadroomDb: 0,
      outputGainDb: 0,
      truePeakCeilingDb: -0.1,
      longSongDecayFix: false,
      mobileEqEnabled: true,
      mobileEqPresetId: "bass-boost",
      mobileEqStrength: 100,
      mobileEqDeharshEnabled: false
    };
    const result = processAudio({ sampleRate, channels: [source] }, neutralParams);
    expect(result.chain.some((item) => item.includes("Mobile player EQ Bass Boost 100%"))).toBe(true);
    expect(rms(result.audio.channels[0])).toBeGreaterThan(rms(source) * 1.45);
    expect(result.peakDb).toBeLessThanOrEqual(0);
  });

  it("burns mobile player de-harsh setting into exported processing", () => {
    const sampleRate = 44100;
    const source = tone(5600, 1, sampleRate, 0.2);
    const neutralParams = {
      ...defaultParams,
      repairAmount: 0,
      harshnessReduction: 0,
      sibilanceReduction: 0,
      metallicReduction: 0,
      hissReduction: 0,
      mudReduction: 0,
      toneLeveling: 0,
      bassEnhance: 0,
      vocalForward: 0,
      stereoWidthReduction: 0,
      layeredSpectralRepair: 0,
      highTextureRepair: 0,
      highAirRecover: 0,
      artifactHeadroomDb: 0,
      outputGainDb: 0,
      truePeakCeilingDb: -0.1,
      longSongDecayFix: false,
      mobileEqEnabled: false,
      mobileEqPresetId: "flat",
      mobileEqStrength: 100,
      mobileEqDeharshEnabled: true,
      mobileEqDeharshLevel: 5
    };
    const result = processAudio({ sampleRate, channels: [source] }, neutralParams);
    expect(result.chain.some((item) => item.includes("Mobile player de-harsh level 5"))).toBe(true);
    expect(rms(result.audio.channels[0])).toBeLessThan(rms(source) * 0.72);
  });

  it("separates removed and added monitor signals", () => {
    const sampleRate = 44100;
    const original: AudioBufferData = { sampleRate, channels: [new Float32Array([0.8, 0.2, -0.8, -0.2])] };
    const processed: AudioBufferData = { sampleRate, channels: [new Float32Array([0.4, 0.5, -0.4, -0.5])] };
    const removed = makeDifference(original, processed, "removed").channels[0];
    const added = makeDifference(original, processed, "added").channels[0];
    expect(removed[0]).toBeCloseTo(0.4);
    expect(removed[1]).toBeCloseTo(0);
    expect(removed[2]).toBeCloseTo(-0.4);
    expect(removed[3]).toBeCloseTo(0);
    expect(added[0]).toBeCloseTo(0);
    expect(added[1]).toBeCloseTo(0.3);
    expect(added[2]).toBeCloseTo(0);
    expect(added[3]).toBeCloseTo(-0.3);
  });

  it("Long Song Decay Fix makes later metallic/hiss reduction larger", () => {
    const sampleRate = 32000;
    const duration = 90;
    const left = new Float32Array(sampleRate * duration);
    for (let i = 0; i < left.length; i++) {
      const late = i / left.length > 2 / 3;
      left[i] = 0.2 * Math.sin(2 * Math.PI * 440 * i / sampleRate) + (late ? 0.13 * Math.sin(2 * Math.PI * 10500 * i / sampleRate) : 0);
    }
    const audio: AudioBufferData = { sampleRate, channels: [left] };
    const analysis = analyzeAudio(audio, 10);
    const result = processAudio(audio, { ...defaultParams, longSongDecayFix: true, metallicReduction: 80, hissReduction: 70 }, analysis);
    const first = result.temporalProcessingCurve[0];
    const last = result.temporalProcessingCurve[result.temporalProcessingCurve.length - 1];
    expect(last.metallicReduction).toBeGreaterThan(first.metallicReduction);
    expect(last.hissReduction).toBeGreaterThanOrEqual(first.hissReduction);
    expect(result.peakDb).toBeLessThanOrEqual(0);
  });

  it("vocal forward processing keeps output under 0dBFS", () => {
    const sampleRate = 44100;
    const center = tone(1200, 1, sampleRate, 0.35);
    const side = tone(3000, 1, sampleRate, 0.18);
    const left = new Float32Array(center.length);
    const right = new Float32Array(center.length);
    for (let i = 0; i < center.length; i++) {
      left[i] = center[i] + side[i];
      right[i] = center[i] - side[i];
    }
    const result = processAudio(
      { sampleRate, channels: [left, right] },
      { ...defaultParams, vocalForward: 100, outputGainDb: 1.5, truePeakCeilingDb: -0.8 }
    );
    expect(result.chain.some((item) => item.includes("Vocal image forward"))).toBe(true);
    expect(result.peakDb).toBeLessThanOrEqual(0);
  });

  it("temporal stereo width repair is included and keeps output under 0dBFS", () => {
    const sampleRate = 32000;
    const duration = 30;
    const length = sampleRate * duration;
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      const center = 0.25 * Math.sin(2 * Math.PI * 440 * t);
      const lateWideNoise = i > length / 2 ? 0.22 * Math.sin(2 * Math.PI * 11000 * t) : 0;
      left[i] = center + lateWideNoise;
      right[i] = center - lateWideNoise;
    }
    const result = processAudio(
      { sampleRate, channels: [left, right] },
      { ...defaultParams, stereoWidthReduction: 100, longSongDecayFix: true },
      {
        duration,
        sampleRate,
        channels: 2,
        peakDb: -6,
        rmsDb: -18,
        crestFactor: 4,
        dcOffset: 0,
        clippingCount: 0,
        estimatedTruePeakDb: -6,
        estimatedLufs: -18,
        shortTermLoudness: [],
        spectralCentroid: 0,
        spectralFlatness: 0,
        highFrequencyRatio: 0,
        bands: [],
        scores: { harshness: 0, sibilance: 0, metallic: 0, hiss: 0, mud: 0, clipping: 0, truePeak: 0, degradation: 0, highFrequencyLoss: 0 },
        scoreSeverity: zeroScoreSeverity,
        highRolloffHz: sampleRate / 2,
        highFrequencyLossScore: 0,
        timelineMetrics: [],
        referenceProfile: {
          startSec: 0,
          endSec: 10,
          avgRmsDb: -18,
          avgSpectralCentroid: 0,
          avgSpectralFlatness: 0,
          avgHighFrequencyRatio: 0,
          avgHarshnessEnergy: 0,
          avgSibilanceEnergy: 0,
          avgMetallicEnergy: 0,
          avgHissEnergy: 0,
          avgMudEnergy: 0,
          avgStereoWidth: 0,
          avgDynamicRange: 0
        },
        degradationSummary: { averageDegradationScore: 0, firstThirdScore: 0, middleThirdScore: 0, lastThirdScore: 0, maxScore: 0, maxScoreStartSec: 0, maxScoreEndSec: 0, primaryCause: "unknown", recommendedPreset: "none" },
        temporalProcessingCurve: [
          { startSec: 0, endSec: 10, harshnessReduction: 0, sibilanceReduction: 0, metallicReduction: 0, hissReduction: 0, mudReduction: 0, stereoWidthReduction: 0, outputGain: 0, limiterAmount: 0 },
          { startSec: 10, endSec: 20, harshnessReduction: 0, sibilanceReduction: 0, metallicReduction: 0, hissReduction: 40, mudReduction: 0, stereoWidthReduction: 80, outputGain: 0, limiterAmount: 0 },
          { startSec: 20, endSec: 30, harshnessReduction: 0, sibilanceReduction: 0, metallicReduction: 0, hissReduction: 70, mudReduction: 0, stereoWidthReduction: 100, outputGain: 0, limiterAmount: 0 }
        ],
        warnings: []
      }
    );
    expect(result.chain.some((item) => item.includes("Temporal stereo noise width repair"))).toBe(true);
    expect(result.peakDb).toBeLessThanOrEqual(0);
  });

  it("tone leveling and bass enhance are included and keep output under 0dBFS", () => {
    const sampleRate = 44100;
    const length = sampleRate * 2;
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      const level = i < length / 2 ? 0.12 : 0.42;
      const value = level * Math.sin(2 * Math.PI * 90 * t) + level * 0.35 * Math.sin(2 * Math.PI * 900 * t);
      left[i] = value;
      right[i] = value;
    }
    const result = processAudio(
      { sampleRate, channels: [left, right] },
      { ...defaultParams, toneLeveling: 100, bassEnhance: 100, outputGainDb: 1, truePeakCeilingDb: -0.7 }
    );
    expect(result.chain.some((item) => item.includes("Tone leveling"))).toBe(true);
    expect(result.chain.some((item) => item.includes("Bass enhance"))).toBe(true);
    expect(result.peakDb).toBeLessThanOrEqual(0);
  });

  it("WAV air recovery remains peak-safe when high-frequency loss is detected", () => {
    const sampleRate = 44100;
    const length = sampleRate * 2;
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      const value = 0.34 * Math.sin(2 * Math.PI * 520 * t) + 0.018 * Math.sin(2 * Math.PI * 15000 * t);
      left[i] = value;
      right[i] = value;
    }
    const audio: AudioBufferData = { sampleRate, channels: [left, right] };
    const analysis = analyzeAudio(audio, 10);
    const result = processAudio(
      audio,
      { ...defaultParams, repairAmount: 10, highTextureRepair: 0, highAirRecover: 18, truePeakCeilingDb: -0.8 },
      { ...analysis, highFrequencyLossScore: 90, scores: { ...analysis.scores, hiss: 4, metallic: 4, sibilance: 4, highFrequencyLoss: 90 } }
    );
    expect(result.chain.some((item) => item.includes("air recover 18%"))).toBe(true);
    expect(result.peakDb).toBeLessThanOrEqual(0);
  });

  it("Iris Fold Safe applies each repair control to the waveform", () => {
    const sampleRate = 44100;
    const source = tone(12000, 1, sampleRate, 0.08);
    const audio: AudioBufferData = { sampleRate, channels: [source] };
    const analysis = analyzeAudio(audio, 10);
    const preset = applyPreset(defaultParams, "iris-fold-safe");
    const result = processAudio(audio, preset, analysis);
    expect(result.irisFold?.mode).toBe("safe");
    expect(result.chain.some((item) => item.includes("Iris Fold Safe"))).toBe(true);
    expect(result.peakDb).toBeLessThanOrEqual(0);
    const flat = { ...preset, stftGateAmount: 0, highBandRebuild: 0, dynamicBandTame: 0 };
    const baseline = processAudio(audio, flat, analysis).audio.channels[0];
    for (const control of ["stftGateAmount", "highBandRebuild", "dynamicBandTame"] as const) {
      const changed = processAudio(audio, { ...flat, [control]: preset[control] }, analysis).audio.channels[0];
      expect(rms(changed.map((sample, i) => sample - baseline[i]))).toBeGreaterThan(0.0001);
    }
  });

  it("Iris Fold Open returns added and removed monitor layers for mono audio", () => {
    const sampleRate = 44100;
    const source = new Float32Array(sampleRate);
    for (let i = 0; i < source.length; i++) {
      const t = i / sampleRate;
      source[i] = 0.22 * Math.sin(2 * Math.PI * 440 * t) + 0.04 * Math.sin(2 * Math.PI * 13000 * t);
    }
    const audio: AudioBufferData = { sampleRate, channels: [source] };
    const analysis = {
      ...analyzeAudio(audio, 10),
      highFrequencyLossScore: 75
    };
    const result = processAudio(audio, { ...defaultParams, irisFoldMode: "open", safetyGuard: false }, analysis);
    expect(result.irisFold?.mode).toBe("open");
    expect(result.addedLayer?.channels.length).toBe(1);
    expect(result.removedLayer?.channels.length).toBe(1);
    expect(rms(result.addedLayer?.channels[0] ?? new Float32Array())).toBeGreaterThan(0);
    expect(result.peakDb).toBeLessThanOrEqual(0);
  });

  it("Iris Fold Open keeps stereo output finite and peak safe", () => {
    const sampleRate = 48000;
    const length = sampleRate;
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      const center = 0.2 * Math.sin(2 * Math.PI * 520 * t);
      const high = 0.035 * Math.sin(2 * Math.PI * 15500 * t);
      left[i] = center + high;
      right[i] = center - high * 0.7;
    }
    const audio: AudioBufferData = { sampleRate, channels: [left, right] };
    const analysis = {
      ...analyzeAudio(audio, 10),
      highFrequencyLossScore: 68
    };
    const result = processAudio(audio, { ...defaultParams, irisFoldMode: "open", safetyGuard: false }, analysis);
    expect(result.irisFold?.mode).toBe("open");
    expect(result.audio.channels.length).toBe(2);
    for (const channel of result.audio.channels) {
      for (const sample of channel) expect(Number.isFinite(sample)).toBe(true);
    }
    expect(result.peakDb).toBeLessThanOrEqual(0);
  });

  it("Iris Fold Open does not emit NaN or Infinity for silence", () => {
    const sampleRate = 44100;
    const audio: AudioBufferData = { sampleRate, channels: [new Float32Array(sampleRate)] };
    const analysis = analyzeAudio(audio, 10);
    const result = processAudio(audio, { ...defaultParams, irisFoldMode: "open", safetyGuard: false }, analysis);
    for (const channel of result.audio.channels) {
      for (const sample of channel) expect(Number.isFinite(sample)).toBe(true);
    }
    expect(result.irisFold?.mode).toBe("open");
    expect(result.peakDb).toBeLessThanOrEqual(0);
  });
});
