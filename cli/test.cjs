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
