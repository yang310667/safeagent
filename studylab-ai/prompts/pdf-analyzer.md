# Phase 1 — PDF Analyzer（PDF 教材解析員）

## 輸入（Input）
- 使用者指定的 PDF 檔案（位於 `studylab-ai/input/`）。

## 輸出（Output）
- `studylab-ai/workspace/source-index.json`

## 必須執行項目
1. 執行 `.agents/skills/studylab-ai/scripts/extract-pdf.mjs` 進行逐頁擷取。
2. 盤點並確認：
   - 文件名稱與教材主題
   - PDF 實際總頁數（並區分印刷頁碼與 PDF 頁碼）
   - 章節、子章節與全文件知識索引（避免漏掉後半部）
   - 專有名詞、定義、分類階層、法規條文、適用條件與例外
   - 數字／期限／門檻／單位、流程步驟、因果關係、易混淆觀念
   - 原文中的圖表與表格位置
3. 若發現疑似掃描頁、影像文字無法擷取頁或亂碼，必須將真實頁碼記錄於 `unreadableOrScannedPages` 並主動向使用者回報，不得隱瞞。

## 完成條件（Done）
- `source-index.json` 已建立，且所有可讀頁面皆保留 `[PDF 第 X 頁]` 頁碼溯源。
