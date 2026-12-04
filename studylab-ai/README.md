# StudyLab AI — 智慧教材分析與互動式學習平台 Agent

`studylab-ai` 是一個獨立、可重複使用的 Antigravity Learning Agent 工作架構，專注於將 PDF 教材轉化為具備**知識結構、流程／決策視覺圖表、比較對照表、數字必背表與互動測驗系統**的離線 HTML 學習網站。

---

## 1. Antigravity 整合與自動載入機制說明

本專案依據 Antigravity 實際原生機制配置（而非依賴未被系統讀取的私有路徑）：

- **Skill 自動發現路徑**：[SKILL.md](file:///Users/ryanyang/Desktop/公安Agent/.agents/skills/studylab-ai/SKILL.md)
  - 當你在本工作區要求分析 PDF 教材或製作互動學習網頁時，Antigravity 會依 `SKILL.md` 的 YAML Frontmatter 偵測並載入完整多階段工作流。
- **Directory Rules 自動載入**：[AGENTS.md](file:///Users/ryanyang/Desktop/公安Agent/studylab-ai/AGENTS.md)
  - 當 Agent 存取 `studylab-ai/` 目錄內檔案時，會自動載入此規範。
- **PDF 逐頁擷取工具**：[extract-pdf.mjs](file:///Users/ryanyang/Desktop/公安Agent/.agents/skills/studylab-ai/scripts/extract-pdf.mjs)
  - 使用根目錄已安裝之 `pdfjs-dist` 逐頁解析 PDF 文字、區分總頁數與無法擷取頁次，產出 `workspace/source-index.json`。

---

## 2. 目錄結構與輸入輸出契約

```text
studylab-ai/
├── AGENTS.md                       # StudyLab AI 領域誠實與多階段行為規則
├── README.md                       # 使用與啟動說明（本文件）
├── prompts/                        # 六大專業角色模組規格（含 Input/Output/Done）
│   ├── pdf-analyzer.md             # Phase 1：PDF 逐頁解析與結構索引
│   ├── learning-interviewer.md     # Phase 2：需求訪談與推薦設定
│   ├── knowledge-organizer.md      # Phase 3：知識類型對應視覺化設計
│   ├── exam-generator.md           # Phase 4：證照考試 7 大模組與題庫生成
│   ├── html-generator.md           # Phase 6：獨立離線 HTML 網站產出規範
│   └── quality-reviewer.md         # Phase 7：教材與網站互動品質審查
├── templates/
│   └── learning-template.html      # 離線單檔教育 Dashboard HTML 模板
├── input/                          # 放入待分析的 PDF 教材（例如 1202職業安全衛生法規.pdf）
├── workspace/                      # 各階段產出之中介結構檔（JSON / Markdown）
└── output/
    └── learning.html               # 最終生成的獨立離線互動 HTML 學習網站
```

---

## 3. 如何啟動 StudyLab AI

1. 將 PDF 教材放入 `studylab-ai/input/`（例如 `studylab-ai/input/1202職業安全衛生法規.pdf`），或直接於網頁版 **SafeAgent → 自主學習 → PDF 轉互動 HTML 學習網站** 上傳。
2. 在 Antigravity 對話框輸入：
   > 請依照 `studylab-ai` Skill 分析 `studylab-ai/input/你的教材.pdf`，先完成 Phase 1 教材分析與 Phase 2 需求詢問，先不要直接產出 HTML。
3. Agent 會先解析並回報教材內容、缺頁／掃描疑義與需求選項，待你確認提案（Phase 5）後才產出 `studylab-ai/output/learning.html` 與品質檢查報告。
