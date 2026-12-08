import { clamp } from "./metrics";
import type { AudioAnalysis, ProcessingParams, ProcessingResult } from "./types";

export type RiskLevel = "low" | "medium" | "high" | "critical";
export type PublishReadiness = "ready" | "check" | "needs_repair";
export type AdviceCategory = "loudness" | "noise" | "tonal_balance" | "dynamics" | "stereo" | "export" | "preservation";

export type AdviceItem = {
  id: string;
  category: AdviceCategory;
  risk: RiskLevel;
  title: string;
  message: string;
  actionLabel?: string;
};

export type MasterCheckScore = {
  total: number;
  tonalBalance: number;
  noiseAndArtifacts: number;
  dynamics: number;
  loudnessSafety: number;
  stereoPhase: number;
  preservation: number;
  loudnessRisk: RiskLevel;
  truePeakRisk: RiskLevel;
  noiseRisk: RiskLevel;
  tonalRisk: RiskLevel;
  dynamicsRisk: RiskLevel;
  stereoRisk: RiskLevel;
};

export type FinishCheckResult = {
  score: MasterCheckScore;
  publishReadiness: PublishReadiness;
  summary: string;
  advice: AdviceItem[];
};

export type AlignmentResult = {
  offsetMs: number;
  confidence: "low" | "medium" | "high";
  method: "manual" | "estimated";
  note: string;
};

export type MasterComparisonDelta = {
  peakDeltaDb: number;
  truePeakDeltaDb: number;
  rmsDeltaDb: number;
  estimatedLufsDelta: number;
  crestFactorDelta: number;
  dynamicRangeDelta: number;
  highFrequencyRatioDelta: number;
  harshnessDelta: number;
  sibilanceDelta: number;
  metallicDelta: number;
  hissDelta: number;
  mudDelta: number;
  degradationDelta: number;
  highFrequencyLossDelta: number;
  stereoWidthDelta: number;
};

export type MasterComparisonResult = {
  beforeScore: MasterCheckScore;
  afterScore: MasterCheckScore;
  deltas: MasterComparisonDelta;
  alignment: AlignmentResult;
  estimatedLoudnessMatchGainDb: number;
  summary: string;
  advice: AdviceItem[];
};

type MasterCheckReportInput = {
  mode: string;
  sourceFilename?: string;
  analysis?: AudioAnalysis;
  processedAnalysis?: AudioAnalysis;
  beforeAnalysis?: AudioAnalysis;
  afterAnalysis?: AudioAnalysis;
  comparison?: MasterComparisonResult;
  finishCheck?: FinishCheckResult;
  params: ProcessingParams;
  result?: ProcessingResult;
  selectedPreset: string;
};

function qualityFromProblem(score: number): number {
  return Math.round(clamp(100 - score, 0, 100));
}

function riskFromProblem(score: number): RiskLevel {
  if (score >= 82) return "critical";
  if (score >= 62) return "high";
  if (score >= 36) return "medium";
  return "low";
}

function riskFromTruePeak(analysis: AudioAnalysis): RiskLevel {
  if (analysis.clippingCount > 0 || analysis.estimatedTruePeakDb >= -0.1) return "critical";
  if (analysis.estimatedTruePeakDb >= -0.5) return "high";
  if (analysis.estimatedTruePeakDb >= -1.0 || analysis.peakDb >= -0.3) return "medium";
  return "low";
}

function riskFromDynamics(analysis: AudioAnalysis): RiskLevel {
  if (analysis.crestFactor < 3.6 || analysis.degradationSummary.primaryCause === "dynamic_range_loss") return "high";
  if (analysis.crestFactor < 5.2 || analysis.degradationSummary.maxScore >= 78) return "medium";
  return "low";
}

function riskFromStereo(analysis: AudioAnalysis): RiskLevel {
  const width = analysis.referenceProfile.avgStereoWidth;
  if (analysis.degradationSummary.primaryCause === "stereo_instability") return "high";
  if (width > 1.28 || width < 0.04) return "medium";
  return "low";
}

function riskRank(risk: RiskLevel): number {
  return risk === "critical" ? 4 : risk === "high" ? 3 : risk === "medium" ? 2 : 1;
}

function primaryNoiseScore(analysis: AudioAnalysis): number {
  return Math.max(analysis.scores.hiss, analysis.scores.metallic, analysis.scores.sibilance, analysis.scores.harshness);
}

function tonalProblemScore(analysis: AudioAnalysis): number {
  return Math.max(analysis.scores.mud, analysis.scores.harshness * 0.75, analysis.scores.highFrequencyLoss * 0.65);
}

function rounded(value: number, digits = 1): number {
  const scale = Math.pow(10, digits);
  return Math.round(value * scale) / scale;
}

export function buildMasterCheckScore(analysis: AudioAnalysis): MasterCheckScore {
  const noiseProblem = primaryNoiseScore(analysis);
  const tonalProblem = tonalProblemScore(analysis);
  const dynamicsProblem = clamp((5.8 - analysis.crestFactor) * 12 + analysis.degradationSummary.maxScore * 0.28, 0, 100);
  const loudnessProblem = clamp(
    Math.max(0, analysis.estimatedTruePeakDb + 1) * 38 +
      (analysis.clippingCount > 0 ? 45 : 0) +
      Math.max(0, analysis.estimatedLufs + 8) * 3,
    0,
    100
  );
  const stereoProblem =
    analysis.degradationSummary.primaryCause === "stereo_instability"
      ? 68
      : clamp(Math.max(0, analysis.referenceProfile.avgStereoWidth - 1.15) * 60 + Math.max(0, 0.08 - analysis.referenceProfile.avgStereoWidth) * 220, 0, 100);
  const preservationProblem = clamp(analysis.highFrequencyLossScore * 0.55 + analysis.scores.mud * 0.2, 0, 100);

  const tonalBalance = qualityFromProblem(tonalProblem);
  const noiseAndArtifacts = qualityFromProblem(noiseProblem);
  const dynamics = qualityFromProblem(dynamicsProblem);
  const loudnessSafety = qualityFromProblem(loudnessProblem);
  const stereoPhase = qualityFromProblem(stereoProblem);
  const preservation = qualityFromProblem(preservationProblem);
  const total = Math.round(
    tonalBalance * 0.18 +
      noiseAndArtifacts * 0.26 +
      dynamics * 0.16 +
      loudnessSafety * 0.18 +
      stereoPhase * 0.1 +
      preservation * 0.12
  );

  return {
    total,
    tonalBalance,
    noiseAndArtifacts,
    dynamics,
    loudnessSafety,
    stereoPhase,
    preservation,
    loudnessRisk: riskFromProblem(loudnessProblem),
    truePeakRisk: riskFromTruePeak(analysis),
    noiseRisk: riskFromProblem(noiseProblem),
    tonalRisk: riskFromProblem(tonalProblem),
    dynamicsRisk: riskFromDynamics(analysis),
    stereoRisk: riskFromStereo(analysis)
  };
}

function buildFinishAdvice(analysis: AudioAnalysis, score: MasterCheckScore): AdviceItem[] {
  const advice: AdviceItem[] = [];
  if (riskRank(score.truePeakRisk) >= riskRank("medium")) {
    advice.push({
      id: "true-peak-headroom",
      category: "loudness",
      risk: score.truePeakRisk,
      title: "True Peakに余裕が少ない",
      message: `True Peak推定が ${analysis.estimatedTruePeakDb.toFixed(1)} dBTP です。公開前は -1.0 dBTP前後の余裕を推奨します。`,
      actionLabel: "Ceilingを下げる"
    });
  }
  if (analysis.clippingCount > 0 || analysis.scores.clipping >= 50) {
    advice.push({
      id: "clipping",
      category: "loudness",
      risk: analysis.clippingCount > 0 ? "critical" : "high",
      title: "クリッピング疑い",
      message: "波形の頭打ち、または0dBFS付近の密集を検出しています。音量を上げる前に補正量と出力ゲインを見直してください。",
      actionLabel: "Output Gainを下げる"
    });
  }
  if (analysis.scores.hiss >= 45) {
    advice.push({
      id: "hiss",
      category: "noise",
      risk: riskFromProblem(analysis.scores.hiss),
      title: "高域チリつきが目立つ",
      message: "13kHz〜18kHz付近のヒス/フィズ傾向が強めです。Difference Monitorで主成分を削りすぎない範囲にしてください。",
      actionLabel: "Hiss Reductionを少し上げる"
    });
  }
  if (analysis.scores.metallic >= 45) {
    advice.push({
      id: "metallic",
      category: "noise",
      risk: riskFromProblem(analysis.scores.metallic),
      title: "金属感・ガラス感が強い",
      message: "8.5kHz〜13kHz付近が硬く出ています。AI Glass ReducerまたはSong Fix Balancedが候補です。",
      actionLabel: "Metallic Reductionを調整"
    });
  }
  if (analysis.scores.harshness >= 50 || analysis.scores.sibilance >= 50) {
    advice.push({
      id: "harsh-sibilance",
      category: "noise",
      risk: riskFromProblem(Math.max(analysis.scores.harshness, analysis.scores.sibilance)),
      title: "刺さり・歯擦音が強い",
      message: "2.5kHz〜8.5kHzが耳に近く出ています。ボーカルやシンバル本体が差分に出すぎる場合は弱めてください。",
      actionLabel: "Vocal De-Harshを確認"
    });
  }
  if (analysis.scores.mud >= 58) {
    advice.push({
      id: "mud",
      category: "tonal_balance",
      risk: riskFromProblem(analysis.scores.mud),
      title: "中低域のこもり",
      message: "150Hz〜350Hz付近が厚く、抜けを邪魔している可能性があります。削りすぎると音が細くなるため軽く調整してください。",
      actionLabel: "Mud Reductionを少し上げる"
    });
  }
  if (riskRank(score.dynamicsRisk) >= riskRank("medium")) {
    advice.push({
      id: "dynamics",
      category: "dynamics",
      risk: score.dynamicsRisk,
      title: "ダイナミクスが狭い可能性",
      message: "すでに圧縮感がある音源では、追加のマスタリングや強いLimiterを避けた方が自然です。",
      actionLabel: "Masteringを弱める"
    });
  }
  if (score.total >= 82 && advice.length === 0) {
    advice.push({
      id: "leave-it",
      category: "preservation",
      risk: "low",
      title: "大きく触らない方が安全",
      message: "公開前チェックでは大きな問題は少なめです。必要ならNatural Clean程度の軽い処理に留めてください。",
      actionLabel: "軽い補正だけ確認"
    });
  }
  return advice;
}

export function buildFinishCheck(analysis: AudioAnalysis): FinishCheckResult {
  const score = buildMasterCheckScore(analysis);
  const worstRisk = Math.max(
    riskRank(score.truePeakRisk),
    riskRank(score.noiseRisk),
    riskRank(score.tonalRisk),
    riskRank(score.dynamicsRisk),
    riskRank(score.stereoRisk)
  );
  const publishReadiness: PublishReadiness =
    score.total >= 78 && worstRisk <= riskRank("medium")
      ? "ready"
      : score.total >= 58 && worstRisk < riskRank("critical")
        ? "check"
        : "needs_repair";
  const summary =
    publishReadiness === "ready"
      ? "公開前チェックでは大きな危険サインは少なめです。A/Bで自然さを確認してください。"
      : publishReadiness === "check"
        ? "公開前にいくつか確認したい項目があります。強補正より、原因別に軽く整える方針が安全です。"
        : "公開前に修正推奨の項目があります。True Peak、刺さり、高域ノイズ、こもりを優先して確認してください。";
  return { score, publishReadiness, summary, advice: buildFinishAdvice(analysis, score) };
}

export function compareAnalyses(before: AudioAnalysis, after: AudioAnalysis, offsetMs = 0): MasterComparisonResult {
  const beforeScore = buildMasterCheckScore(before);
  const afterScore = buildMasterCheckScore(after);
  const deltas: MasterComparisonDelta = {
    peakDeltaDb: rounded(after.peakDb - before.peakDb),
    truePeakDeltaDb: rounded(after.estimatedTruePeakDb - before.estimatedTruePeakDb),
    rmsDeltaDb: rounded(after.rmsDb - before.rmsDb),
    estimatedLufsDelta: rounded(after.estimatedLufs - before.estimatedLufs),
    crestFactorDelta: rounded(after.crestFactor - before.crestFactor),
    dynamicRangeDelta: rounded(after.referenceProfile.avgDynamicRange - before.referenceProfile.avgDynamicRange),
    highFrequencyRatioDelta: rounded(after.highFrequencyRatio - before.highFrequencyRatio, 4),
    harshnessDelta: rounded(after.scores.harshness - before.scores.harshness),
    sibilanceDelta: rounded(after.scores.sibilance - before.scores.sibilance),
    metallicDelta: rounded(after.scores.metallic - before.scores.metallic),
    hissDelta: rounded(after.scores.hiss - before.scores.hiss),
    mudDelta: rounded(after.scores.mud - before.scores.mud),
    degradationDelta: rounded(after.degradationSummary.maxScore - before.degradationSummary.maxScore),
    highFrequencyLossDelta: rounded(after.highFrequencyLossScore - before.highFrequencyLossScore),
    stereoWidthDelta: rounded(after.referenceProfile.avgStereoWidth - before.referenceProfile.avgStereoWidth, 3)
  };
  const estimatedLoudnessMatchGainDb = rounded(clamp(before.estimatedLufs - after.estimatedLufs, -8, 8));
  const advice: AdviceItem[] = [];
  if (deltas.hissDelta > 8 || deltas.metallicDelta > 8 || deltas.sibilanceDelta > 8 || deltas.harshnessDelta > 8) {
    advice.push({
      id: "after-added-high-noise",
      category: "noise",
      risk: "high",
      title: "After側で耳障りな高域が増えています",
      message: "補正後または書き出し後に高域ノイズ、歯擦音、金属感が増えています。高域ブーストや強いマスタリングを弱めてください。",
      actionLabel: "高域のプラス処理を弱める"
    });
  }
  if (deltas.hissDelta < -6 || deltas.metallicDelta < -6 || deltas.sibilanceDelta < -6 || deltas.harshnessDelta < -6) {
    advice.push({
      id: "after-reduced-high-noise",
      category: "noise",
      risk: "low",
      title: "After側で高域アーティファクトが減っています",
      message: "刺さりやチリつきの数値は改善傾向です。Difference Monitorでボーカル本体が大きく削られていないか確認してください。",
      actionLabel: "差分を聴く"
    });
  }
  if (deltas.truePeakDeltaDb > 1 || after.estimatedTruePeakDb >= -0.5) {
    advice.push({
      id: "after-true-peak",
      category: "loudness",
      risk: riskFromTruePeak(after),
      title: "After側のピーク余裕が少ない",
      message: "音量が上がった結果、True Peak推定が天井に近づいています。保存前にCeilingとOutput Gainを確認してください。",
      actionLabel: "Ceilingを下げる"
    });
  }
  if (deltas.estimatedLufsDelta > 3.5 && deltas.crestFactorDelta < -1.5) {
    advice.push({
      id: "louder-flatter",
      category: "dynamics",
      risk: "medium",
      title: "大きくなった代わりに平たくなっています",
      message: "LUFS上昇とCrest Factor低下が同時に出ています。派手には聞こえますが、長時間では疲れやすい可能性があります。",
      actionLabel: "Limiter/マスタリングを弱める"
    });
  }
  if (deltas.mudDelta > 8) {
    advice.push({
      id: "after-mud",
      category: "tonal_balance",
      risk: "medium",
      title: "After側で中低域が濁っています",
      message: "太さを足した結果、150Hz〜350Hz付近が増えすぎた可能性があります。低音補強やWarm系を少し下げてください。",
      actionLabel: "低域プラス処理を弱める"
    });
  }
  if (deltas.highFrequencyLossDelta > 10) {
    advice.push({
      id: "after-darker",
      category: "preservation",
      risk: "medium",
      title: "After側で抜けが減っています",
      message: "高域欠落スコアが上がっています。ノイズは減っても、音が暗く薄く感じる場合はPreserve BrightnessをONにしてください。",
      actionLabel: "Preserve Brightnessを確認"
    });
  }
  if (advice.length === 0) {
    advice.push({
      id: "compare-neutral",
      category: "export",
      risk: "low",
      title: "大きな悪化サインは少なめ",
      message: "数値上は大きな破綻は見えません。A/B音量マッチで聴感差を確認してください。",
      actionLabel: "A/Bで確認"
    });
  }
  const summary =
    afterScore.total > beforeScore.total + 4
      ? "After側は総合チェックで改善傾向です。音量差にだまされないようA/B音量マッチで確認してください。"
      : afterScore.total < beforeScore.total - 4
        ? "After側に悪化サインがあります。高域・中低域・ピーク余裕を中心に確認してください。"
        : "Before/Afterの総合差は小さめです。狙った成分だけ変わっているかDifference Monitorで確認してください。";

  return {
    beforeScore,
    afterScore,
    deltas,
    alignment: {
      offsetMs,
      confidence: offsetMs === 0 ? "low" : "medium",
      method: "manual",
      note: "MVPでは手動オフセット値を記録します。厳密な自動波形アラインは今後差し替え予定です。"
    },
    estimatedLoudnessMatchGainDb,
    summary,
    advice
  };
}

export function buildMasterCheckReport(input: MasterCheckReportInput) {
  return {
    appName: "Suno Artifact Cleaner",
    reportType: "Suno Master Check / Repair Pro Tool",
    reportVersion: "0.2.0-jp",
    mode: input.mode,
    sourceFilename: input.sourceFilename,
    createdAt: new Date().toISOString(),
    repair: input.analysis ? {
      before: input.analysis,
      after: input.processedAnalysis,
      selectedPreset: input.selectedPreset,
      manualParameters: input.params,
      processingChain: input.result?.chain ?? [],
      temporalProcessingCurve: input.result?.temporalProcessingCurve ?? input.analysis.temporalProcessingCurve
    } : undefined,
    compare: input.comparison ? {
      before: input.beforeAnalysis,
      after: input.afterAnalysis,
      result: input.comparison
    } : undefined,
    finishCheck: input.finishCheck ? {
      analysis: input.analysis,
      result: input.finishCheck
    } : undefined,
    notes: [
      "LUFS / True Peak / stereo / phase related values are approximations in this MVP.",
      "Audio is decoded and processed in the browser; files are not uploaded by this app.",
      "Use A/B loudness matched playback and Difference Monitor before publishing."
    ]
  };
}
