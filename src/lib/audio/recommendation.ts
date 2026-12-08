import { applyPreset, defaultParams } from "./presets";
import type { AudioAnalysis, DegradationSummary, ProcessingParams } from "./types";

export type InputFormat = "WAV" | "MP3";

export type RecommendationProfile =
  | "temporal_decay"
  | "global_vocal_harshness"
  | "global_metallic_hiss"
  | "global_grain"
  | "mud_cleanup"
  | "wav_air_recovery"
  | "iris_fold_safe"
  | "natural";

export type AutoRecommendation = {
  presetId: string;
  profile: RecommendationProfile;
  confidence: number;
  reason: string;
};

export type RepairStrategy = "conservative" | "balanced" | "more_repair";

export type RepairOption = {
  id: RepairStrategy;
  label: string;
  description: string;
  recommendation: AutoRecommendation;
  params: ProcessingParams;
  notes: string[];
};

export function recommendedPresetId(preset: DegradationSummary["recommendedPreset"]): string {
  if (preset === "gentle") return "decay-gentle";
  if (preset === "strong") return "decay-strong";
  if (preset === "balanced") return "decay-balanced";
  return "natural";
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round(value: number): number {
  return Math.round(value);
}

export function recommendForAnalysis(analysis: AudioAnalysis, format: InputFormat = "WAV"): AutoRecommendation {
  const { scores, degradationSummary } = analysis;
  const first = degradationSummary.firstThirdScore;
  const middle = degradationSummary.middleThirdScore;
  const last = degradationSummary.lastThirdScore;
  const maxScore = degradationSummary.maxScore;
  const average = degradationSummary.averageDegradationScore;
  const maxStartRatio = analysis.duration > 0 ? degradationSummary.maxScoreStartSec / analysis.duration : 0;
  const temporalRise = Math.max(middle, last) - first;
  const localizedSpike = maxScore - Math.max(average, first);
  const maxInMusicalBody = maxStartRatio >= 0.25 && maxStartRatio <= 0.92;
  const lateOrMiddleRise = middle > first + 10 || last > first + 12;
  const temporalCandidate =
    degradationSummary.recommendedPreset !== "none" &&
    maxInMusicalBody &&
    lateOrMiddleRise &&
    temporalRise >= 16 &&
    (localizedSpike >= 14 || maxScore >= 68);

  const harshVocal = Math.max(scores.harshness, scores.sibilance);
  const glassNoise = Math.max(scores.hiss, scores.metallic);
  const mp3Loss = format === "MP3" ? 0 : scores.highFrequencyLoss;
  const highLoss = format === "WAV" ? analysis.highFrequencyLossScore : 0;
  const globalTexture = Math.max(glassNoise, harshVocal * 0.75);
  const irisFoldCandidate =
    format === "WAV" &&
    highLoss >= 45 &&
    glassNoise >= 42 &&
    harshVocal < 72;

  if (temporalCandidate) {
    const presetId =
      maxScore >= 86 && Math.max(middle, last) >= 68 && glassNoise >= 45 ? "decay-strong" :
      maxScore >= 58 || temporalRise >= 22 ? "decay-balanced" :
      "decay-gentle";
    return {
      presetId,
      profile: "temporal_decay",
      confidence: clamp01((temporalRise + localizedSpike) / 80),
      reason: "曲中の中盤後半から後半にかけて、局所的な劣化上昇が見えるため時間変化補正を優先します。"
    };
  }

  if (harshVocal >= 50 && harshVocal >= glassNoise * 1.08) {
    return {
      presetId: "de-harsh-vocal",
      profile: "global_vocal_harshness",
      confidence: clamp01(harshVocal / 100),
      reason: "曲全体で刺さりや歯擦音が目立つため、ボーカル周辺の痛い帯域を優先して整えます。"
    };
  }

  if (irisFoldCandidate) {
    return {
      presetId: "iris-fold-safe",
      profile: "iris_fold_safe",
      confidence: clamp01((highLoss * 0.45 + glassNoise * 0.55) / 100),
      reason: "高域欠落と金属感・高域チリつきが同時に見えるため、高域の再配置を含む補正を候補にします。"
    };
  }

  if (glassNoise >= 46 && glassNoise >= harshVocal * 0.9) {
    return {
      presetId: "ai-glass",
      profile: "global_metallic_hiss",
      confidence: clamp01(glassNoise / 100),
      reason: "曲全体で金属感や高域チリつきが目立つため、高域アーティファクト抑制を優先します。"
    };
  }

  if (globalTexture >= 34 && Math.abs(harshVocal - glassNoise) < 22) {
    return {
      presetId: "grain-smoother",
      profile: "global_grain",
      confidence: clamp01(globalTexture / 100),
      reason: "特定区間だけでなく全体に粒の荒さがあるため、質感をなだらかに揃える補正を優先します。"
    };
  }

  if (false && highLoss >= 45 && glassNoise < 38 && harshVocal < 45) {
    return {
      presetId: "natural",
      profile: "wav_air_recovery",
      confidence: clamp01(highLoss / 100),
      reason: "WAV音源の高域欠落を検出したため、Natural Cleanに薄い高域エア補完を組み合わせます。"
    };
  }

  if (scores.mud >= 58 && harshVocal < 42 && glassNoise < 42 && mp3Loss < 60) {
    return {
      presetId: "natural",
      profile: "mud_cleanup",
      confidence: clamp01(scores.mud / 100),
      reason: "中低域のこもりが主な問題のため、原音を保ちながら軽く整理します。"
    };
  }

  return {
    presetId: "natural",
    profile: "natural",
    confidence: 0.35,
    reason: "強い局所劣化や全体的な刺さりが支配的ではないため、原音維持の軽い補正を選びます。"
  };
}

export function buildRecommendedParams(
  analysis: AudioAnalysis,
  format: InputFormat = "WAV",
  base: ProcessingParams = defaultParams,
  strategy: RepairStrategy = "balanced"
): { recommendation: AutoRecommendation; params: ProcessingParams; notes: string[] } {
  const recommendation = recommendForAnalysis(analysis, format);
  const { scores, degradationSummary } = analysis;
  const first = degradationSummary.firstThirdScore;
  const middle = degradationSummary.middleThirdScore;
  const last = degradationSummary.lastThirdScore;
  const maxScore = degradationSummary.maxScore;
  const temporalSeverity = Math.max(maxScore, last, middle);
  const temporalRise = Math.max(middle, last) - first;
  const harshVocal = Math.max(scores.harshness, scores.sibilance);
  const glassNoise = Math.max(scores.hiss, scores.metallic);
  const artifactRisk = Math.max(harshVocal, glassNoise, temporalSeverity);
  const strategyScale = strategy === "conservative" ? 0.74 : strategy === "more_repair" ? 1.1 : 0.94;
  const strategyOffset = strategy === "conservative" ? -4 : strategy === "more_repair" ? 5 : 0;
  const overallRepair = clamp((22 + artifactRisk * 0.38 + Math.max(0, temporalRise) * 0.14) * strategyScale + strategyOffset, 16, strategy === "more_repair" ? 78 : 68);
  const headroom =
    artifactRisk >= 105 || maxScore >= 90 ? -2 :
    artifactRisk >= 72 || maxScore >= 72 ? -1.5 :
    artifactRisk >= 45 ? -1 :
    -0.5;

  let params: ProcessingParams = {
    ...applyPreset(base, recommendation.presetId),
    repairAmount: round(overallRepair),
    harshnessReduction: round(clamp((16 + scores.harshness * 0.4 + Math.max(0, temporalRise) * 0.1) * strategyScale + strategyOffset, 6, strategy === "more_repair" ? 68 : 58)),
    sibilanceReduction: round(clamp((16 + scores.sibilance * 0.45 + Math.max(0, temporalRise) * 0.11) * strategyScale + strategyOffset, 6, strategy === "more_repair" ? 70 : 62)),
    metallicReduction: round(clamp((14 + scores.metallic * 0.46 + maxScore * 0.09) * strategyScale + strategyOffset, 6, strategy === "more_repair" ? 70 : 60)),
    hissReduction: round(clamp((16 + scores.hiss * 0.54 + maxScore * 0.12) * strategyScale + strategyOffset, 8, strategy === "more_repair" ? 76 : 66)),
    mudReduction: round(clamp(8 + scores.mud * 0.22, 6, 32)),
    toneLeveling: round(clamp(artifactRisk * 0.12, 0, 18)),
    stereoWidthReduction: round(clamp((10 + maxScore * 0.28 + Math.max(0, temporalRise) * 0.12) * strategyScale + strategyOffset, 4, strategy === "more_repair" ? 58 : 48)),
    layeredSpectralRepair: round(clamp((20 + maxScore * 0.4) * strategyScale + strategyOffset, 12, strategy === "more_repair" ? 78 : 68)),
    highTextureRepair: round(clamp((14 + glassNoise * 0.38 + maxScore * 0.12) * strategyScale + strategyOffset, 10, strategy === "more_repair" ? 70 : 60)),
    artifactHeadroomDb: strategy === "more_repair" ? Math.min(headroom, -1.5) : strategy === "conservative" ? Math.max(headroom, -1) : headroom,
    outputGainDb: strategy === "conservative" ? 0.5 : artifactRisk >= 72 ? 1.5 : artifactRisk >= 45 ? 1 : 0.5,
    truePeakCeilingDb: artifactRisk >= 72 ? -1.2 : -1,
    masteringEnabled: false,
    autoLoudness: false,
    playbackLoudnessMatch: true,
    preserveBrightness: true,
    safeMode: recommendation.presetId !== "decay-strong" && recommendation.presetId !== "strong-repair",
    longSongDecayFix: recommendation.presetId.startsWith("decay-") || recommendation.profile === "temporal_decay",
    highAirRecover: 0,
    bassEnhance: 0,
    vocalForward: 0,
    vocalBody: 0,
    lowWeight: 0,
    air: 0,
    presence: 0,
    mixWarmth: 0
  };

  const notes: string[] = [
    strategy === "conservative" ? "原音優先の控えめな提案数値です。" :
    strategy === "more_repair" ? "耳障りな成分をより強く抑える提案数値です。" :
    "解析値から各スライダーを自動調整しました。"
  ];

  const sourceHasRoom = analysis.peakDb <= -3 && analysis.rmsDb <= -16;
  const needsBodyBack = sourceHasRoom && artifactRisk >= 45 && scores.mud < 72;
  if (needsBodyBack) {
    params = {
      ...params,
      vocalBody: round(clamp(8 + Math.max(0, 62 - scores.mud) * 0.12, 8, 18)),
      mixWarmth: round(clamp(6 + Math.max(0, 58 - scores.mud) * 0.1, 6, 14)),
      lowWeight: round(clamp(4 + Math.max(0, 50 - scores.mud) * 0.08, 3, 10))
    };
    notes.push("補正で細くなりすぎないよう、控えめな太さ戻しも自動で入れています。");
  }

  if (format === "WAV" && analysis.highFrequencyLossScore >= 45 && glassNoise < 42) {
    params = {
      ...params,
      highAirRecover: round(clamp((analysis.highFrequencyLossScore - 35) * 0.28, 4, 12))
    };
    notes.push("WAVの高域欠落が目立つため、薄い高域エア補完を入れています。");
  }

  if (recommendation.presetId === "iris-fold-safe") {
    const artifactRisk = clamp(Math.max(scores.hiss, scores.metallic, scores.sibilance) / 100, 0, 1);
    params = {
      ...params,
      irisFoldMode: "safe",
      safetyGuard: true,
      stftGateAmount: 45,
      highBandRebuild: 8,
      dynamicBandTame: 50,
      fixedOpenReduction: false,
      highAirRecover: round(clamp((analysis.highFrequencyLossScore - 35) * 0.18 * clamp(1 - artifactRisk * 0.75, 0.28, 1), 2, 8)),
      preserveBrightness: true,
      safeMode: true,
      masteringEnabled: false,
      autoLoudness: false,
      longSongDecayFix: true
    };
    notes.push("Iris Fold Safeを候補にしました。Openは自動では選ばれないため、必要な場合だけ手動で切り替えてください。");
  }

  if (format === "MP3") {
    params = { ...params, highAirRecover: 0, air: 0 };
    notes.push("MP3由来の高域欠落は無理に持ち上げない設定です。");
  }

  return { recommendation, params, notes };
}

export function buildRepairOptions(
  analysis: AudioAnalysis,
  format: InputFormat = "WAV",
  base: ProcessingParams = defaultParams
): RepairOption[] {
  const definitions: Array<{ id: RepairStrategy; label: string; description: string }> = [
    { id: "conservative", label: "Conservative", description: "原音優先。削りすぎを避けて軽く整えます。" },
    { id: "balanced", label: "Balanced", description: "推奨。ノイズ低減と音の太さのバランスを取ります。" },
    { id: "more_repair", label: "More Repair", description: "強め。まだ刺さる時に使います。明るさが少し減る可能性があります。" }
  ];
  return definitions.map((definition) => {
    const built = buildRecommendedParams(analysis, format, base, definition.id);
    return { ...definition, ...built };
  });
}
