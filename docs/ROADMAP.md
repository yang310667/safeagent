# SafeAgent 開發路線圖（Roadmap）

本專案採分階段漸進式開發，共規劃七個主要階段：

| 階段 | 主題 | 核心交付項目 | 目前狀態 |
| --- | --- | --- | --- |
| **Day 1** | **專案初始化與基礎架構** | Monorepo 建置、Vue 3 桌面版 Layout 與頁面骨架、Cloudflare Workers + Hono 基礎 API（`/api/health`、`/api/config`、`/api/agent/chat` 501）、前後端連線檢查、GitHub Pages CI/CD 設定與基礎測試 | **已完成** |
| **Day 2** | **官方職安資料蒐集與知識庫** | 查證官方來源並建置結構化 JSON / Markdown 知識庫與公開職災案例、實作知識庫與案例查詢 API 及前端檢索介面 | **已完成** |
| **Day 3** | **OpenAI Live Agent 與 Function Calling** | 整合 OpenAI Responses API（Single Agent）、實作知識檢索與危害辨識工具呼叫、啟用 Workspace Live Agent 對話分析 | **已完成** |
| **Day 4** | **風險矩陣與結構化報告** | 確認官方風險評估指引後實作 5×5 風險矩陣計算規則、改善前與剩餘風險紀錄、結構化初步評估報告與 ECharts 視覺化 | **已完成** |
| **Day 5** | **SSE Streaming 與 Agent Execution Trace** | 實作後端 SSE 即時串流輸出、前端逐步顯示工具呼叫狀態、耗時與可追溯參考資料來源 | **已完成** |
| **Day 6** | **Agent 測試與評估** | 建立測試案例集，針對危害辨識完整性、法規引用正確性、來源可追溯性、風險計算與無依據內容率進行實測與紀錄 | **已完成** |
| **Day 7** | **正式部署與備審展示優化** | Cloudflare Workers 正式部署、GitHub Pages 發布驗證、文件統整與陽明交通大學碩士在職專班備審展示準備 | **已完成** |
| **Extension V2** | **StudyLab AI V2 教學導向教材重構** | 九大知識分類（`CORE_CONCEPT`～`APPLICATION` vs 預設收合 `BACKGROUND`/`METADATA`）、三類日期／年份分離規則、3 代表單元試作確認閘門、12 項教學品質檢查與離線 SVG 互動 HTML 學習網站產出 | **已完成** |
| **Extension V3** | **跨領域法規擴充、PDF 頁碼檢索、本機對話歷史與公開留言板** | 擴充勞動法令、半導體安全（含 SEMI S2）、無人機作業（民航法規＋工安巡檢）與進階風險評估（CCB／PSM／ISO 45001）共 20 筆知識條目、升級加權全文檢索與同義詞、工作台無預選範例下拉選單、本機對話歷史（`localStorage`）與參考 PDF 逐頁分塊掛載（`IndexedDB` + `search_reference_pdfs`）、以及 Cloudflare D1 公開交流留言板（含 `X-Admin-Key` 管理員刪除保護） | **已完成** |
| **SafeAgent 2.0 Phase 1** | **《職業安全衛生法》專業知識庫、Repository Pattern 與 Dataset Lab** | 建置 Python 官方 XML/ZIP 法規匯入模組（實際匯入 `data.gov.tw` 職業安全衛生法 `N0060001` 61 條原文）、分離管理 `laws` / `hazard_relations` / `safety_rules` / `datasets` 與 JSON Schema 驗證、建立 10 大標準化危害 ID（`HAZ-01`～`HAZ-10`）、實作 Repository Pattern（預留 D1 遷移）、升級 Workspace Agent（`lookup_law_article` 精確條號查詢、作業×危害結構化檢索、當前／未來／推測性危害區分、資料不足明確提示）與新增 Research 區 **Dataset Lab** 頁面（多標籤標註、審核隔離、JSONL 匯出入與分布統計） | **已完成** |
| **SafeAgent 2.0 Phase 2** | **專業危害辨識 ML 模型與 Hybrid AI 系統** | 建置 `ml/` 多標籤分類模組（TF-IDF 中文 char n-gram + OneVsRest LogisticRegression + MultiLabelBinarizer）、依 `caseGroupId` 群組拆分防 Data Leakage、本機 FastAPI 模型服務（`/api/ml/status`、`/api/ml/dataset/stats`、`/api/ml/hazard/predict`）、新增 `predict_hazards_ml` 工具與模型／規則分歧保守警示、Workspace 新增五區塊來源透明視圖、Evaluation 新增 Baseline A / B / C vs Proposed Hybrid AI 四組研究比較（本機實作與測試完成，未部署） | **已完成（本機驗證）** |
