---
name: cleaner-dsp
description: クリーナーの音声分析・DSP・推奨処理の変更に使う。変更範囲から必要な確認を選ぶ。
---

# suno-artifact-cleaner-oss

1. `git status --short` で既存の編集を把握し、対象ファイルとその利用箇所を追う。
2. 変更前後に同じ合成入力（無音・ピーク付近の正弦波・固定シードの高域ノイズ）と同じプリセットを使う。尺・チャンネルを照合し、推定 LUFS とピークの変化を処理目的と既存の許容差に照らす。モノ合成だけでなく各チャンネルの非有限サンプル・意図しないクリップも確認する。音質に言及する場合は測定結果と音量を揃えた試聴の所見を分け、未試聴なら明記する。
3. ルートで `python3 .agents/skills/cleaner-dsp/scripts/check.py` を実行。差分と構成の検査結果を、実動作の検証とは分けて扱う。
4. package.json の engines・packageManager とロックファイルを確認。依存がない場合は完全なチェックアウトで `npm ci`。既存の作業環境を再初期化しない。
5. 対象テストの例は `npm test -- src/tests/dsp.test.ts`。関連ファイルに置き換えて再実行する。共有型は `npm run typecheck`、広い変更は `npm run test` で検証範囲を広げる。

上記のテスト例は依存導入後に `python3 .agents/skills/cleaner-dsp/scripts/check.py --focused` でも実行できる。対象外の修正では該当するテストを直接選ぶ。
