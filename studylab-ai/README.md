# StudyLab AI V2 — 教學導向智慧教材架構

## 解決的核心問題
舊版「PDF 逐頁拆分 + 萬用年份正規表示法 + 無差別摘要」會導致法規制定／修正年份混入考試記憶考點，讓教材淪為「法規沿革時間軸」而非「證照理解與解題工具」。

StudyLab AI V2 透過「**九大知識分類 + 三類日期過濾 + 結構化 `KnowledgeUnit` 資料模型 + 3 代表單元試作確認機制**」，從知識擷取階段根本修正生成邏輯。

## 目錄結構
```text
studylab-ai/
├── AGENTS.md                        # V2 教學原則、知識分類與誠實規範
├── README.md
├── input/                           # 放入原始 PDF（如 1202職業安全衛生法規.pdf）
├── output/                          # 匯出離線互動式 HTML 學習網站
├── schemas/
│   └── knowledge-unit.schema.json   # 前後分離之中間知識單元 JSON Schema
├── prompts/
│   ├── 01-pdf-analyzer.md           # PDF 逐頁索引與掃描檢測
│   ├── 02-knowledge-classifier.md   # 九大知識分類與三類日期過濾規則
│   ├── 03-learning-interviewer.md   # 8 項學習需求訪談與 3 單元試作提案
│   ├── 04-knowledge-designer.md     # 14 種視覺化選擇與 12 要素單元設計
│   ├── 05-quality-reviewer.md       # 12 項教育品質與誠實審查機制
│   └── 06-html-generator.md         # 離線互動 HTML Dashboard 產出
├── templates/
│   └── learning-template.html
└── workspace/
    └── learning-preferences.json
```
