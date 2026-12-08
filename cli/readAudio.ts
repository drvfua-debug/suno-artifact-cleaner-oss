import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { promisify } from "node:util";
import type { InputFormat } from "../src/lib/audio/recommendation";
import type { AudioBufferData } from "../src/lib/audio/types";

const run = promisify(execFile);
const decodedByteLimit = 256 * 1024 * 1024;

async function runDecoder(program: "ffmpeg" | "ffprobe", args: string[], maxBuffer: number): Promise<Buffer> {
  try {
    const { stdout } = await run(program, args, { encoding: "buffer", maxBuffer, windowsHide: true });
    return stdout;
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { stderr?: Buffer };
    if (failure.code === "ENOENT") {
      throw new Error(`${program} was not found. Install FFmpeg and add ffmpeg and ffprobe to PATH.`);
    }
    if (failure.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
      throw new Error(`${program} output exceeded the ${maxBuffer / (1024 * 1024)} MiB limit.`);
    }
    const details = failure.stderr?.toString().trim();
    throw new Error(details ? `${program}: ${details}` : `${program} failed to process the input.`);
  }
}

async function probeAudio(filename: string) {
  const path = resolve(filename);
  const extension = extname(path).toLowerCase();
  if (extension !== ".wav" && extension !== ".mp3") {
    throw new Error("Input must be a .wav or .mp3 file.");
  }
  if (!(await stat(path)).isFile()) throw new Error("Input must be a regular file.");

  const demuxer = extension.slice(1);
  const input = ["-v", "error", "-protocol_whitelist", "file", "-f", demuxer, "-i", path];
  const metadata = await runDecoder("ffprobe", [
    ...input, "-select_streams", "a:0", "-show_entries", "stream=sample_rate,channels:format=duration", "-of", "json"
  ], 1024 * 1024);
  const { streams, format: container } = JSON.parse(metadata.toString());
  const stream = streams?.[0];
  const sampleRate = Number(stream?.sample_rate);
  const channelCount = stream?.channels;
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000 ||
      (channelCount !== 1 && channelCount !== 2)) {
    throw new Error("Input must be mono or stereo at a sample rate between 8 and 192 kHz.");
  }
  const format: InputFormat = extension === ".wav" ? "WAV" : "MP3";
  const duration = Number(container?.duration);
  return { input, format, sampleRate, channelCount, duration };
}

export async function readAudio(filename: string): Promise<{ audio: AudioBufferData; format: InputFormat }> {
  const { input, format, sampleRate, channelCount } = await probeAudio(filename);
  const raw = await runDecoder("ffmpeg", [
    "-nostdin", "-xerror", ...input, "-map", "0:a:0", "-c:a", "pcm_f32le", "-f", "f32le", "pipe:1"
  ], decodedByteLimit);
  const frameBytes = channelCount * 4;
  if (raw.length === 0 || raw.length % frameBytes !== 0) throw new Error("Input contains no complete audio frames.");

  const frames = raw.length / frameBytes;
  const channels = Array.from({ length: channelCount }, () => new Float32Array(frames));
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channelCount; channel++) {
      const sample = raw.readFloatLE(frame * frameBytes + channel * 4);
      if (!Number.isFinite(sample)) throw new Error("Input contains a non-finite audio sample.");
      channels[channel][frame] = sample;
    }
  }
  return { audio: { sampleRate, channels }, format };
}

export async function visualizeAudio(filename: string) {
  const { input, format, sampleRate, channelCount, duration } = await probeAudio(filename);
  if (duration * sampleRate * channelCount * 4 > decodedByteLimit) {
    throw new Error("Input exceeds the 256 MiB decoded audio limit.");
  }
  const filters = [
    "[0:a:0]asplit[wave][spectrum]",
    "[wave]showwavespic=s=972x200:split_channels=1:filter=peak:draw=full:colors=0x62B8FF|0x59D6AD,format=rgb24,pad=1200:200:(ow-iw)/2:0[w]",
    "[spectrum]showspectrumpic=s=1200x420:legend=1:scale=log:fscale=log:color=viridis:drange=96,scale=1200:-1,format=rgb24[s]",
    "[w][s]vstack[visuals]"
  ].join(";");
  const png = await runDecoder("ffmpeg", [
    "-nostdin", "-xerror", ...input, "-filter_complex", filters,
    "-map", "[visuals]", "-frames:v", "1", "-c:v", "png", "-threads:v", "1", "-f", "image2pipe", "pipe:1"
  ], 16 * 1024 * 1024);
  if (png.length === 0) throw new Error("No visualization was produced for this input.");
  return { png, format, sampleRate, channels: channelCount, duration: Number.isFinite(duration) ? duration : undefined };
}
