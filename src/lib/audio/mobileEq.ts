export type MobileEqPreset = {
  id: string;
  name: string;
  description: string;
  gainsDb: number[];
};

export const MOBILE_EQ_BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export const MOBILE_EQ_PRESETS: MobileEqPreset[] = [
  { id: "flat", name: "Flat", description: "スマホプレイヤーEQを足さない基準設定です。", gainsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: "rock", name: "Rock", description: "低域と高域を少し持ち上げ、ギターやドラムの勢いを出します。", gainsDb: [4, 3, -1, -3, -1, 2, 4, 5, 5, 5] },
  { id: "pop", name: "Pop", description: "中域を前に出して、歌や主旋律を聴きやすくします。", gainsDb: [-1, 2, 4, 5, 3, 0, -1, -1, -1, -1] },
  { id: "jazz", name: "Jazz", description: "低域と空気感を軽く足し、丸い質感にします。", gainsDb: [3, 2, 1, 2, -1, -1, 0, 1, 3, 4] },
  { id: "classical", name: "Classical", description: "低域の支えと高域の抜けを足す広めのEQです。", gainsDb: [4, 3, 2, 1, -1, -1, 0, 2, 3, 4] },
  { id: "dance", name: "Dance", description: "低域と高域を持ち上げ、派手めのリスニング感にします。", gainsDb: [5, 4, 2, 0, 0, -2, -1, 1, 4, 5] },
  { id: "bass-boost", name: "Bass Boost", description: "低域の量感を足します。こもる場合は強度を下げてください。", gainsDb: [7, 6, 5, 3, 1, 0, 0, 0, 0, 0] },
  { id: "vocal", name: "Vocal", description: "1kHz前後を中心に歌や主旋律を前に出します。", gainsDb: [-2, -1, 0, 2, 4, 5, 4, 2, 0, -1] },
  { id: "power", name: "Power", description: "強めのスマホEQです。書き出し時はクリップ防止Limiterを併用します。", gainsDb: [3, 6, 9, 7, 6, 5, 7, 9, 11, 8] },
  { id: "good", name: "good", description: "Power系から4kHzを少し抑えた設定です。", gainsDb: [3, 6, 9, 7, 6, 5, 7, 4, 11, 8] },
  { id: "high", name: "High", description: "高域の明るさを強めます。ヒスが目立つ音源では控えめにしてください。", gainsDb: [4, 9, 7, 7, 4, 6, 5, 7, 10, 8] }
];

export const MOBILE_DEHARSH_FILTERS = [
  { type: "peaking" as const, frequency: 3200, q: 1.1 },
  { type: "peaking" as const, frequency: 5600, q: 2.3 },
  { type: "peaking" as const, frequency: 8200, q: 2.0 },
  { type: "highshelf" as const, frequency: 11000, q: 0.7 }
];

export const MOBILE_DEHARSH_LEVELS: Record<number, number[]> = {
  1: [-1.0, -1.6, -1.2, -0.8],
  2: [-1.8, -2.8, -2.0, -1.3],
  3: [-2.6, -4.0, -2.8, -2.0],
  4: [-3.5, -5.3, -3.8, -2.8],
  5: [-4.5, -6.8, -5.0, -3.8]
};

export function getMobileEqPreset(id: string | undefined): MobileEqPreset {
  return MOBILE_EQ_PRESETS.find((preset) => preset.id === id) ?? MOBILE_EQ_PRESETS[0];
}

export function mobileEqBandLabel(frequency: number): string {
  return frequency >= 1000 ? `${frequency / 1000}kHz` : `${frequency}Hz`;
}
