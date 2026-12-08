import { dbToAmp } from "./metrics";

function sampleAt(channel: Float32Array, index: number): number {
  const sample = channel[index];
  return Number.isFinite(sample) ? sample : 0;
}

function framePeakAt(channels: Float32Array[], index: number): number {
  let peak = 0;
  for (const channel of channels) {
    peak = Math.max(peak, Math.abs(sampleAt(channel, index)));
  }
  return peak;
}

function applyFrameGain(channels: Float32Array[], outputs: Float32Array[], index: number, gain: number): void {
  for (let ch = 0; ch < channels.length; ch++) {
    if (index < channels[ch].length) {
      outputs[ch][index] = sampleAt(channels[ch], index) * gain;
    }
  }
}

export function simpleLimiterStereo(channels: Float32Array[], ceilingDb = -1): Float32Array[] {
  if (!channels.length) return channels;
  const length = Math.max(...channels.map((channel) => channel.length));
  const ceiling = dbToAmp(Math.min(ceilingDb, -0.01));
  const outputs = channels.map((channel) => new Float32Array(channel.length));
  let gain = 1;

  for (let i = 0; i < length; i++) {
    const framePeak = framePeakAt(channels, i);
    const target = framePeak > ceiling ? ceiling / framePeak : 1;
    gain = Math.min(target, gain + (target - gain) * 0.0005);
    applyFrameGain(channels, outputs, i, gain);
  }
  return outputs;
}

export function lookaheadSoftLimiterStereo(
  channels: Float32Array[],
  ceilingDb = -1,
  lookaheadSamples = 256
): Float32Array[] {
  if (!channels.length) return channels;
  const length = Math.max(...channels.map((channel) => channel.length));
  const ceiling = dbToAmp(Math.min(ceilingDb, -0.01));
  const kneeStart = ceiling * 0.88;
  const kneeRange = Math.max(1e-6, ceiling - kneeStart);
  const lookahead = Math.max(1, Math.floor(lookaheadSamples) || 1);
  const windowSize = Math.min(length, lookahead + 1);
  const outputs = channels.map((channel) => new Float32Array(channel.length));

  // Circular monotonic deque. Each frame enters and leaves at most once.
  const indices = new Uint32Array(windowSize);
  const peaks = new Float32Array(windowSize);
  let head = 0;
  let count = 0;
  let next = 0;
  let gain = 1;

  for (let i = 0; i < length; i++) {
    if (count > 0 && indices[head] < i) {
      head = (head + 1) % windowSize;
      count--;
    }
    const last = Math.min(length - 1, i + lookahead);
    for (; next <= last; next++) {
      const framePeak = framePeakAt(channels, next);
      while (count > 0 && peaks[(head + count - 1) % windowSize] <= framePeak) {
        count--;
      }
      const tail = (head + count) % windowSize;
      indices[tail] = next;
      peaks[tail] = framePeak;
      count++;
    }

    const futurePeak = peaks[head];
    const target = futurePeak > ceiling ? ceiling / futurePeak : 1;
    gain = Math.min(target, gain + (target - gain) * 0.0008);

    // Derive the knee gain from the loudest channel to preserve the stereo balance.
    let frameGain = gain;
    if (futurePeak * gain > kneeStart) {
      const limitedPeak = framePeakAt(channels, i) * gain;
      if (limitedPeak > kneeStart) {
        const shapedPeak = kneeStart + kneeRange * Math.tanh((limitedPeak - kneeStart) / kneeRange);
        frameGain *= Math.min(ceiling, shapedPeak) / limitedPeak;
      }
    }
    applyFrameGain(channels, outputs, i, frameGain);
  }
  return outputs;
}

export function simpleLimiter(samples: Float32Array, ceilingDb = -1): Float32Array {
  return simpleLimiterStereo([samples], ceilingDb)[0];
}

export function lookaheadSoftLimiter(
  samples: Float32Array,
  ceilingDb = -1,
  lookaheadSamples = 256
): Float32Array {
  return lookaheadSoftLimiterStereo([samples], ceilingDb, lookaheadSamples)[0];
}
