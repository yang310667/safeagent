# SafeAgent 2.0 — 未來 Cloudflare D1 遷移規劃（D1 Migration Plan）

本階段（Phase 1）嚴格遵循「不新增外部資料庫，採 JSON / JSONL 管理」原則，同時已於後端完成 **Repository Pattern 抽象層**，確保 Phase 2 遷移至 Cloudflare D1 時，**所有路由（Routes）與 Agent Tools 均無須重寫業務邏輯**。

---

## 1. Repository Pattern 抽象對應

現有介面位於 [apps/worker/src/repositories/interfaces.ts](file:///Users/ryanyang/Desktop/公安Agent/apps/worker/src/repositories/interfaces.ts)：

| 介面 | Phase 1 實作 | Phase 2 遷移目標 |
| --- | --- | --- |
| `ILawRepository` | `JsonLawRepository`（讀取 `knowledge/laws/*.json`） | `D1LawRepository`（查詢 `official_laws`、`law_versions`、`law_articles`） |
| `IHazardRelationRepository` | `JsonHazardRelationRepository` | `D1HazardRelationRepository`（查詢 `hazard_relations`） |
| `ISafetyRuleRepository` | `JsonSafetyRuleRepository` | `D1SafetyRuleRepository`（查詢 `safety_rules`） |
| `IDatasetRepository` | `JsonDatasetRepository`（唯讀 `scenarios.jsonl`） | `D1DatasetRepository`（支援寫入、審核稽核紀錄與多使用者協作） |

由於所有介面方法皆已設計為非同步 `Promise`，切換時只需在 Worker 進入點依據 `c.env.SAFEAGENT_KB_DB` 是否綁定，注入 `createD1KnowledgeRepositories(c.env.SAFEAGENT_KB_DB)` 或回退至 `defaultKnowledgeRepositories`。

---

## 2. 預定 Cloudflare D1 資料表結構（SQL 草案）

```sql
CREATE TABLE IF NOT EXISTS official_laws (
  pcode TEXT PRIMARY KEY,
  law_name TEXT NOT NULL,
  law_category TEXT NOT NULL,
  official_url TEXT NOT NULL,
  import_method TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'approved'
);

CREATE TABLE IF NOT EXISTS law_versions (
  version_id TEXT PRIMARY KEY,
  pcode TEXT NOT NULL REFERENCES official_laws(pcode),
  amended_date TEXT NOT NULL,
  effective_date TEXT,
  effective_status TEXT NOT NULL,
  effective_note TEXT NOT NULL DEFAULT '',
  is_latest INTEGER NOT NULL DEFAULT 1,
  article_count INTEGER NOT NULL,
  content_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS law_articles (
  id TEXT PRIMARY KEY,
  pcode TEXT NOT NULL REFERENCES official_laws(pcode),
  version_id TEXT NOT NULL REFERENCES law_versions(version_id),
  chapter TEXT NOT NULL DEFAULT '',
  article_no TEXT NOT NULL,
  article_no_normalized TEXT NOT NULL,
  content TEXT NOT NULL,
  amended_date TEXT NOT NULL,
  effective_date TEXT,
  effective_status TEXT NOT NULL,
  effective_note TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'approved',
  content_hash TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_law_articles_lookup
  ON law_articles (pcode, version_id, article_no_normalized);

CREATE TABLE IF NOT EXISTS hazard_relations (
  id TEXT PRIMARY KEY,
  work_type TEXT NOT NULL,
  equipment_json TEXT NOT NULL,
  hazard_ids_json TEXT NOT NULL,
  related_law_article_ids_json TEXT NOT NULL,
  missing_info_json TEXT NOT NULL,
  source_json TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'approved'
);

CREATE TABLE IF NOT EXISTS safety_rules (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  work_types_json TEXT NOT NULL,
  hazard_ids_json TEXT NOT NULL,
  trigger_conditions_json TEXT NOT NULL,
  mandatory_checks_json TEXT NOT NULL,
  required_law_article_ids_json TEXT NOT NULL,
  severity_guidance TEXT NOT NULL,
  source_json TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'approved'
);

CREATE TABLE IF NOT EXISTS dataset_records (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  work_type TEXT NOT NULL,
  scenario_text TEXT NOT NULL,
  hazard_ids_json TEXT NOT NULL,
  missing_info_json TEXT NOT NULL,
  verified_law_article_ids_json TEXT NOT NULL,
  data_source_type TEXT NOT NULL,
  split TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'pending',
  reviewer_note TEXT NOT NULL DEFAULT '',
  source_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dataset_review_split
  ON dataset_records (review_status, split, work_type);
```

---

## 3. Phase 2 漸進遷移步驟

1. **建立 D1 與執行 Migration**：待站主核准後建立 `safeagent-kb` D1 資料庫並執行上述 Schema Migration。
2. **撰寫 JSON/JSONL → D1 Seed 工具**：擴充 `tools/law_importer/` 輸出標準 SQL `INSERT OR IGNORE` 批次檔，將 `knowledge/laws/`、`hazard-relations/`、`safety-rules/` 與已審核 `scenarios.jsonl` 匯入 D1。
3. **實作 `D1KnowledgeRepository`**：實作 `IPhase1KnowledgeRepositories`，並加上 D1 FTS5 全文索引以支援跨法規高速全文檢索。
4. **雙軌驗證與切換**：以整合測試對照 `JsonKnowledgeRepository` 與 `D1KnowledgeRepository` 回傳一致性，確認無誤後啟用 D1 寫入權限（並為 Dataset Lab 新增管理員／審核者認證保護）。
