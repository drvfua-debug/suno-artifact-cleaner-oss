"use client";

import { MOBILE_EQ_BANDS, MOBILE_EQ_PRESETS, getMobileEqPreset, mobileEqBandLabel } from "@/lib/audio/mobileEq";
import type { ProcessingParams } from "@/lib/audio/types";

type Props = {
  params: ProcessingParams;
  setParams: (params: ProcessingParams) => void;
  onApply: () => void;
  canApply: boolean;
  busy: boolean;
};

function Slider({
  label,
  description,
  value,
  min,
  max,
  step = 1,
  onChange
}: {
  label: string;
  description: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="grid gap-1.5 text-xs">
      <div className="flex items-center justify-between gap-3">
        <span className="font-medium text-slate-100">{label}</span>
        <span className="shrink-0 text-muted">{value}</span>
      </div>
      <div className="leading-relaxed text-muted">{description}</div>
      <input className="range w-full" type="range" value={value} min={min} max={max} step={step} onChange={(event) => onChange(Number(event.currentTarget.value))} />
    </label>
  );
}

export function MobileEqPanel({ params, setParams, onApply, canApply, busy }: Props) {
  const update = (patch: Partial<ProcessingParams>) => setParams({ ...params, ...patch });
  const preset = getMobileEqPreset(params.mobileEqPresetId);
  const scaledGains = preset.gainsDb.map((gain) => gain * ((params.mobileEqStrength ?? 0) / 100));
  const mobileEqActive = params.mobileEqEnabled || params.mobileEqDeharshEnabled;

  return (
    <div className="rounded border border-line bg-panel p-4">
      <div className="mb-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">スマホEQ書き出し</h2>
            <p className="mt-1 text-xs text-muted">別プロジェクトのスマホ用音楽プレイヤーEQを、再生だけでなくWAV保存にも焼き込みます。</p>
          </div>
          <label className="inline-flex items-center gap-2 text-sm">
            <span>{mobileEqActive ? "ON" : "OFF"}</span>
            <input
              type="checkbox"
              checked={mobileEqActive}
              onChange={(event) => update(event.currentTarget.checked ? { mobileEqEnabled: true } : { mobileEqEnabled: false, mobileEqDeharshEnabled: false })}
            />
          </label>
        </div>
      </div>

      <div className={`grid gap-3 ${mobileEqActive ? "" : "opacity-50"}`}>
        <label className="grid gap-1.5 text-xs">
          <span className="font-medium text-slate-100">EQプリセット</span>
          <select
            className="rounded border border-line bg-panel2 px-3 py-2 text-sm"
            value={params.mobileEqPresetId}
            onChange={(event) => update({ mobileEqPresetId: event.currentTarget.value, mobileEqEnabled: event.currentTarget.value !== "flat" })}
          >
            {MOBILE_EQ_PRESETS.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
          <span className="leading-relaxed text-muted">{preset.description}</span>
        </label>

        <Slider
          label="反映量"
          description="100%でスマホプレイヤーと同じEQカーブです。WAVに焼き込む時は60-80%から試すと安全です。"
          value={params.mobileEqStrength}
          min={0}
          max={100}
          onChange={(value) => update({ mobileEqStrength: value })}
        />

        <label className="grid gap-1 rounded border border-line bg-panel2 p-3 text-sm">
          <span className="flex items-center justify-between gap-3">
            <span>スマホEQ側の高域刺さり抑制も反映</span>
            <input type="checkbox" checked={params.mobileEqDeharshEnabled} onChange={(event) => update({ mobileEqDeharshEnabled: event.currentTarget.checked })} />
          </span>
          <span className="text-xs leading-relaxed text-muted">サ行、金属感、痛い高域をスマホプレイヤー側と同じ考え方で軽く抑えます。</span>
        </label>

        <Slider
          label="高域刺さり抑制レベル"
          description="1が弱く、5が強めです。メインボーカルが遠くなる時は下げてください。"
          value={params.mobileEqDeharshLevel}
          min={1}
          max={5}
          onChange={(value) => update({ mobileEqDeharshLevel: value })}
        />

        <div className="rounded border border-line bg-panel2 p-3">
          <div className="mb-2 text-xs font-semibold text-slate-100">焼き込みEQカーブ</div>
          <div className="grid grid-cols-5 gap-2 sm:grid-cols-10">
            {MOBILE_EQ_BANDS.map((band, index) => (
              <div key={band} className="rounded bg-slate-950/50 px-2 py-2 text-center">
                <div className="text-[10px] text-muted">{mobileEqBandLabel(band)}</div>
                <div className={`mt-1 text-xs font-semibold ${scaledGains[index] >= 0 ? "text-emerald-200" : "text-amber-200"}`}>
                  {scaledGains[index] >= 0 ? "+" : ""}{scaledGains[index].toFixed(1)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-4 rounded border border-sky-300/25 bg-sky-300/10 p-3">
        <button
          disabled={!canApply || busy}
          onClick={onApply}
          className="w-full rounded bg-sky-300 px-4 py-3 text-sm font-semibold text-slate-950 disabled:opacity-40"
        >
          スマホEQ込みで現在の設定を適用
        </button>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          EQで音量が上がる場合があるため、最後にLimiterで0dBFS超過を防ぎます。保存前にA/BとDifferenceで確認してください。
        </p>
      </div>
    </div>
  );
}
