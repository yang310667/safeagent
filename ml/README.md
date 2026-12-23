# SafeAgent 2.0 — Phase 2 Machine Learning 模組（`ml/`）

本模組實作可重現的職業安全衛生**多標籤危害分類模型**（TF-IDF 中文 character n-gram + OneVsRest Logistic Regression）與本機 FastAPI 推論服務。

## 1. 建立獨立虛擬環境並安裝依賴

為避免與系統全域 Anaconda／NumPy 2.x 套件衝突，請於專案根目錄建立獨立虛擬環境 `ml/.venv`：

```bash
python3 -m venv ml/.venv
ml/.venv/bin/pip install --upgrade pip
ml/.venv/bin/pip install -r ml/requirements.txt
```

## 2. 執行模型訓練與評估（完全可重現）

```bash
# 1. 訓練多標籤危害分類模型（僅使用 reviewStatus == 'approved' 資料，依 caseGroupId 群組拆分）
ml/.venv/bin/python ml/train.py --dataset knowledge/datasets/scenarios.jsonl --seed 42

# 2. 於測試集真實評估並產出 ml/reports/ml_evaluation_report.json 與 comparison_report.json
ml/.venv/bin/python ml/evaluate.py --dataset knowledge/datasets/scenarios.jsonl --seed 42

# 3. 單筆情境推論測試
ml/.venv/bin/python ml/predict.py --text "勞工於廠房屋頂更換排氣風車皮帶，未鋪設安全踏板且主電源未上鎖"
```

## 3. 啟動本機 FastAPI 模型服務

```bash
ml/.venv/bin/uvicorn api:app --app-dir ml --host 127.0.0.1 --port 8001 --reload
```

接著於 `apps/worker/.dev.vars` 加入：

```env
ML_API_BASE_URL=http://127.0.0.1:8001
```

即可讓 SafeAgent Worker 的 `/api/ml/*`、`predict_hazards_ml` 工具與 Workspace Hybrid AI 面板即時呼叫本機模型。

## 4. 執行 Python ML 單元測試

```bash
ml/.venv/bin/pytest ml/tests -v
```

> **重要誠實聲明**：目前基準資料集已審核樣本數仍屬小規模（開發測試階段），模型狀態會明確標示 `dev_only_insufficient_data`；分類分數僅代表文字特徵分類傾向，**不得解釋為職災發生機率或 5×5 風險矩陣分數**。
