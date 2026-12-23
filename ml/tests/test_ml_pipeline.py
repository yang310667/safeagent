#!/usr/bin/env python3
"""Unit tests for SafeAgent 2.0 Phase 2 ML dataset, training, evaluation, prediction, and FastAPI."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from fastapi.testclient import TestClient

ML_DIR = Path(__file__).resolve().parents[1]
if str(ML_DIR) not in sys.path:
    sys.path.insert(0, str(ML_DIR))

from api import create_ml_app
from dataset import DEFAULT_DATASET_PATH, compute_dataset_stats, load_approved_splits
from evaluate import evaluate_model
from predict import get_model_status, predict_hazards
from train import train_hazard_model


def test_only_approved_records_enter_training_and_no_group_leakage() -> None:
    splits = load_approved_splits(DEFAULT_DATASET_PATH, random_seed=42, use_group_resplit=True)
    assert splits.data_leakage_check_passed is True
    assert splits.readiness_status == "dev_only_insufficient_data"

    all_used = list(splits.train_df["reviewStatus"]) + list(splits.val_df["reviewStatus"]) + list(splits.test_df["reviewStatus"])
    assert all(status == "approved" for status in all_used)

    # Confirm pending synthetic record ds-synth-001 is strictly excluded
    all_ids = set(splits.train_df["id"]).union(splits.val_df["id"]).union(splits.test_df["id"])
    assert "ds-synth-001" not in all_ids

    train_groups = set(splits.train_df["caseGroupId"])
    val_groups = set(splits.val_df["caseGroupId"])
    test_groups = set(splits.test_df["caseGroupId"])
    assert train_groups.isdisjoint(val_groups)
    assert train_groups.isdisjoint(test_groups)
    assert val_groups.isdisjoint(test_groups)


def test_train_evaluate_predict_and_fastapi_endpoints(tmp_path: Path) -> None:
    models_dir = tmp_path / "models"
    reports_dir = tmp_path / "reports"

    # Before training: must report not_trained and never fabricate scores
    untrained_status = get_model_status(models_dir=models_dir)
    assert untrained_status["modelLoaded"] is False
    assert untrained_status["readinessStatus"] == "not_trained"

    untrained_pred = predict_hazards("勞工於屋頂作業未戴安全帶", models_dir=models_dir)
    assert untrained_pred["predictions"] == []
    assert untrained_pred["uncertaintyStatus"] == "unavailable"

    # Train real model
    meta = train_hazard_model(dataset_path=DEFAULT_DATASET_PATH, models_dir=models_dir, random_seed=42)
    assert meta["dataLeakageCheckPassed"] is True
    assert meta["readinessStatus"] == "dev_only_insufficient_data"
    assert (models_dir / "hazard_classifier.joblib").exists()
    assert (models_dir / "model_metadata.json").exists()

    # Evaluate real model
    eval_report, comparison_report = evaluate_model(
        dataset_path=DEFAULT_DATASET_PATH,
        models_dir=models_dir,
        reports_dir=reports_dir,
        random_seed=42,
    )
    assert eval_report["evaluatedSampleCount"] >= 1
    assert len(eval_report["perHazardMetrics"]) == 10
    assert (reports_dir / "ml_evaluation_report.json").exists()
    assert (reports_dir / "comparison_report.json").exists()

    # Baseline C is executed; LLM baselines remain honestly marked not_run
    methods_by_key = {m["methodKey"]: m for m in comparison_report["methods"]}
    assert methods_by_key["baseline_c_ml_classifier"]["executionStatus"] == "executed"
    assert methods_by_key["baseline_a_llm_only"]["executionStatus"] == "not_run"

    # FastAPI endpoints
    app = create_ml_app(dataset_path=DEFAULT_DATASET_PATH, models_dir=models_dir)
    client = TestClient(app)

    status_res = client.get("/api/ml/status")
    assert status_res.status_code == 200
    status_data = status_res.json()
    assert status_data["modelLoaded"] is True
    assert status_data["modelVersion"] == meta["modelVersion"]

    stats_res = client.get("/api/ml/dataset/stats")
    assert stats_res.status_code == 200
    stats_data = stats_res.json()
    assert stats_data["approvedRecords"] == 8
    assert stats_data["pendingRecords"] == 1
    assert stats_data["dataLeakageCheckPassed"] is True

    pred_res = client.post(
        "/api/ml/hazard/predict",
        json={"scenarioText": "廠房屋頂防颱加固踩踏採光罩且未配戴安全帶", "workType": "高處與屋頂作業"},
    )
    assert pred_res.status_code == 200
    pred_data = pred_res.json()
    assert len(pred_data["predictions"]) == 10
    assert pred_data["modelVersion"] == meta["modelVersion"]
    assert pred_data["uncertaintyStatus"] == "high_uncertainty_dev_model"
    assert "不得直接解釋為職災發生機率" in pred_data["scoreInterpretationNotice"]


def test_dataset_stats_rejects_unknown_hazard_id(tmp_path: Path) -> None:
    bad_jsonl = tmp_path / "bad.jsonl"
    bad_jsonl.write_text(
        json.dumps(
            {
                "id": "bad-1",
                "title": "測試",
                "workType": "高處與屋頂作業",
                "scenarioText": "這是一個超過十字的測試作業描述情境。",
                "hazardIds": ["HAZ-99"],
                "reviewStatus": "approved",
                "dataSourceType": "public_case",
                "split": "training",
            },
            ensure_ascii=False,
        )
        + "\n",
        encoding="utf-8",
    )
    try:
        compute_dataset_stats(bad_jsonl)
        assert False, "Expected DatasetValidationError for unknown hazard ID"
    except Exception as exc:
        assert "HAZ-99" in str(exc)
