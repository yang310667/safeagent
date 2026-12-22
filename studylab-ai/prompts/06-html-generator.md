# Module 06：HTML Generator（前後分離離線 HTML Dashboard）

## 設計目標
將結構化 `StudyKnowledgeUnit[]` 與 `backgroundAndMetadata[]` 分開注入 `<script type="application/json" id="studylab-data">`，由內嵌原生 JavaScript 與 SVG 渲染：
- 左側以「知識主題」為導覽，不以年份時間軸為主軸。
- 「來源・版本・歷史沿革補充」預設使用 `<details>` 收合，不佔用主要學習版面。
- 內建關鍵字搜尋、考點遮罩、深色模式、互動測驗與錯題解析、列印排版，100% 離線可用且無任何外部 API Key。
- 寫入 `<script type="application/json" id="studylab-data">` 前，必須確保所有 `mermaidCode` 皆經 `normalizeMermaidCode()` 整理並通過結構檢核，防止 JSON 跳脫字元或無引號標籤導致圖表解析失敗。
