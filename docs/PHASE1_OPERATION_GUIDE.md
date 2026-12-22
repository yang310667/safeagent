# SafeAgent 2.0 — Phase 1 操作說明（Operation Guide）

本文件說明 SafeAgent 2.0 Phase 1 新增之**官方法規 XML 匯入模組**、**逐條原文查閱**、**Dataset Lab 訓練資料管理**及**升級後 Hybrid AI Workspace Agent** 的標準操作流程。

---

## 1. 官方法規 XML 匯入工具（Python）

### 線上從政府資料開放平臺自動匯入《職業安全衛生法》（`N0060001`）

```bash
python3 tools/law_importer/import_law.py --pcode N0060001
```

### 日後擴充匯入其他法規

```bash
python3 tools/law_importer/import_law.py --pcode N0060001,N0060013,N0060027
```

### 本機官方 XML / ZIP 離線匯入（Fallback）

若無法直連政府資料開放平臺，請自行至 https://data.gov.tw/dataset/18289 下載官方 ZIP／XML 後執行：

```bash
python3 tools/law_importer/import_law.py --input /path/to/official_laws.zip --pcode N0060001
```

### 執行 Python 單元測試

```bash
python3 -m unittest discover -s tools/law_importer -v
```

---

## 2. 查閱官方法規逐條原文與版本

1. 前往側邊欄 **Knowledge → 職安知識庫**。
2. 點選右上角 **「官方法規原文」** 分頁。
3. 可透過「精確條號（如 `6`、`15-1`、`26`）」、「關鍵字」或「生效狀態（已生效／尚未生效／不明）」檢索，並於右側檢視完整原文、修正日期、生效註記、唯一識別碼及全國法規資料庫單條查閱連結。

---

## 3. 使用 Research → Dataset Lab 管理訓練與評估資料集

1. 前往側邊欄 **Research → Dataset Lab**。
2. **檢視分布**：上方即時呈現 10 大標準危害（`HAZ-01`～`HAZ-10`）筆數與 `training / validation / test`、`approved / pending / rejected`、`public_case / synthetic_ai` 統計。
3. **新增作業情境**：填寫標題、標準作業類型、情境描述、多選標準危害代碼、缺少資訊並勾選已驗證《職業安全衛生法》條文。
4. **LLM 輔助生成候選（選用）**：輸入主題提示點擊「生成候選」，後端透過服務端 `OPENAI_API_KEY` 產出候選情境與標籤，並**強制標記為 `synthetic_ai` 且 `reviewStatus = pending`**，同時交叉驗證法條條號是否真實存在於官方 XML。
5. **人工審核與正式訓練集匯出**：
   - 於清單中點擊「核准（approved）」或「駁回（rejected）」，並切換 `training / validation / test`。
   - 點擊 **「匯出正式訓練集（僅 Approved）」**：系統自動過濾所有未審核的 `pending`／`rejected` 資料，確保未審核合成資料絕不混入正式訓練集。
   - **重要提醒**：本階段不寫入雲端資料庫，新增與審核修改暫存於瀏覽器 `localStorage`，請定期點擊「匯出完整備份」或「匯出正式訓練集」保存 `.jsonl`。

---

## 4. Workspace Agent 升級功能

- **精確法規條號驗證（`lookup_law_article`）**：Agent 引用《職業安全衛生法》條號時會主動查詢官方 XML 逐條原文，並於「Agent Execution Trace」與「參考資料區」呈現版本與生效狀態。
- **結構化危害與規則檢索（`identify_hazards`）**：可依作業類型（`workType`）與標準危害代碼（`HAZ-01`～`HAZ-10`）查出對應作業關聯與必要現場檢查項目。
- **時間維度區分與資料不足誠實回報**：危害卡片標示「當前作業危害」、「未來作業危害」或「推測性危害（待確認）」；查無對應法規時明確顯示「資料不足提醒」，絕不虛構法條。
- **風險評分安全閘門**：5×5 風險矩陣分數仍嚴格保留人工確認機制（`calculate_risk` 須經使用者明確確認現場條件後方可計算）。
