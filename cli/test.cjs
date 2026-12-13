const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { before, after, test } = require("node:test");

const cli = join(__dirname, "dist/cli/index.js");
let folder;
let wav;
let mp3;

before(() => {
  folder = mkdtempSync(join(tmpdir(), "suno-artifact-cleaner-test-"));
  wav = join(folder, "stereo input.WAV");
  mp3 = join(folder, "mono input.mp3");
  execFileSync("ffmpeg", [
    "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=0.2",
    "-ac", "2", "-c:a", "pcm_s24le", wav
  ]);
  execFileSync("ffmpeg", ["-v", "error", "-i", wav, "-ac", "1", mp3]);
});

after(() => {
  if (folder) rmSync(folder, { recursive: true, force: true });
});

function run(...args) {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
  assert.ifError(result.error);
  return result;
}

function report(...args) {
  const result = run(...args);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const data = JSON.parse(result.stdout);
  assert.equal(data.schemaVersion, 1);
  assert.equal(data.command, args[0]);
  return data;
}

test("analyzes local WAV and MP3 and lists repair presets", () => {
  const lossless = report("analyze", wav);
  const compressed = report("analyze", mp3);
  assert.equal(lossless.format, "WAV");
  assert.equal(lossless.analysis.channels, 2);
  assert.equal(lossless.analysis.sampleRate, 44100);
  assert.ok(lossless.params);
  assert.equal(compressed.format, "MP3");
  assert.equal(compressed.analysis.channels, 1);
  assert.equal(compressed.params.highAirRecover, 0);
  assert.ok(report("presets").presets.some(({ id }) => id === lossless.recommendation.presetId));
});

test("repairs, compares and checks an exported WAV", () => {
  const output = join(folder, "repaired.wav");
  const repaired = report("repair", wav, "--preset", "natural", "-o", output, "--bit-depth", "24");
  assert.equal(repaired.output, output);
  assert.equal(repaired.presetId, "natural");
  assert.equal(repaired.bitDepth, 24);
  assert.ok(repaired.processingChain.length > 0);
  const bytes = readFileSync(output);
  assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
  assert.equal(bytes.readUInt16LE(34), 24);
  assert.equal(bytes.readUInt32LE(24), 44100);
  assert.equal(report("compare", wav, output).after.duration, repaired.before.duration);
  assert.ok(report("check", output).finishCheck);
  const auto = report("repair", mp3, "-o", join(folder, "auto.wav"), "--strategy", "conservative");
  assert.equal(auto.strategy, "conservative");
  assert.equal(auto.bitDepth, 16);
});

test("preview compares automatic strategies without creating files or changing the input", () => {
  const source = readFileSync(wav);
  const files = readdirSync(folder);
  const preview = report("preview", wav);
  assert.deepEqual(readdirSync(folder), files);
  assert.deepEqual(readFileSync(wav), source);
  assert.equal(preview.stemMode, false);
  assert.deepEqual(preview.candidates.map((c) => c.strategy), ["conservative", "balanced", "more_repair"]);
  for (const candidate of preview.candidates) {
    const output = join(folder, `preview-${candidate.strategy}.wav`);
    const repaired = report("repair", wav, "--strategy", candidate.strategy, "-o", output);
    assert.deepEqual(preview.before.scores, repaired.before.scores);
    assert.equal(candidate.presetId, repaired.presetId);
    assert.equal(candidate.repairAmount, repaired.params.repairAmount);
    assert.deepEqual(candidate.after.scores, repaired.after.scores);
    assert.deepEqual(candidate.deltas, repaired.comparison.deltas);
    assert.deepEqual(candidate.adviceIds, repaired.comparison.advice.map((item) => item.id));
    assert.equal(candidate.after.worstSection.startSec, repaired.after.degradationSummary.maxScoreStartSec);
  }
});

test("preview supports MP3 and rejects repair-only flags before decoding", () => {
  assert.equal(report("preview", mp3).format, "MP3");
  const output = join(folder, "not-written.wav");
  for (const args of [["-o", output], ["--strategy", "balanced"], ["--preset", "natural"], ["--bit-depth", "24"]]) {
    const result = run("preview", "missing.wav", ...args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
  }
  assert.ok(!readdirSync(folder).includes("not-written.wav"));
});

test("Iris Fold Safe changes the WAV through its spectral controls", async () => {
  const { readAudio } = require("./dist/cli/readAudio.js");
  const { processAudio } = require("./dist/src/lib/audio/dsp.js");
  const { encodeWav } = require("./dist/src/lib/audio/encodeWav.js");
  const source = join(folder, "high-frequency input.wav");
  const output = join(folder, "iris-safe.wav");
  execFileSync("ffmpeg", [
    "-v", "error", "-f", "lavfi", "-i", "sine=frequency=12000:sample_rate=48000:duration=0.2",
    "-c:a", "pcm_s24le", source
  ]);

  const repaired = report("repair", source, "--preset", "iris-fold-safe", "-o", output, "--bit-depth", "24");
  const { audio } = await readAudio(source);
  const disabled = { ...repaired.params, stftGateAmount: 0, dynamicBandTame: 0, highBandRebuild: 0 };
  const baseline = processAudio(audio, disabled, repaired.before);
  const baselineWav = Buffer.from(await encodeWav(baseline.audio, 24).arrayBuffer());
  assert.notDeepEqual(readFileSync(output), baselineWav);
});

test("24-bit stem repair bypasses the limiter and tail fade while keeping the comparison schema", () => {
  const source = join(folder, "loud input.wav");
  const output = join(folder, "repaired stem.wav");
  execFileSync("ffmpeg", [
    "-v", "error", "-f", "lavfi", "-i", "aevalsrc=0.995*sin(2*PI*440*t):s=48000:d=0.2",
    "-c:a", "pcm_s24le", source
  ]);

  const stemPreview = report("preview", source, "--stem-mode");
  const autoStem = report("repair", source, "--stem-mode", "-o", join(folder, "auto-stem.wav"));
  assert.equal(stemPreview.stemMode, true);
  const balanced = stemPreview.candidates.find((item) => item.strategy === "balanced");
  assert.deepEqual(balanced.deltas, autoStem.comparison.deltas);
  assert.equal(balanced.after.estimatedTruePeakDb, autoStem.after.estimatedTruePeakDb);

  const repaired = report("repair", source, "--preset", "decay-strong", "-o", output, "--stem-mode", "--bit-depth", "24");
  assert.equal(repaired.bitDepth, 24);
  assert.equal(repaired.params.bypassLimiter, true);
  assert.equal(repaired.params.vocalForward, 0);
  assert.equal(repaired.params.toneLeveling, 0);
  assert.equal(repaired.params.masteringEnabled, false);
  assert.equal(repaired.params.autoLoudness, false);
  assert.ok(repaired.processingChain.includes("Limiter: bypassed (stem mode)"));
  assert.ok(repaired.after.peakDb > repaired.params.truePeakCeilingDb);
  const bytes = readFileSync(output);
  assert.equal(bytes.readUInt16LE(34), 24);
  assert.ok(Math.abs(bytes.readIntLE(44 + bytes.readUInt32LE(40) - 3, 3)) > 1000);

  const compared = report("compare", source, output);
  assert.deepEqual(Object.keys(repaired.comparison).sort(), Object.keys(compared.comparison).sort());
  assert.equal(typeof repaired.comparison.deltas.truePeakDeltaDb, "number");
  assert.equal(compared.after.duration, repaired.before.duration);

  const regularOutput = join(folder, "repaired loud input.wav");
  const regular = report("repair", source, "--preset", "decay-strong", "-o", regularOutput, "--bit-depth", "24");
  assert.ok(regular.after.peakDb <= regular.params.truePeakCeilingDb);
  const regularBytes = readFileSync(regularOutput);
  assert.equal(regularBytes.readIntLE(44 + regularBytes.readUInt32LE(40) - 3, 3), 0);
});

test("falls back to exclusive copying when hard links are unsupported", () => {
  const output = join(folder, "fallback.wav");
  const forceUnsupportedLink = `
    require("node:fs/promises").link = async () => {
      throw Object.assign(new Error("Hard links unavailable"), { code: "ENOTSUP" });
    };
    require(process.argv[1]);
  `;
  const args = ["-e", forceUnsupportedLink, cli, "repair", wav, "-o", output];
  const first = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.ifError(first.error);
  assert.equal(first.status, 0, first.stderr);
  const saved = readFileSync(output);
  assert.equal(saved.toString("ascii", 0, 4), "RIFF");

  const second = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.ifError(second.error);
  assert.equal(second.status, 1);
  assert.match(second.stderr, /already exists/);
  assert.deepEqual(readFileSync(output), saved);
  assert.ok(readdirSync(folder).every((name) => !name.startsWith(".suno-artifact-cleaner-")));
});

test("renders a waveform and spectrogram PNG for WAV and MP3", () => {
  for (const [input, channels] of [[wav, 2], [mp3, 1]]) {
    const output = join(folder, `visuals-${channels}.png`);
    const visuals = report("visualize", input, "-o", output);
    assert.deepEqual(visuals.panels, ["waveform", "spectrogram"]);
    assert.equal(visuals.output, output);
    assert.equal(visuals.channels, channels);
    assert.equal(visuals.sampleRate, 44100);
    assert.ok(visuals.duration >= 0.2);
    const png = readFileSync(output);
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(png.readUInt32BE(16), 1200);
    assert.ok(png.readUInt32BE(20) > 500);
    assert.equal(run("visualize", input, "-o", output).status, 1);
    assert.deepEqual(readFileSync(output), png);
  }
});

test("rejects invalid arguments, corrupt input and existing output", () => {
  const output = join(folder, "existing.wav");
  writeFileSync(output, "keep");
  const existing = run("repair", wav, "-o", output);
  assert.equal(existing.status, 1);
  assert.match(existing.stderr, /already exists/);
  assert.equal(existing.stdout, "");
  assert.equal(readFileSync(output, "utf8"), "keep");
  assert.ok(readdirSync(folder).every((name) => !name.startsWith(".suno-artifact-cleaner-")));
  const invalid = run("repair", wav, "-o", output, "--preset", "missing");
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /Unknown preset/);
  assert.equal(run("analyze", wav, "--output", output).status, 2);
  const corrupt = join(folder, "broken.wav");
  writeFileSync(corrupt, "invalid audio");
  const unreadable = run("analyze", corrupt);
  assert.equal(unreadable.status, 1);
  assert.equal(unreadable.stdout, "");
});
