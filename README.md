# Suno Artifact Cleaner

Local audio artifact analysis and repair tool for AI-generated music exports, with a browser UI and a CLI.

Suno Artifact Cleaner helps detect and reduce harshness, sibilance, metallic high-frequency artifacts, hiss, mud, clipping risk, excessive peaks, and long-song temporal quality decay.

## Demo URL

- Japanese UI: [https://drvf.net/lando_hp/artifactcleaner/](https://drvf.net/lando_hp/artifactcleaner/)
- English UI: [https://drvf.net/lando_hp/artifactcleaner_eg/](https://drvf.net/lando_hp/artifactcleaner_eg/)

## First listen

Audio stays on your device. [日本語の使い方](docs/USER_GUIDE.md)

1. In **Repair**, drop a WAV or MP3 and start with the automatic recommendation. For noise that builds up late in a track, loop the highest-scoring section in the Song Fix timeline.
2. Apply the settings. Compare **Original** and **Processed** at matched loudness. Listen to **Removed**: if the vocal or cymbals come through clearly, back off the repair. **Added** lets you check enhancements separately.
3. Save a 16-bit WAV. Use **Compare** to check the saved file against the source and **Finish Check** to inspect peak and loudness risks. **Report** exports `analysis-report.json`.

Easy mastering starts off. Keep it separate from cleanup so you can tell which adjustment helped.

## Compare repair strengths without exporting (source checkout)

Build the CLI from the repository root with Node.js 20.11–24, `ffmpeg` and `ffprobe` on your PATH:

```bash
npm ci
npm run build:cli
node cli/dist/cli/index.js preview "song.wav"
```

`preview` runs conservative, balanced and stronger repair on the same input. Compare the change in hiss or sibilance against high-frequency loss and peak headroom before choosing a setting. It prints JSON, not audio, and does not write any files. Use `--stem-mode` for individual stems. [How to read the results](cli/README.md#preview-from-source)

This command is **not** in the published CLI 0.1.1 tarball. The [released commands](#released-cli) still work without a source checkout.

## Song Fix Concept

Song Fix is not a simple global EQ.

It selects a stable early Reference Section, then compares later 10-second chunks against that profile. It avoids treating a normal chorus loudness increase as degradation. The score emphasizes unnatural growth in 8-18 kHz fizz/hiss, 5-8.5 kHz sibilance, 2.5-5 kHz harshness, dynamic range loss, and unstable stereo width.

## DSP Notes

LUFS and True Peak are approximations in this MVP. The analysis code is separated so it can be replaced later with an ITU-R BS.1770-compliant loudness meter and more accurate true-peak oversampling.

WAV export applies a very short tail fade and final zeroing to reduce end-of-file click noise.

## Run the browser app locally

```bash
npm ci
npm run dev
```

Open:

```text
http://localhost:3000
```

## Released CLI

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

- Scores are listening guides, not proof that artifacts are gone. Stronger repair can also remove brightness.
- The CLI accepts local mono/stereo WAV and MP3 at 8–192 kHz, up to 256 MiB of decoded float PCM per input. It can export 16- or 24-bit WAV.
- LUFS and True Peak are approximate.
- MP3 is supported for input, but export is WAV.
- Very long or large files can use significant browser memory.
- For final mastering decisions, compare with a DAW or dedicated metering tool.

## License

[MIT](LICENSE)
