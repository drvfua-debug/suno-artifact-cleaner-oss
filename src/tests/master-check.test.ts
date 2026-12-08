import { describe, expect, it } from "vitest";
import { buildFinishCheck, buildMasterCheckReport, buildMasterCheckScore, compareAnalyses } from "@/lib/audio/masterCheck";
import type { AudioAnalysis, ScoreSeverity, TimelineMetric } from "@/lib/audio/types";

function severity(raw: number) {
  return {
    score: Math.max(0, Math.min(100, raw)),
    raw,
    overLimit: Math.max(0, raw - 100),
    saturated: raw > 100
  };
}

function makeSeverity(scores: AudioAnalysis["scores"], highFrequencyLossScore: number): ScoreSeverity {
  return {
    harshness: severity(scores.harshness),
    sibilance: severity(scores.sibilance),
    metallic: severity(scores.metallic),
    hiss: severity(scores.hiss),
    mud: severity(scores.mud),
    clipping: severity(scores.clipping),
    truePeak: severity(scores.truePeak),
    degradation: severity(scores.degradation),
    highFrequencyLoss: severity(highFrequencyLossScore)
  };
}

function makeTimeline(score: number): TimelineMetric[] {
  return [
    {
      startSec: 0,
      endSec: 10,
      peakDb: -5,
      rmsDb: -18,
      crestFactor: 8,
      estimatedLufs: -18.8,
      clippingCount: 0,
      spectralCentroid: 2400,
      spectralFlatness: 0.22,
      highFrequencyRatio: 0.18,
      harshnessEnergy: 0.1,
      sibilanceEnergy: 0.08,
      metallicEnergy: 0.05,
      hissEnergy: 0.04,
      mudEnergy: 0.08,
      stereoWidth: 0.45,
      transientDensity: 8,
      dynamicRange: 9,
      degradationScore: score,
      degradationRawScore: score,
      recommendedRepairAmount: score
    }
  ];
}

function makeAnalysis(overrides: Partial<AudioAnalysis> = {}): AudioAnalysis {
  const scores = overrides.scores ?? {
    harshness: 24,
    sibilance: 22,
    metallic: 18,
    hiss: 16,
    mud: 24,
    clipping: 0,
    truePeak: 12,
    degradation: 18,
    highFrequencyLoss: 18
  };
  const highFrequencyLossScore = overrides.highFrequencyLossScore ?? scores.highFrequencyLoss;
  return {
    duration: 180,
    sampleRate: 44100,
    channels: 2,
    peakDb: -4.8,
    rmsDb: -18,
    crestFactor: 8.4,
    dcOffset: 0,
    clippingCount: 0,
    estimatedTruePeakDb: -4.4,
    estimatedLufs: -18.7,
    shortTermLoudness: [-19, -18, -18.5],
    spectralCentroid: 2600,
    spectralFlatness: 0.2,
    highFrequencyRatio: 0.18,
    highRolloffHz: 17200,
    highFrequencyLossScore,
    bands: [],
    scores,
    scoreSeverity: overrides.scoreSeverity ?? makeSeverity(scores, highFrequencyLossScore),
    timelineMetrics: overrides.timelineMetrics ?? makeTimeline(scores.degradation),
    referenceProfile: {
      startSec: 20,
      endSec: 60,
      avgRmsDb: -18,
      avgSpectralCentroid: 2500,
      avgSpectralFlatness: 0.2,
      avgHighFrequencyRatio: 0.18,
      avgHarshnessEnergy: 0.12,
      avgSibilanceEnergy: 0.08,
      avgMetallicEnergy: 0.05,
      avgHissEnergy: 0.04,
      avgMudEnergy: 0.08,
      avgStereoWidth: 0.45,
      avgDynamicRange: 9.2
    },
    degradationSummary: {
      averageDegradationScore: scores.degradation,
      firstThirdScore: 14,
      middleThirdScore: scores.degradation,
      lastThirdScore: scores.degradation,
      maxScore: scores.degradation,
      averageRawDegradationScore: scores.degradation,
      maxRawScore: scores.degradation,
      maxRawScoreStartSec: 70,
      maxRawScoreEndSec: 80,
      maxScoreStartSec: 70,
      maxScoreEndSec: 80,
      primaryCause: "unknown",
      recommendedPreset: "none"
    },
    temporalProcessingCurve: [],
    warnings: [],
    ...overrides
  };
}

describe("master check", () => {
  it("builds a deterministic finish check score and advice", () => {
    const analysis = makeAnalysis({
      estimatedTruePeakDb: -0.3,
      scores: {
        harshness: 55,
        sibilance: 52,
        metallic: 38,
        hiss: 62,
        mud: 30,
        clipping: 0,
        truePeak: 64,
        degradation: 58,
        highFrequencyLoss: 20
      }
    });
    const first = buildFinishCheck(analysis);
    const second = buildFinishCheck(analysis);
    expect(first.score.total).toBe(second.score.total);
    expect(first.advice.some((item) => item.id === "true-peak-headroom")).toBe(true);
    expect(first.advice.some((item) => item.id === "hiss")).toBe(true);
  });

  it("flags a safer, clean master as publish-ready", () => {
    const analysis = makeAnalysis();
    const result = buildFinishCheck(analysis);
    expect(result.score.total).toBeGreaterThan(70);
    expect(result.publishReadiness).not.toBe("needs_repair");
  });

  it("compares before and after noise/loudness changes", () => {
    const before = makeAnalysis();
    const after = makeAnalysis({
      rmsDb: -14,
      estimatedLufs: -14.7,
      peakDb: -0.7,
      estimatedTruePeakDb: -0.4,
      crestFactor: 5.8,
      scores: {
        harshness: 34,
        sibilance: 36,
        metallic: 42,
        hiss: 58,
        mud: 26,
        clipping: 0,
        truePeak: 62,
        degradation: 48,
        highFrequencyLoss: 22
      }
    });
    const comparison = compareAnalyses(before, after, 12);
    expect(comparison.deltas.estimatedLufsDelta).toBeGreaterThan(3);
    expect(comparison.deltas.hissDelta).toBeGreaterThan(30);
    expect(comparison.alignment.offsetMs).toBe(12);
    expect(comparison.advice.some((item) => item.id === "after-added-high-noise")).toBe(true);
  });

  it("reports improvement when high artifacts go down", () => {
    const before = makeAnalysis({
      scores: {
        harshness: 62,
        sibilance: 58,
        metallic: 61,
        hiss: 70,
        mud: 30,
        clipping: 0,
        truePeak: 28,
        degradation: 66,
        highFrequencyLoss: 20
      }
    });
    const after = makeAnalysis({
      scores: {
        harshness: 42,
        sibilance: 39,
        metallic: 35,
        hiss: 44,
        mud: 31,
        clipping: 0,
        truePeak: 28,
        degradation: 38,
        highFrequencyLoss: 24
      }
    });
    const comparison = compareAnalyses(before, after);
    expect(comparison.deltas.hissDelta).toBeLessThan(0);
    expect(comparison.afterScore.total).toBeGreaterThan(comparison.beforeScore.total);
    expect(comparison.advice.some((item) => item.id === "after-reduced-high-noise")).toBe(true);
  });

  it("includes compare and finish sections in master check report", () => {
    const before = makeAnalysis();
    const after = makeAnalysis({ scores: { ...before.scores, hiss: 12 } });
    const comparison = compareAnalyses(before, after);
    const finishCheck = buildFinishCheck(after);
    const report = buildMasterCheckReport({
      mode: "compare",
      sourceFilename: "demo.wav",
      analysis: before,
      processedAnalysis: after,
      beforeAnalysis: before,
      afterAnalysis: after,
      comparison,
      finishCheck,
      params: {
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
        artifactHeadroomDb: -1,
        outputGainDb: 0,
        truePeakCeilingDb: -1,
        masteringEnabled: false,
        targetLufs: -14,
        autoLoudness: false,
        playbackLoudnessMatch: true,
        lowWeight: 0,
        lowMidCleanup: 0,
        presence: 0,
        air: 0,
        vocalBody: 0,
        mixWarmth: 0,
        bassMonoHz: 120,
        masterStereoWidth: 0,
        lookaheadLimiter: true,
        mobileEqEnabled: false,
        mobileEqPresetId: "flat",
        mobileEqStrength: 70,
        mobileEqDeharshEnabled: false,
        mobileEqDeharshLevel: 3,
        irisFoldMode: "off",
        safetyGuard: true,
        stftGateAmount: 0,
        highBandRebuild: 0,
        dynamicBandTame: 0,
        fixedOpenReduction: false,
        preserveBrightness: true,
        safeMode: true,
        longSongDecayFix: false
      },
      selectedPreset: "natural"
    });
    expect(report.reportType).toContain("Master Check");
    expect(report.compare).toBeTruthy();
    expect(report.finishCheck).toBeTruthy();
    expect(report.notes.length).toBeGreaterThan(0);
  });

  it("keeps master check score inside 0-100", () => {
    const score = buildMasterCheckScore(makeAnalysis({
      clippingCount: 400,
      estimatedTruePeakDb: 0.2,
      crestFactor: 2.4,
      scores: {
        harshness: 100,
        sibilance: 100,
        metallic: 100,
        hiss: 100,
        mud: 100,
        clipping: 100,
        truePeak: 100,
        degradation: 100,
        highFrequencyLoss: 100
      }
    }));
    expect(score.total).toBeGreaterThanOrEqual(0);
    expect(score.total).toBeLessThanOrEqual(100);
  });
});
