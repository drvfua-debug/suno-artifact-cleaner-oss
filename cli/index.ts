#!/usr/bin/env node
import { constants as fsConstants, readFileSync } from "node:fs";
import { copyFile, link, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { analyzeAudio } from "../src/lib/audio/analysis";
import { processAudio } from "../src/lib/audio/dsp";
import { encodeWav } from "../src/lib/audio/encodeWav";
import { buildFinishCheck, compareAnalyses } from "../src/lib/audio/masterCheck";
import { applyPreset, defaultParams, presets } from "../src/lib/audio/presets";
import { buildRecommendedParams, buildRepairOptions, type RepairStrategy } from "../src/lib/audio/recommendation";
import type { AudioAnalysis, ProcessingParams } from "../src/lib/audio/types";
import { readAudio, visualizeAudio } from "./readAudio";

const help = `Usage:
  suno-artifact-cleaner analyze <input>
  suno-artifact-cleaner preview <input> [--stem-mode]
  suno-artifact-cleaner repair <input> --output <output.wav> [--bit-depth 16|24]
                              [--preset <id> | --strategy conservative|balanced|more_repair] [--stem-mode]
  suno-artifact-cleaner compare <before> <after>
  suno-artifact-cleaner check <input>
  suno-artifact-cleaner visualize <input> --output <output.png>
  suno-artifact-cleaner presets
  suno-artifact-cleaner --help | --version

Input: local mono/stereo WAV or MP3 (FFmpeg and ffprobe required).
Preview runs all three automatic strategies in memory and writes only JSON (no audio files).
Repair defaults: automatic preset, balanced strategy, 16-bit WAV.
--stem-mode: repair stems without tone enhancement, mastering, limiting or export tail fade.
Output files must be new. Commands write one JSON object to stdout.
`;

const repairOptions = {
  output: { type: "string", short: "o" },
  "bit-depth": { type: "string" },
  preset: { type: "string" },
  strategy: { type: "string" },
  "stem-mode": { type: "boolean" }
} as const;

class UsageError extends Error {}

function resolveOutput(value: string | undefined, extension: ".wav" | ".png") {
  if (!value || extname(value).toLowerCase() !== extension) {
    throw new UsageError(`Specify --output <output${extension}>.`);
  }
  return resolve(value);
}

async function saveNewFile(filename: string, contents: Uint8Array) {
  const temp = await mkdtemp(join(dirname(filename), ".suno-artifact-cleaner-"));
  const tempPath = join(temp, "output");
  try {
    await writeFile(tempPath, contents);
    // Publish a complete file without replacing an existing one, even across concurrent runs.
    try {
      await link(tempPath, filename);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EXDEV" && code !== "EPERM" && code !== "ENOTSUP" && code !== "EOPNOTSUPP") {
        throw error;
      }
      await copyFile(tempPath, filename, fsConstants.COPYFILE_EXCL);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error(`Output already exists: ${filename}`);
    }
    throw error;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

function repairParams(baseParams: ProcessingParams, stemMode: boolean): ProcessingParams {
  return stemMode
    ? {
        ...baseParams,
        vocalForward: 0,
        bassEnhance: 0,
        vocalBody: 0,
        mixWarmth: 0,
        toneLeveling: 0,
        masteringEnabled: false,
        autoLoudness: false,
        mobileEqEnabled: false,
        mobileEqDeharshEnabled: false,
        bypassLimiter: true
      }
    : baseParams;
}

function previewMetrics(analysis: AudioAnalysis) {
  const { estimatedTruePeakDb, estimatedLufs, clippingCount, scores, degradationSummary } = analysis;
  return {
    estimatedTruePeakDb, estimatedLufs, clippingCount, scores,
    worstSection: {
      startSec: degradationSummary.maxScoreStartSec,
      endSec: degradationSummary.maxScoreEndSec,
      score: degradationSummary.maxScore
    }
  };
}

async function run(args: string[]) {
  const [command, ...commandArgs] = args;
  if (!command || (args.length === 1 && (command === "--help" || command === "-h"))) {
    process.stdout.write(help);
    return;
  }
  if (args.length === 1 && command === "--version") {
    const { version } = JSON.parse(readFileSync(join(__dirname, "../../package.json"), "utf8"));
    process.stdout.write(`${version}\n`);
    return;
  }
  if (!["analyze", "preview", "repair", "compare", "check", "visualize", "presets"].includes(command)) {
    throw new UsageError(`Unknown command: ${command}`);
  }

  const options = {
    ...repairOptions,
    help: { type: "boolean", short: "h" }
  } as const;
  let parsed;
  try {
    parsed = parseArgs({ args: commandArgs, options, allowPositionals: true });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  if (values.help) {
    process.stdout.write(help);
    return;
  }
  const allowedOptions = command === "repair" ? Object.keys(repairOptions)
    : command === "preview" ? ["stem-mode"]
    : command === "visualize" ? ["output"] : [];
  if (Object.keys(values).some((name) => name !== "help" && !allowedOptions.includes(name))) {
    throw new UsageError(`${command} received an option it does not support.`);
  }
  const expectedInputs = command === "presets" ? 0 : command === "compare" ? 2 : 1;
  if (positionals.length !== expectedInputs) {
    throw new UsageError(`${command} expects ${expectedInputs} input file(s).`);
  }

  const writeReport = (report: object) => {
    process.stdout.write(`${JSON.stringify({ schemaVersion: 1, command, ...report }, null, 2)}\n`);
  };
  if (command === "presets") {
    writeReport({ presets });
    return;
  }

  const [input, secondInput] = positionals;
  if (command === "visualize") {
    const output = resolveOutput(values.output, ".png");
    const { png, ...metadata } = await visualizeAudio(input);
    await saveNewFile(output, png);
    writeReport({ input, output, ...metadata, panels: ["waveform", "spectrogram"] });
    return;
  }

  if (command === "repair") {
    const { output, preset, strategy, "bit-depth": depth = "16" } = values;
    const outputPath = resolveOutput(output, ".wav");
    if (depth !== "16" && depth !== "24") throw new UsageError("--bit-depth must be 16 or 24.");
    if (preset !== undefined && strategy !== undefined) {
      throw new UsageError("Use either --preset or --strategy.");
    }
    if (preset !== undefined && !presets.some(({ id }) => id === preset)) {
      throw new UsageError("Unknown preset. Run presets to list valid IDs.");
    }
    if (strategy !== undefined && strategy !== "conservative" && strategy !== "balanced" && strategy !== "more_repair") {
      throw new UsageError("--strategy must be conservative, balanced, or more_repair.");
    }
    const bitDepth = depth === "24" ? 24 : 16;
    const { audio, format } = await readAudio(input);
    const before = analyzeAudio(audio);
    const mode: RepairStrategy = strategy ?? "balanced";
    const recommended = preset === undefined ? buildRecommendedParams(before, format, defaultParams, mode) : undefined;
    const stemMode = Boolean(values["stem-mode"]);
    const baseParams = recommended?.params ?? applyPreset(defaultParams, preset ?? "");
    const params = repairParams(baseParams, stemMode);
    const result = processAudio(audio, params, before);
    const after = analyzeAudio(result.audio);
    const wav = await encodeWav(result.audio, bitDepth, { fadeTail: !stemMode }).arrayBuffer();
    await saveNewFile(outputPath, new Uint8Array(wav));
    writeReport({
      input, format, output: outputPath, bitDepth,
      presetId: preset ?? recommended?.recommendation.presetId,
      strategy: recommended ? mode : undefined,
      params, processingChain: result.chain, before, after,
      comparison: compareAnalyses(before, after)
    });
    return;
  }

  const { audio, format } = await readAudio(input);
  const analysis = analyzeAudio(audio);
  if (command === "preview") {
    const stemMode = Boolean(values["stem-mode"]);
    // Share one decode and retain only the metrics from each sequential DSP pass.
    const candidates = buildRepairOptions(analysis, format).map(({ id, recommendation, params }) => {
      const processed = processAudio(audio, repairParams(params, stemMode), analysis);
      const after = analyzeAudio(processed.audio);
      const { deltas, advice } = compareAnalyses(analysis, after);
      return {
        strategy: id, presetId: recommendation.presetId, repairAmount: params.repairAmount,
        after: previewMetrics(after), deltas, adviceIds: advice.map((item) => item.id)
      };
    });
    writeReport({ input, format, stemMode, before: previewMetrics(analysis), candidates });
  } else if (command === "analyze") {
    writeReport({ input, format, analysis, ...buildRecommendedParams(analysis, format) });
  } else if (command === "check") {
    writeReport({ input, format, analysis, finishCheck: buildFinishCheck(analysis) });
  } else {
    const second = await readAudio(secondInput);
    const after = analyzeAudio(second.audio);
    writeReport({
      beforeInput: input, afterInput: secondInput, before: analysis, after,
      comparison: compareAnalyses(analysis, after)
    });
  }
}

run(process.argv.slice(2)).catch((error: Error) => {
  process.stderr.write(`${error.message}\n`);
  if (error instanceof UsageError) process.stderr.write("Run suno-artifact-cleaner --help for usage.\n");
  process.exitCode = error instanceof UsageError ? 2 : 1;
});
