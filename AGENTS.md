# suno-artifact-cleaner-oss

## Codex での作業

クリーナーの音声分析・DSP・推奨処理の変更には `cleaner-dsp` を使える。既存の差分を確認し、依頼に必要な範囲で調査・修正・検証を進める。再現できる不具合は修正前後で同じ条件を試す。
軽量チェックはルートで `python3 .agents/skills/cleaner-dsp/scripts/check.py`。変更に応じて追加の検証を選び、未実施の項目を区別する。
