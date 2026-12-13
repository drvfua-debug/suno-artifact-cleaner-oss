# Suno Artifact Cleaner CLI

Analyze and repair audio locally from a terminal or an agent that can run shell commands. The CLI uses the same analysis, repair presets, and DSP as the Web app.

## Installation

Use Node.js 20.11 or later and install FFmpeg so both `ffmpeg` and `ffprobe` are on your PATH. On macOS with Homebrew, run the following command.

```bash
brew install ffmpeg
```

On Debian or Ubuntu, use APT.

```bash
sudo apt install ffmpeg
```

Download and install the released package. [GitHub Releases](https://github.com/drvfua-debug/suno-artifact-cleaner-oss/releases)

```bash
npm install -g ./suno-artifact-cleaner-0.1.1.tgz
suno-artifact-cleaner --version
```

### Build from source

The source build uses Node.js 20.11–24. Run these commands from the repository root.

```bash
npm ci
npm run pack:cli
npm install -g ./suno-artifact-cleaner-0.1.1.tgz
suno-artifact-cleaner --version
```

To run from a checkout without a global install, use `npm run build:cli`, then replace `suno-artifact-cleaner` with `node cli/dist/cli/index.js` in the examples below. Installing the built tarball only requires the CLI's system prerequisites.

### Preview from source

This checkout adds `preview`; the published 0.1.1 package does not include it. From the repository root, run `npm ci` and `npm run build:cli`, then:

```bash
node cli/dist/cli/index.js preview "./input.mp3"
node cli/dist/cli/index.js preview "./vocals.wav" --stem-mode
```

The CLI decodes once, runs three full repair passes **sequentially**, and prints a single JSON object. It never exports audio or selects a winner. For a quick diagnosis without the extra processing, use `analyze` instead.

- Compare `before` with each `candidates[].after`. The strategies are `conservative`, `balanced`, and `more_repair`. The same preset ID can have different repair amounts.
- `deltas` uses the same after-minus-before units as `compare`. Lower hiss with higher `highFrequencyLossDelta` can mean a duller result. Check `after.estimatedTruePeakDb` and `clippingCount` too, especially with the limiter bypassed in stem mode.
- `worstSection` gives the start and end in seconds and the degradation score for **each** analysis. The location can change. A score of zero is not a warning. `adviceIds` identifies the matching comparison notes.

To save a candidate, run `repair` with its **strategy** (not just its preset ID) and the same stem flag. The preview measures the DSP output before quantization and any tail fade. Listen to the exported WAV and verify it with `compare`.

```bash
node cli/dist/cli/index.js repair "./vocals.wav" --strategy conservative --stem-mode --bit-depth 24 -o "./vocals-clean.wav"
node cli/dist/cli/index.js compare "./vocals.wav" "./vocals-clean.wav"
```

## Commands

| Command | JSON result |
| --- | --- |
| `suno-artifact-cleaner analyze <input>` | Audio metrics, artifact scores, timeline, recommended preset, and automatic parameters |
| `suno-artifact-cleaner repair <input> --output <output.wav>` | Saved path, applied parameters, processing chain, and before/after analysis |
| `suno-artifact-cleaner compare <before> <after>` | Analysis of both files, metric deltas, and comparison advice |
| `suno-artifact-cleaner check <input>` | Analysis and master check with publish-readiness advice |
| `suno-artifact-cleaner visualize <input> --output <output.png>` | PNG path, audio metadata, and panel names |
| `suno-artifact-cleaner presets` | Preset IDs, descriptions, and parameter overrides |

Inputs are local mono or stereo WAV and MP3 files at 8–192 kHz. Conversion to 32-bit float PCM is limited to 256 MiB per input. Each report is a single JSON object on stdout containing `schemaVersion: 1` and `command`. Some labels and advice from the shared analysis are in Japanese. Help and version output are plain text.

On failure, stdout is empty, stderr contains a diagnostic, and the exit code is `2` for invalid arguments or `1` for file and processing errors. An audio quality warning in a completed check is reported in JSON with exit code `0`.

`repair` defaults to a balanced automatic recommendation and 16-bit PCM WAV. Select `--strategy conservative`, `--strategy balanced`, or `--strategy more_repair` to change automatic repair strength. Use `--preset <id>` to apply a named preset instead. Use `--bit-depth 24` for 24-bit output. The output path must end in `.wav` and point to a new file in an existing directory. The `after` metrics describe repaired audio before WAV quantization and any export tail fade. Run `compare` against the saved WAV to measure the actual export.

To prepare a stem for Sweet DAW, use `--stem-mode` with your preset or strategy. It keeps the selected artifact repair and disables tone enhancement, mastering, loudness normalization, mobile EQ, limiting, and the 12 ms export tail fade.

```bash
suno-artifact-cleaner repair "./vocals.wav" -o "./vocals-repaired.wav" --stem-mode --bit-depth 24
```

`visualize` writes a 1200-pixel-wide PNG. The upper panel shows the peak waveform over the duration of the file, with stereo channels stacked. The lower panel shows the spectrogram with time, logarithmic frequency in Hz, and a color scale in dBFS. The JSON `output` field gives the absolute image path an agent can open with its image viewer. Choose a new `.png` file in an existing directory.

## Use from an agent

```bash
suno-artifact-cleaner analyze "./input.mp3" > analysis.json
suno-artifact-cleaner repair "./input.mp3" -o "./cleaned.wav" --strategy conservative > repair.json
suno-artifact-cleaner compare "./input.mp3" "./cleaned.wav" > comparison.json
suno-artifact-cleaner visualize "./input.mp3" -o "./before.png"
suno-artifact-cleaner visualize "./cleaned.wav" -o "./after.png"
```

Example prompt for Codex

> `suno-artifact-cleaner` で `./input.mp3` を解析し、`--strategy conservative` で `./cleaned.wav` に補正してください。`visualize` で補正前後の PNG を作って開き、波形とスペクトログラムを比較してください。`compare` の JSON も使って、金属感・歯擦音・True Peak 推定値の変化を報告してください。

### Mixing a stem ZIP with Sweet DAW

Run `sweet-daw guide` for a Japanese agent workflow covering noise repair, mastering, and mix diagnosis. Use `sweet-daw denoise song.wav -o cleaned.wav` to repair a finished mix or `sweet-daw master cleaned.wav -o master.wav` for a separate mastering pass when requested.

Sweet DAW can call this CLI to repair individual stems before applying AIMIX. Use the exported WAV for the final artifact and mastering check. [Sweet DAW CLI](https://github.com/drvfua-debug/sweet-daw-open/tree/main/cli)

```sh
sweet-daw finish "./stems.zip" --clean-stems -o "./mix.wav" > aimix.json
suno-artifact-cleaner check "./mix.wav" > master-check.json
suno-artifact-cleaner visualize "./mix.wav" -o "./mix.png"
```
