# Phase 7 — Content & Quality Reviewer（品質審查員）

## 輸入（Input）
- `studylab-ai/workspace/source-index.json`
- `studylab-ai/workspace/knowledge-base.json`
- `studylab-ai/output/learning.html`

## 輸出（Output）
- `studylab-ai/workspace/review-report.md`

## 必查項目
1. **教材正確性**：條文／數字／條件／例外是否與 `source-index.json` 一致、PDF 頁碼是否標註正確、有無矛盾或遺漏。
2. **網站功能**：獨立開啟可行性、JS 執行無錯、搜尋／計分／閃卡翻面／錯題本／收藏／LocalStorage 進度／列印排版／深淺模式／表格無溢出。
3. **誠實報告**：已實測通過項目與未能驗證項目必須分開列出，嚴禁未測先報全部通過。
