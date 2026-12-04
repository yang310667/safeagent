---
name: studylab-ai
description: >-
  StudyLab AI — 將 PDF 教材轉化為具備知識架構、視覺圖表、比較表格與互動測驗之獨立 HTML 學習網站。
  當使用者提供 PDF 教材、要求將教材整理成複習網頁，或提及 StudyLab AI／證照考試教材整理時啟用。
  嚴禁跳過 Phase 1 解析、Phase 2 需求詢問與 Phase 5 方案確認而直接產出最終 HTML。
---

# StudyLab AI — 智慧教材分析與互動式學習平台工作流

執行本 Skill 時，請同步遵守 [studylab-ai/AGENTS.md](../../studylab-ai/AGENTS.md) 的教學品質與領域誠實規範，並依序通過 6 個階段（不可跳過確認門檻）：

## 可用工具與目錄對應

- **PDF 逐頁擷取腳本**：`.agents/skills/studylab-ai/scripts/extract-pdf.mjs`
- **輸入教材目錄**：`studylab-ai/input/`
- **階段 Prompt 規範**：`studylab-ai/prompts/`（依序讀取執行）
- **HTML 網站模板**：`studylab-ai/templates/learning-template.html`
- **工作狀態輸出區**：`studylab-ai/workspace/`
  - `source-index.json`（Phase 1 輸出）
  - `learning-preferences.json`（Phase 2 輸出）
  - `knowledge-base.json`（Phase 3 / 4 輸出）
  - `learning-plan.md`（Phase 5 方案確認書）
  - `review-report.md`（Phase 6 品質審查報告）
- **最終產出**：`studylab-ai/output/learning.html`

## 標準執行流程（Phase Gates）

1. **Phase 1 — PDF 教材解析**（參照 `studylab-ai/prompts/pdf-analyzer.md`）
   - 先檢查 `studylab-ai/input/`（或使用者指定路徑）是否有目標 PDF。
   - 若無檔案，停止並明確告知缺少 PDF，不得憑印象或網路搜尋代替教材分析。
   - 執行：`node .agents/skills/studylab-ai/scripts/extract-pdf.mjs "<pdf-path>" studylab-ai/workspace/source-index.json`
   - 產出包含總頁數、目錄脈絡、可擷取／疑難（疑似掃描）頁次、專有名詞、法規條件與數字候選的 `source-index.json`。
2. **Phase 2 — 教材摘要回報與需求確認**（參照 `studylab-ai/prompts/learning-interviewer.md`）
   - 向使用者說明文件大綱、可分領域，以及適合表格／流程圖／閃卡的內容。
   - 只詢問尚未確認的需求（避免重複詢問已知條件），提供推薦組合並**停止等待確認**，寫入 `learning-preferences.json`。
3. **Phase 3 & 4 — 知識結構化與考照模組設計**（參照 `knowledge-organizer.md`、`exam-generator.md`）
   - 若目標為證照考試，自動切換為 7 大考照模組（01 觀念理解、02 法規重點、03 數字必背、04 易混淆比較、05 實務案例、06 模擬題庫、07 考前衝刺）。
   - 寫入 `studylab-ai/workspace/knowledge-base.json`，保留 `[PDF 第 X 頁]` 與來源性質標註。
4. **Phase 5 — 提出教材製作提案並等待確認**
   - 輸出 `studylab-ai/workspace/learning-plan.md`（章節架構、視覺化方式、缺漏疑義、1–2 個範例）。
   - **未經使用者明確確認方案前，絕對不得產出最終 `output/learning.html`。**
5. **Phase 6 — 產出獨立離線 HTML 學習網站**（參照 `html-generator.md` 與 `templates/learning-template.html`）
   - 將結構化知識庫內嵌至獨立 HTML5 + Vanilla JS + SVG + LocalStorage 網站（`studylab-ai/output/learning.html`），禁止硬寫任何 API Key 或外部付費依賴。
6. **Phase 7 — 教材與網站品質審查**（參照 `quality-reviewer.md`）
   - 驗證條文數字一致性、頁碼標註、搜尋、閃卡、模擬考計分、錯題本、深淺色切換與離線開啟能力，將結果寫入 `studylab-ai/workspace/review-report.md`（未實際開啟驗證的項目必須誠實標註為「待驗證」）。
