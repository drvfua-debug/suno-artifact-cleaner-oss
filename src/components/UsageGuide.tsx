"use client";

const workflowSteps = [
  {
    title: "1. ファイルを読み込む",
    body: "WAVまたはMP3をドロップ、またはファイル選択で読み込みます。読み込み後は自動で解析され、おすすめ補正タイプと初期数値が選ばれます。保存はWAV形式です。"
  },
  {
    title: "2. 解析結果を見る",
    body: "Repair画面では、後半劣化スコア、主原因、最大劣化区間、前半・中盤・後半スコア、劣化タイムラインを確認します。数値は推定なので、耳での確認も必ず行ってください。"
  },
  {
    title: "3. 補正タイプを選ぶ",
    body: "基本は自動選択された補正タイプを使います。迷った場合はBalanced相当の設定から始め、痛い部分が残る時だけ少し強めます。完全に自分で調整したい場合は完全マニュアルを選びます。"
  },
  {
    title: "4. 補正する",
    body: "補正するボタン、または下部の現在の設定を適用で処理します。設定を変更しただけでは音は変わりません。変更後は必ず再適用してください。"
  },
  {
    title: "5. A/Bと差分を聴く",
    body: "OriginalとProcessedを切り替えて、同じ再生位置で聴き比べます。Removedは削った成分、Addedは足した成分の確認用です。Removedに主旋律や楽器本体が大きく出る場合は補正が強すぎます。"
  },
  {
    title: "6. 保存する",
    body: "問題なければWAV保存を押します。ファイル名は元の名前に保存回数が付いた形で保存されます。Reportを保存すると解析値と処理設定をJSONで残せます。"
  }
];

const modeGuides = [
  {
    title: "Repair",
    subtitle: "通常の補正画面",
    items: [
      "高域ノイズ、刺さり、歯擦音、金属感、こもり、ピーク余裕を確認します。",
      "長い曲で途中から荒れる場合は、劣化タイムラインと最大劣化区間を見ます。",
      "まずは自動提案の設定で補正し、必要な時だけManualへ進みます。"
    ]
  },
  {
    title: "Compare",
    subtitle: "2ファイル比較",
    items: [
      "補正前と補正後、または別の書き出し同士を比較します。",
      "音量差、高域ノイズ差、こもり差、ピーク差、総合スコア差を確認できます。",
      "下部プレイヤーではBeforeがOriginal、AfterがProcessed、差分がRemovedとして再生されます。"
    ]
  },
  {
    title: "Finish Check",
    subtitle: "公開前診断",
    items: [
      "1つのファイルを公開前にチェックします。",
      "True Peak推定、LUFS推定、ノイズ、音色バランス、ダイナミクス、ステレオ傾向を見ます。",
      "問題が少ない場合は、大きく補正せずそのまま確認する判断もできます。"
    ]
  },
  {
    title: "Report",
    subtitle: "解析レポート",
    items: [
      "補正前後の表、処理チェーン、タイムライン、設定値を確認します。",
      "analysis-report.jsonは従来の補正レポートです。",
      "master-check-report.jsonはRepair、Compare、Finish Checkをまとめた確認用レポートです。"
    ]
  }
];

const cautionItems = [
  "このツールの解析値は推定です。最終判断はA/B再生と差分確認で行ってください。",
  "ノイズを減らす処理と、明るさや太さを足す処理は別物です。まずは削る補正だけを確認してください。",
  "音量が大きくなると良く聞こえやすいので、A/B音量マッチをONにして比較してください。",
  "差分再生で主旋律、声、楽器本体が大きく聞こえる場合は削りすぎです。",
  "強い補正は音の明るさ、空気感、奥行きを失うことがあります。少しずつ調整してください。",
  "音声ファイルはブラウザ内で処理され、外部送信されません。"
];

export function UsageGuide() {
  return (
    <section id="usage-guide" className="scroll-mt-44 space-y-4 rounded border border-line bg-panel p-4 sm:p-5">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="text-xs font-semibold text-sky-100">使い方ガイド</div>
          <h2 className="mt-1 text-xl font-semibold">読み込みから保存までの流れ</h2>
          <p className="mt-2 max-w-4xl text-sm leading-relaxed text-muted">
            このツールは、読み込んだ音源を解析し、耳に刺さる成分や高域ノイズ、こもり、ピーク余裕を確認しながら補正するためのブラウザ内ツールです。
            最初は自動提案を使い、必要な時だけManualで微調整するのがおすすめです。
          </p>
        </div>
        <a href="#top" className="w-fit rounded border border-line bg-panel2 px-3 py-2 text-xs font-semibold text-slate-200">
          上へ戻る
        </a>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {workflowSteps.map((step) => (
          <div key={step.title} className="rounded border border-line bg-panel2 p-3">
            <h3 className="font-semibold text-slate-100">{step.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">{step.body}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {modeGuides.map((mode) => (
          <div key={mode.title} className="rounded border border-line bg-slate-950/35 p-4">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-lg font-semibold text-slate-100">{mode.title}</h3>
              <span className="text-xs text-muted">{mode.subtitle}</span>
            </div>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted">
              {mode.items.map((item) => (
                <li key={item} className="rounded bg-panel2 px-3 py-2">{item}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <details className="rounded border border-sky-300/25 bg-sky-300/10 p-4" open>
        <summary className="cursor-pointer font-semibold text-sky-50">下部プレイヤーの見方</summary>
        <div className="mt-3 grid gap-2 text-sm leading-relaxed text-muted md:grid-cols-2">
          <div className="rounded bg-slate-950/35 p-3">
            <span className="font-semibold text-slate-100">Original:</span> 読み込んだ元音源です。
          </div>
          <div className="rounded bg-slate-950/35 p-3">
            <span className="font-semibold text-slate-100">Processed:</span> 補正後、またはCompareのAfter側です。
          </div>
          <div className="rounded bg-slate-950/35 p-3">
            <span className="font-semibold text-slate-100">Removed:</span> 削った成分だけを聴く確認用です。
          </div>
          <div className="rounded bg-slate-950/35 p-3">
            <span className="font-semibold text-slate-100">Added:</span> 明るさ、太さ、空気感など足した成分がある時の確認用です。
          </div>
        </div>
      </details>

      <details className="rounded border border-amber-300/25 bg-amber-300/10 p-4" open>
        <summary className="cursor-pointer font-semibold text-amber-50">注意点</summary>
        <ul className="mt-3 grid gap-2 text-sm leading-relaxed text-muted md:grid-cols-2">
          {cautionItems.map((item) => (
            <li key={item} className="rounded bg-slate-950/35 px-3 py-2">{item}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}
