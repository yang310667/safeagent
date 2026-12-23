# SafeAgent — AI 產業安全與風險評估助手

**AI Industrial Safety & Risk Assessment Agent（研究概念驗證 / Proof of Concept）**

SafeAgent 為個人開源跨領域研究專案，作為陽明交通大學產業安全與防災碩士在職專班之備審作品展示，探索如何結合資訊系統工程、AI Agent 工具呼叫架構與職業安全衛生知識，建立具有即時分析與來源追溯能力的職業安全輔助工具。

> **免責聲明**：本系統為自主學習與研究概念驗證用途，非正式職業安全衛生評估工具，亦不得取代合格職業安全衛生人員之專業判斷或法定作業安全許可。

---

## 開發動機

> 「本專案源於資訊技術與產業安全的跨領域學習構想，希望透過 AI Agent、知識檢索及風險評估方法，探索人工智慧在危害辨識、設備安全及產業防災上的應用可行性。」

---

## 核心功能（已完成建置）

1. **Hybrid AI 危害辨識工作台（LLM + ML + 專家規則 + RAG）**：結合 OpenAI Responses API 情境理解、多標籤機器學習危害分類模型（`predict_hazards_ml`）、專家規則引擎（`hazard_relations` / `safety_rules`）與官方 XML 逐條法規精確查詢（`lookup_law_article`），即時串流呈現 `Agent Execution Trace`、ML 與規則分歧警示及人工審核狀態。
2. **多標籤危害分類 ML 模組（`ml/`）**：以 Python + pandas + scikit-learn（TF-IDF 中文 char n-gram + OneVsRest LogisticRegression）與本機 FastAPI 建置，嚴格僅使用人工審核通過（`approved`）資料並依原始案例群組（`caseGroupId`）防漏拆分，明確標示資料不足之開發狀態，絕不把分類分數誤解為職災機率或風險分數。
3. **職安知識庫、官方 XML 逐條原文與公開職災案例**：支援 Python 官方開放資料（`data.gov.tw/dataset/18289`）匯入《職業安全衛生法》61 條逐條原文、30 筆跨領域法規與指引（含勞動法令、半導體 SEMI S2、無人機、風險評估）及 6 筆職安署重大職災案例。
4. **風險矩陣評估與結構化報告**：依據職安署《風險評估指引》實作確定性 5×5 計算規則，須由使用者確認現場條件後計算改善前與剩餘風險，並以 Apache ECharts 視覺化及匯出 Markdown 報告。
5. **Research 區 Dataset Lab 與四法研究比較**：提供 10 大標準危害（`HAZ-01`～`HAZ-10`）多標籤標註、審核隔離、JSONL 匯出入與分布統計；Evaluation 頁面支援 Baseline A（純 LLM）、Baseline B（LLM + RAG）、Baseline C（ML 模型）與 Proposed Method（Hybrid AI）真實指標對照。

---

## 技術架構

- **Frontend**：Vue 3 (`<script setup>`)、TypeScript、Vite、Vue Router (Hash History)、Pinia、Tailwind CSS、Lucide Vue Next、Apache ECharts
- **Backend**：Cloudflare Workers、TypeScript、Hono、Wrangler
- **AI Agent & Hybrid ML**：OpenAI Responses API（`/v1/responses`）、Single Agent + Function Calling + Structured Outputs、Python（pandas、scikit-learn TF-IDF + OneVsRest LogisticRegression、joblib、FastAPI）
- **Knowledge Base & Datasets**：JSON、JSONL + JSON Schema 驗證 + Repository Pattern（預留 Phase 3 遷移 Cloudflare D1）
- **Monorepo & CI/CD**：npm workspaces、Vitest、ESLint、GitHub Actions、GitHub Pages

### Architecture Diagram

```mermaid
flowchart TB
  subgraph Client["Frontend (Vue 3 + ECharts @ GitHub Pages)"]
    UI["AppLayout / Guide / Workspace / Risk Matrix"]
    Store["Pinia Stores (System & Risk)"]
    ApiClient["API Client & SSE Stream Parser"]
    UI --> Store --> ApiClient
  end

  subgraph Edge["Backend (Cloudflare Workers + Hono)"]
    MW["Request ID / CORS Allowlist / Rate Limit Stub"]
    CoreRoutes["/api/health, /api/config, /api/knowledge, /api/hazards, /api/accident-cases"]
    RiskEval["/api/risk/calculate, /api/risk/report, /api/evaluation"]
    AgentRoute["POST /api/agent/chat & /api/agent/chat/stream (SSE)"]
    MW --> CoreRoutes
    MW --> RiskEval
    MW --> AgentRoute
  end

  subgraph DataAndAI["Knowledge Base & AI"]
    KB["官方知識庫 & 公開案例 & 基準測試集 (JSON / Markdown)"]
    OpenAI["OpenAI Responses API"]
  end

  ApiClient -->|HTTPS REST / SSE| MW
  AgentRoute -->|Function Calling| OpenAI
  CoreRoutes --> KB
  AgentRoute --> KB
```

---

## 專案目錄

```text
safeagent/
├── .github/workflows/      # CI 與 GitHub Pages 部署設定
├── apps/
│   ├── web/                # Vue 3 前端應用
│   └── worker/             # Cloudflare Workers (Hono) 後端 API
├── packages/
│   └── shared/             # 前後端共用 TypeScript 型別
├── knowledge/              # Day 2 預留職安知識庫與案例目錄
├── docs/                   # 架構、Roadmap 與官方資料來源清單
├── AGENTS.md               # AI Coding Agent 長期開發規範
├── package.json            # npm workspaces 根設定
└── package-lock.json
```

---

## 本機啟動方式

### 1. 安裝相依套件

```bash
npm ci
```

### 2. 設定環境變數範本

```bash
cp apps/web/.env.example apps/web/.env
cp apps/worker/.dev.vars.example apps/worker/.dev.vars
```

### 3. 同時啟動前端與後端

```bash
npm run dev
```

- 前端開發網址：`http://localhost:5173`
- 後端 API 網址：`http://localhost:8787`（例如 `http://localhost:8787/api/health`）

### 4. 驗證指令

```bash
npm run typecheck
npm run lint
npm run test
npm run build
```

### 5. 本機 ML 危害分類模型訓練、評估與啟動（Phase 2）

```bash
# 建立獨立虛擬環境並安裝依賴
python3 -m venv ml/.venv
ml/.venv/bin/pip install -r ml/requirements.txt

# 訓練與真實評估（僅使用 approved 資料並依 caseGroupId 群組防漏拆分）
ml/.venv/bin/python ml/train.py --seed 42
ml/.venv/bin/python ml/evaluate.py --seed 42

# 執行 Python ML 單元測試
ml/.venv/bin/pytest ml/tests -v

# 啟動本機 FastAPI 模型服務（並於 apps/worker/.dev.vars 設定 ML_API_BASE_URL=http://127.0.0.1:8001）
ml/.venv/bin/uvicorn api:app --app-dir ml --host 127.0.0.1 --port 8001 --reload
```

---

## 環境變數設定

### Frontend (`apps/web/.env.example`)

| 變數名稱 | 說明 | 預設值 |
| --- | --- | --- |
| `VITE_API_BASE_URL` | 後端 Worker API 基礎網址 | `http://localhost:8787` |
| `VITE_APP_VERSION` | 前端顯示版本號 | `0.1.0` |
| `VITE_GITHUB_REPOSITORY_URL` | GitHub Repository 連結（未設定時側邊欄不顯示無效連結） | 空字串 |

### Backend (`apps/worker/.dev.vars.example`)

| 變數名稱 | 說明 | 預設值 |
| --- | --- | --- |
| `OPENAI_API_KEY` | OpenAI API 金鑰（僅放後端 Secret，禁止進入前端或 Git） | 空字串 |
| `OPENAI_MODEL` | 未來使用的模型名稱 | 空字串 |
| `ALLOWED_ORIGINS` | CORS 允許來源清單（逗號分隔） | `http://localhost:5173` |
| `AGENT_ENABLED` | 是否啟用 Live Agent | `false` |

---

## 部署方式

### GitHub Pages（Frontend）

1. 於 GitHub Repository 設定 **Settings → Pages → Source: GitHub Actions**。
2. 於 **Settings → Secrets and variables → Actions → Variables** 設定 `VITE_API_BASE_URL`（指向部署後的 Worker 網域）。
3. Workflow（`.github/workflows/deploy-pages.yml`）已設定 `VITE_BASE_PATH=/<repository-name>/` 與 Vue Router Hash History，推送至 `main` 分支或手動觸發即可完成建置與部署。

### Cloudflare Workers（Backend）

1. 確認已登入 Wrangler（`npx wrangler login`）。
2. 設定正式環境 Secret（**勿寫入設定檔**）：
   ```bash
   npx wrangler secret put OPENAI_API_KEY --config apps/worker/wrangler.jsonc
   ```
3. 更新 `apps/worker/wrangler.jsonc` 中的 `ALLOWED_ORIGINS` 為實際 GitHub Pages 網域（例如 `https://<username>.github.io`）。
4. 執行部署：`npm run deploy --workspace=apps/worker`。

---

## 開發 Roadmap

詳細階段規劃請參閱 [docs/ROADMAP.md](docs/ROADMAP.md)。

- Day 1：專案初始化與基礎架構（已完成）
- Day 2：官方職安資料蒐集與知識庫（已完成）
- Day 3：OpenAI Live Agent 與 Function Calling（已完成）
- Day 4：風險矩陣與結構化報告（已完成）
- Day 5：SSE Streaming 與 Agent Execution Trace（已完成）
- Day 6：Agent 測試與評估（已完成）
- Day 7：正式部署與備審展示優化（已完成）

---

## 資料來源與研究限制

- **已查證官方資料來源**：請參閱 [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md)。
- **研究限制**：系統無法取得完整現場環境條件，所有 5×5 風險分數均須由使用者人工確認，且目前 `rateLimitMiddleware` 為預留介面尚未綁定 Cloudflare Rate Limiting 規則；本系統不具正式作業許可審查效力。
- **免責聲明**：本系統產出或展示之任何資訊均僅供學術研究與自主學習參考，正式作業請依職業安全衛生法規並由合格專業人員評估辦理。
