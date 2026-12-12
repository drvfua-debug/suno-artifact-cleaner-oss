---
name: cleaner-dsp
description: クリーナーの音声分析・DSP・推奨処理の変更に使う。変更範囲から必要な確認を選ぶ。
---

# suno-artifact-cleaner-oss

1. `git status --short` で既存の編集を把握し、対象ファイルとその利用箇所を追う。
2. 合成音で無音・高域ノイズ・ピーク付近を比較。NaN、クリップ、長さとチャンネル数の変化を確認し、聴感評価と測定値を分ける。
3. ルートで `python3 .agents/skills/cleaner-dsp/scripts/check.py` を実行。差分と構成の検査結果を、実動作の検証とは分けて扱う。
4. package.json の engines・packageManager とロックファイルを確認。依存がない場合は完全なチェックアウトで `npm ci`。既存の作業環境を再初期化しない。
5. 対象テストの例は `npm test -- src/tests/dsp.test.ts`。関連ファイルに置き換えて再実行する。共有型は `npm run typecheck`、広い変更は `npm run test` で検証範囲を広げる。

上記のテスト例は依存導入後に `python3 .agents/skills/cleaner-dsp/scripts/check.py --focused` でも実行できる。対象外の修正では該当するテストを直接選ぶ。
