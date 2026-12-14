# Suno Artifact Cleaner

Local audio artifact analysis and repair tool for AI-generated music exports, with a browser UI and a CLI.

Suno Artifact Cleaner helps detect and reduce harshness, sibilance, metallic high-frequency artifacts, hiss, mud, clipping risk, excessive peaks, and long-song temporal quality decay.

## Demo URL

- Japanese UI: [https://drvf.net/lando_hp/artifactcleaner/](https://drvf.net/lando_hp/artifactcleaner/)
- English UI: [https://drvf.net/lando_hp/artifactcleaner_eg/](https://drvf.net/lando_hp/artifactcleaner_eg/)

## Screenshots

Screenshots are planned. See [docs/screenshots/README.md](docs/screenshots/README.md).

## Features

- WAV and MP3 input
- 16-bit PCM WAV export in the browser, with 24-bit export also available in the CLI
- Browser-only decoding, analysis, processing, preview, and export
- Automatic analysis after upload
- Automatic recommended repair type selection
- Song Fix timeline for long-song artifact growth
- Reference Section selection for comparing stable early audio against later sections
- Scores for harshness, sibilance, metallic tone, hiss, mud, clipping, and high-frequency loss
- Original / Processed / Removed / Added monitoring
- Separate subtractive repair and additive enhancement controls
- Easy mastering is OFF by default
- `analysis-report.json` export
- Static hosting support

## Basic Flow

1. Drop a WAV or MP3 file.
2. The app analyzes it automatically.
3. The recommended repair type is selected automatically.
4. Adjust Song Fix or Manual controls if needed.
5. Press **Apply Current Settings**.
6. Compare Original / Processed / Removed / Added.
7. Save the processed WAV.
8. Export `analysis-report.json` if needed.

## Song Fix Concept

Song Fix is not a simple global EQ.

It selects a stable early Reference Section, then compares later 10-second chunks against that profile. It avoids treating a normal chorus loudness increase as degradation. The score emphasizes unnatural growth in 8-18 kHz fizz/hiss, 5-8.5 kHz sibilance, 2.5-5 kHz harshness, dynamic range loss, and unstable stereo width.

## DSP Notes

LUFS and True Peak are approximations in this MVP. The analysis code is separated so it can be replaced later with an ITU-R BS.1770-compliant loudness meter and more accurate true-peak oversampling.

**Check a stereo file before exporting.** In a build from this source, open **Finish Check → チャンネル別ピーク**. Each channel shows its sample peak, estimated true peak and near-full-scale sample count. Select the first flagged time, then press Play to repeat up to one second on either side. Tap the highlighted loop range to return to normal playback. The header's **Report** download includes the [per-channel measurements](cli/README.md#channel-levels).

Levels are measured before mixing the channels together: the loudest side determines peak risk, and RMS-based loudness uses mean channel power. A peak on one side or opposite-polarity signals can no longer cancel in these meters. Spectrum and dynamic-range estimates still use a mono mix. Preset defaults are unchanged, but corrected readings can affect automatic suggestions and playback loudness matching.

WAV export applies a very short tail fade and final zeroing to reduce end-of-file click noise.

## Setup

```bash
npm install
npm run dev
```

Open:

```text
http://localhost:3000
```

## CLI for Codex and other agents

Use Node.js 20.11 or later and put `ffmpeg` and `ffprobe` on your PATH. Download the CLI package from the release page. [GitHub Releases](https://github.com/drvfua-debug/suno-artifact-cleaner-oss/releases)

```bash
npm install -g ./suno-artifact-cleaner-0.1.1.tgz
suno-artifact-cleaner --help
```

```bash
suno-artifact-cleaner analyze "song.mp3" > analysis.json
suno-artifact-cleaner repair "song.mp3" --output "song-clean.wav" --strategy conservative
suno-artifact-cleaner compare "song.mp3" "song-clean.wav" > comparison.json
suno-artifact-cleaner visualize "song-clean.wav" --output "song-clean.png"
```

Agents can parse the JSON on stdout and open the PNG to inspect the waveform and spectrogram. The CLI reference includes all commands, source build instructions, and a Codex prompt. [CLI reference](cli/README.md)

## Checks

Run before publishing:

```bash
npm run typecheck
npm test
npm run test:cli
npm run build
npm run build:static
```

## Static Hosting

Build static files:

```bash
npm run build:static
```

Upload the contents of `out/` to:

```text
https://drvf.net/lando_hp/artifactcleaner/
```

Upload the contents of `out/`, not the `out` folder itself.

## Privacy

The browser app processes audio on the device. The CLI reads and writes local files and uses FFmpeg for decoding. Neither interface uploads audio to a server.

## Known Limitations

- LUFS and True Peak are approximate.
- MP3 is supported for input, but export is WAV.
- Very long or large files can use significant browser memory.
- For final mastering decisions, compare with a DAW or dedicated metering tool.

## License

[MIT](LICENSE)
