import { describe, expect, it } from "vitest";
import { estimateWavSampleRate } from "@/lib/audio/decode";
import { encodeWav } from "@/lib/audio/encodeWav";

describe("wav encoder", () => {
  it("creates a valid RIFF/WAVE header", async () => {
    const blob = encodeWav({ sampleRate: 44100, channels: [new Float32Array([0, 0.5, -0.5])] }, 16);
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const text = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
    expect(text(0, 4)).toBe("RIFF");
    expect(text(8, 12)).toBe("WAVE");
    expect(text(12, 16)).toBe("fmt ");
    expect(text(36, 40)).toBe("data");
  });

  it("preserves the source sample rate in the WAV header", async () => {
    const blob = encodeWav({ sampleRate: 48000, channels: [new Float32Array([0, 0.1, -0.1])] }, 16);
    const buffer = await blob.arrayBuffer();
    expect(estimateWavSampleRate(buffer)).toBe(48000);
  });

  it("pads an odd-length mono 24-bit data chunk without counting the pad as audio", async () => {
    const blob = encodeWav({ sampleRate: 44100, channels: [new Float32Array(3)] }, 24);
    const view = new DataView(await blob.arrayBuffer());
    expect(view.byteLength).toBe(54);
    expect(view.getUint32(4, true)).toBe(46);
    expect(view.getUint32(40, true)).toBe(9);
    expect(view.getUint8(53)).toBe(0);
  });

  it("zeros the final samples to prevent export tail clicks", async () => {
    const samples = new Float32Array(4410).fill(0.7);
    const blob = encodeWav({ sampleRate: 44100, channels: [samples] }, 16);
    const buffer = await blob.arrayBuffer();
    const view = new DataView(buffer);
    const lastSample = view.getInt16(buffer.byteLength - 2, true);
    expect(lastSample).toBe(0);
  });

  it("rounds dithered 16-bit PCM and clamps full-scale values", async () => {
    const samples = Float32Array.of(-100.4 / 32768, -1, 1, 2, -2);
    const wav = encodeWav({ sampleRate: 44100, channels: [samples] }, 16, { fadeTail: false });
    const view = new DataView(await wav.arrayBuffer());
    const pcm = Array.from({ length: samples.length }, (_, i) => view.getInt16(44 + i * 2, true));
    expect(pcm).toEqual([-101, -32768, 32767, 32767, -32768]);
  });
});
