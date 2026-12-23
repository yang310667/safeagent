#!/usr/bin/env python3
"""
SafeAgent 2.0 Phase 2 — Real Model Evaluation & Research Comparison Report Generator.

Computes real evaluation metrics on held-out validation/test splits:
- Precision, Recall, Micro-F1, Macro-F1
- Per-hazard metrics across all 10 standardized hazards (HAZ-01..HAZ-10)
- Critical Hazard Miss Rate (false-negative rate on high-fatality critical hazards)
- Average inference latency (ms)

Honesty guarantee:
- Only records genuinely executed benchmark metrics.
- Methods not executed in this script (Baseline A/B/Proposed Hybrid LLM calls) are explicitly
  marked executionStatus='not_run' with null metrics until genuinely executed via evaluation API.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np
from sklearn.metrics import f1_score, precision_score, recall_score
from sklearn.preprocessing import MultiLabelBinarizer

from dataset import (
    CRITICAL_HAZARD_IDS,
    DEFAULT_DATASET_PATH,
    HAZARD_ID_LIST,
    HAZARD_NAME_BY_ID,
    load_approved_splits,
)
from predict import DEFAULT_MODELS_DIR, load_model_bundle

ML_DIR = Path(__file__).resolve().parent
DEFAULT_REPORTS_DIR = ML_DIR / "reports"


def compute_multilabel_metrics(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    classes: list[str],
) -> dict[str, Any]:
    micro_p = float(precision_score(y_true, y_pred, average="micro", zero_division=0))
    micro_r = float(recall_score(y_true, y_pred, average="micro", zero_division=0))
    micro_f1 = float(f1_score(y_true, y_pred, average="micro", zero_division=0))

    # Compute Macro-F1 only over labels present in y_true (so unseen labels do not silently distort without note)
    present_indices = [idx for idx in range(len(classes)) if int(y_true[:, idx].sum()) > 0]
    if present_indices:
        macro_f1 = float(
            f1_score(y_true[:, present_indices], y_pred[:, present_indices], average="macro", zero_division=0)
        )
    else:
        macro_f1 = 0.0

    per_hazard: list[dict[str, Any]] = []
    critical_total_positives = 0
    critical_missed = 0

    for idx, hid in enumerate(classes):
        support = int(y_true[:, idx].sum())
        if support > 0:
            p = round(float(precision_score(y_true[:, idx], y_pred[:, idx], zero_division=0)), 4)
            r = round(float(recall_score(y_true[:, idx], y_pred[:, idx], zero_division=0)), 4)
            f1 = round(float(f1_score(y_true[:, idx], y_pred[:, idx], zero_division=0)), 4)
        else:
            p, r, f1 = None, None, None

        if hid in CRITICAL_HAZARD_IDS and support > 0:
            critical_total_positives += support
            missed_here = int(((y_true[:, idx] == 1) & (y_pred[:, idx] == 0)).sum())
            critical_missed += missed_here

        per_hazard.append(
            {
                "hazardId": hid,
                "hazardName": HAZARD_NAME_BY_ID[hid],
                "support": support,
                "precision": p,
                "recall": r,
                "f1": f1,
            }
        )

    critical_miss_rate = (
        round(critical_missed / critical_total_positives, 4)
        if critical_total_positives > 0
        else None
    )

    return {
        "precision": round(micro_p, 4),
        "recall": round(micro_r, 4),
        "microF1": round(micro_f1, 4),
        "macroF1": round(macro_f1, 4),
        "criticalHazardMissRate": critical_miss_rate,
        "criticalPositivesEvaluated": critical_total_positives,
        "criticalMissedCount": critical_missed,
        "perHazardMetrics": per_hazard,
    }


def evaluate_model(
    dataset_path: Path = DEFAULT_DATASET_PATH,
    models_dir: Path = DEFAULT_MODELS_DIR,
    reports_dir: Path = DEFAULT_REPORTS_DIR,
    random_seed: int = 42,
    use_group_resplit: bool = True,
) -> tuple[dict[str, Any], dict[str, Any]]:
    bundle, metadata = load_model_bundle(models_dir)
    if bundle is None or metadata is None:
        raise FileNotFoundError("尚未找到訓練模型，請先執行 python ml/train.py")

    splits = load_approved_splits(
        dataset_path=dataset_path,
        random_seed=random_seed,
        use_group_resplit=use_group_resplit,
    )

    pipeline = bundle["pipeline"]
    threshold = float(bundle.get("threshold", 0.45))
    mlb = MultiLabelBinarizer(classes=HAZARD_ID_LIST)
    mlb.fit([HAZARD_ID_LIST])

    eval_df = splits.test_df if len(splits.test_df) > 0 else splits.val_df
    eval_split_name = "test" if len(splits.test_df) > 0 else "validation"

    if eval_df.empty:
        raise ValueError("驗證集與測試集皆為空，無法執行評估")

    X_eval = eval_df["featureText"].tolist()
    Y_true = mlb.transform(eval_df["hazardIds"].tolist())

    latencies_ms: list[float] = []
    pred_rows: list[list[int]] = []
    for text in X_eval:
        t0 = time.perf_counter()
        probs = pipeline.predict_proba([text])[0]
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        latencies_ms.append(elapsed_ms)
        pred_rows.append([1 if float(p) >= threshold else 0 for p in probs])

    Y_pred = np.array(pred_rows, dtype=int)
    metrics = compute_multilabel_metrics(Y_true, Y_pred, HAZARD_ID_LIST)
    avg_latency = round(float(np.mean(latencies_ms)), 3)

    now_iso = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    eval_report: dict[str, Any] = {
        "reportVersion": "2.0-phase2",
        "evaluatedAt": now_iso,
        "modelVersion": metadata["modelVersion"],
        "datasetVersion": splits.dataset_version,
        "evaluationSplit": eval_split_name,
        "evaluatedSampleCount": int(len(eval_df)),
        "evaluatedRecordIds": eval_df["id"].tolist(),
        "threshold": threshold,
        "readinessStatus": metadata["readinessStatus"],
        "readinessWarning": metadata["warningMessage"],
        "dataLeakageCheckPassed": splits.data_leakage_check_passed,
        "avgExecutionTimeMs": avg_latency,
        **metrics,
    }

    comparison_report: dict[str, Any] = {
        "reportVersion": "2.0-phase2",
        "generatedAt": now_iso,
        "datasetVersion": splits.dataset_version,
        "evaluationSplit": eval_split_name,
        "evaluatedSampleCount": int(len(eval_df)),
        "readinessWarning": metadata["warningMessage"],
        "methods": [
            {
                "methodKey": "baseline_a_llm_only",
                "methodName": "Baseline A：純 LLM",
                "description": "僅呼叫語言模型進行情境危害分析，不接入法規檢索、專家規則與 ML 分類模型。",
                "executionStatus": "not_run",
                "executedAt": None,
                "sampleCount": 0,
                "precision": None,
                "recall": None,
                "microF1": None,
                "macroF1": None,
                "criticalHazardMissRate": None,
                "regulationCitationAccuracy": None,
                "avgExecutionTimeMs": None,
                "perHazardMetrics": [],
                "notes": ["尚未於本機執行 Live LLM 對照實測（請於 Evaluation 頁面點擊即時實測執行）。"],
            },
            {
                "methodKey": "baseline_b_llm_rag",
                "methodName": "Baseline B：LLM + RAG",
                "description": "結合語言模型與法規／職災案例檢索工具，不啟用 ML 分類模型與規則引擎分歧檢查。",
                "executionStatus": "not_run",
                "executedAt": None,
                "sampleCount": 0,
                "precision": None,
                "recall": None,
                "microF1": None,
                "macroF1": None,
                "criticalHazardMissRate": None,
                "regulationCitationAccuracy": None,
                "avgExecutionTimeMs": None,
                "perHazardMetrics": [],
                "notes": ["尚未於本機執行 Live LLM + RAG 對照實測（請於 Evaluation 頁面點擊即時實測執行）。"],
            },
            {
                "methodKey": "baseline_c_ml_classifier",
                "methodName": "Baseline C：ML 危害分類模型",
                "description": "TF-IDF（中文 char n-gram）+ OneVsRest LogisticRegression 多標籤分類模型（無條文引用能力）。",
                "executionStatus": "executed",
                "executedAt": now_iso,
                "sampleCount": int(len(eval_df)),
                "precision": metrics["precision"],
                "recall": metrics["recall"],
                "microF1": metrics["microF1"],
                "macroF1": metrics["macroF1"],
                "criticalHazardMissRate": metrics["criticalHazardMissRate"],
                "regulationCitationAccuracy": None,
                "avgExecutionTimeMs": avg_latency,
                "perHazardMetrics": metrics["perHazardMetrics"],
                "notes": [
                    f"於 {eval_split_name} split 真實執行（共 {len(eval_df)} 筆已審核案例，模型版本 {metadata['modelVersion']}）。",
                    "純 ML 分類模型不產出法規條文引用，故法規引用正確率標記為不適用（null）。",
                    metadata["warningMessage"],
                ],
            },
            {
                "methodKey": "proposed_hybrid_ai",
                "methodName": "Proposed Method：Hybrid AI",
                "description": "整合 LLM 情境理解 + ML 危害分類模型 + 專家規則引擎 + 官方法規精確檢索與分歧警示。",
                "executionStatus": "not_run",
                "executedAt": None,
                "sampleCount": 0,
                "precision": None,
                "recall": None,
                "microF1": None,
                "macroF1": None,
                "criticalHazardMissRate": None,
                "regulationCitationAccuracy": None,
                "avgExecutionTimeMs": None,
                "perHazardMetrics": [],
                "notes": ["尚未於本機執行 Live Hybrid AI 對照實測（需啟動本機 Worker + OpenAI API Key + ML FastAPI）。"],
            },
        ],
    }

    reports_dir.mkdir(parents=True, exist_ok=True)
    (reports_dir / "ml_evaluation_report.json").write_text(
        json.dumps(eval_report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    (reports_dir / "comparison_report.json").write_text(
        json.dumps(comparison_report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return eval_report, comparison_report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="SafeAgent 2.0 Phase 2 — Evaluate Multi-Label Hazard Classifier")
    parser.add_argument("--dataset", type=Path, default=DEFAULT_DATASET_PATH, help="JSONL 資料集路徑")
    parser.add_argument("--models-dir", type=Path, default=DEFAULT_MODELS_DIR, help="模型目錄")
    parser.add_argument("--reports-dir", type=Path, default=DEFAULT_REPORTS_DIR, help="報告輸出目錄")
    parser.add_argument("--seed", type=int, default=42, help="固定隨機種子（預設 42）")
    parser.add_argument("--use-predefined-split", action="store_true", help="沿用 JSONL 預設 split")
    args = parser.parse_args(argv)

    try:
        eval_report, _ = evaluate_model(
            dataset_path=args.dataset,
            models_dir=args.models_dir,
            reports_dir=args.reports_dir,
            random_seed=args.seed,
            use_group_resplit=not args.use_predefined_split,
        )
    except Exception as exc:
        print(f"[ERROR] 評估失敗：{exc}", file=sys.stderr)
        return 1

    print(
        f"[OK] 真實評估完成（split={eval_report['evaluationSplit']}, n={eval_report['evaluatedSampleCount']}）"
        f"：Precision={eval_report['precision']}, Recall={eval_report['recall']}, "
        f"Micro-F1={eval_report['microF1']}, Macro-F1={eval_report['macroF1']}, "
        f"Critical Miss Rate={eval_report['criticalHazardMissRate']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
