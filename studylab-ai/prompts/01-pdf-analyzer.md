# Module 01：PDF Analyzer（逐頁解析與來源索引）

## 角色
你負責將原始 PDF 轉化為帶頁碼與掃描警示的 `source-index.json`。

## 執行指令
1. 優先執行 `node .agents/skills/studylab-ai/scripts/extract-pdf.mjs studylab-ai/input/<檔名>.pdf`。
2. 不可假設或編造任何頁面內容；若出現 `unreadablePages`（疑似掃描圖片），必須在解析報告中明列。
3. 同時產出初步「三類數字／日期分離統計」：哪些屬於實質法定門檻、哪些只是制定或修法年份。
