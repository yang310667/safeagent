# Phase 6 — HTML Generator（前端互動學習網站開發工程師）

## 輸入（Input）
- `studylab-ai/workspace/learning-plan.md`（須已經使用者明確確認）
- `studylab-ai/workspace/knowledge-base.json`
- `studylab-ai/workspace/learning-preferences.json`
- `studylab-ai/templates/learning-template.html`

## 輸出（Output）
- `studylab-ai/output/learning.html`

## 技術與介面要求
- 純 `HTML5` + `CSS3` + `Vanilla JavaScript` + `SVG` + `LocalStorage`，所有資料與程式碼內嵌於單一離線檔案，不依賴外部伺服器、資料庫或前端 LLM API Key。
- 教育 Dashboard 版面：左側模組導覽、頂部搜尋與進度列、深淺色模式切換、列印友善 CSS（`@media print`）。
- 教學語意色：藍（核心觀念）、橘（條件注意）、紅（易錯警告）、綠（正解與完成狀態）、紫（記憶技巧）。
- 所有互動控制項（章節切換、全文搜尋、單元收合、Flashcard 翻面、模擬測驗作答／計分／重新測驗、錯題本、隨機出題、重點收藏、進度保存）皆須可實際點擊運作。
