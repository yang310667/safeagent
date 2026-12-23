#!/usr/bin/env python3
"""
SafeAgent 2.0 Phase 2 — Multi-label Hazard Classification Predictor.

Honesty rules:
- If no trained model artifact exists, returns serviceAvailable=True, modelLoaded=False
  with readinessStatus='not_trained' and NEVER fabricates classification scores.
- Explicitly attaches scoreInterpretationNotice stating that classification scores
  are NOT occupational accident probabilities or formal 5x5 risk matrix scores.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

import joblib
import numpy as np

from dataset import (
    CRITICAL_HAZARD_IDS,
    HAZARD_ID_LIST,
    HAZARD_NAME_BY_ID,
)

ML_DIR = Path(__file__).resolve().parent
DEFAULT_MODELS_DIR = ML_DIR / "models"

SCORE_INTERPRETATION_NOTICE = (
    "分類分數（0～1）僅反映作業描述文字特徵與各危害訓練樣本的分類器傾向強度，"
    "絕不得直接解釋為職災發生機率或正式 5×5 風險矩陣分數。"
)


def load_model_bundle(models_dir: Path = DEFAULT_MODELS_DIR) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    model_path = models_dir / "hazard_classifier.joblib"
    meta_path = models_dir / "model_metadata.json"
    if not model_path.exists() or not meta_path.exists():
        return None, None
    bundle = joblib.load(model_path)
    metadata = json.loads(meta_path.read_text(encoding="utf-8"))
    return bundle, metadata


def get_model_status(models_dir: Path = DEFAULT_MODELS_DIR) -> dict[str, Any]:
    bundle, metadata = load_model_bundle(models_dir)
    if bundle is None or metadata is None:
        return {
            "serviceAvailable": True,
            "modelLoaded": False,
            "readinessStatus": "not_trained",
            "modelVersion": None,
            "datasetVersion": None,
            "trainedAt": None,
            "randomSeed": None,
            "approvedSamplesCount": 0,
            "activeLabelCount": 0,
            "totalLabelCount": len(HAZARD_ID_LIST),
            "threshold": 0.45,
            "warningMessage": "尚未偵測到已訓練模型檔案（ml/models/hazard_classifier.joblib），請先執行 python ml/train.py。",
        }

    return {
        "serviceAvailable": True,
        "modelLoaded": True,
        "readinessStatus": metadata.get("readinessStatus", "dev_only_insufficient_data"),
        "modelVersion": metadata.get("modelVersion"),
        "datasetVersion": metadata.get("datasetVersion"),
        "trainedAt": metadata.get("trainedAt"),
        "randomSeed": metadata.get("randomSeed"),
        "approvedSamplesCount": int(metadata.get("approvedSamplesCount", 0)),
        "activeLabelCount": int(metadata.get("activeLabelCount", 0)),
        "totalLabelCount": int(metadata.get("totalLabelCount", len(HAZARD_ID_LIST))),
        "threshold": float(metadata.get("threshold", 0.45)),
        "warningMessage": str(metadata.get("warningMessage", "")),
    }


def _compute_uncertainty_status(
    scores: list[float],
    threshold: float,
    readiness_status: str,
) -> str:
    if readiness_status == "dev_only_insufficient_data":
        return "high_uncertainty_dev_model"
    if not scores:
        return "uncertain"
    max_score = max(scores)
    near_boundary = any(abs(s - threshold) <= 0.08 for s in scores)
    if max_score < threshold or near_boundary:
        return "uncertain"
    return "confident"


def predict_hazards(
    scenario_text: str,
    work_type: str = "",
    threshold: float | None = None,
    models_dir: Path = DEFAULT_MODELS_DIR,
) -> dict[str, Any]:
    cleaned_text = scenario_text.strip()
    if not cleaned_text:
        raise ValueError("scenarioText 為必填且不得為空")

    bundle, metadata = load_model_bundle(models_dir)
    if bundle is None or metadata is None:
        return {
            "serviceAvailable": True,
            "modelVersion": None,
            "datasetVersion": None,
            "readinessStatus": "not_trained",
            "uncertaintyStatus": "unavailable",
            "threshold": threshold if threshold is not None else 0.45,
            "predictions": [],
            "predictedHazardIds": [],
            "scoreInterpretationNotice": SCORE_INTERPRETATION_NOTICE,
            "warningMessage": "危害分類模型尚未完成訓練，未產生任何虛構模型分數。",
        }

    pipeline = bundle["pipeline"]
    resolved_threshold = float(threshold if threshold is not None else bundle.get("threshold", 0.45))
    feature_text = f"[{work_type.strip()}] {cleaned_text}".strip() if work_type.strip() else cleaned_text

    raw_probs = pipeline.predict_proba([feature_text])[0]
    probs = [float(np.clip(p, 0.0, 1.0)) for p in raw_probs]

    label_support_train: dict[str, int] = bundle.get("labelSupportTrain", {})
    predictions: list[dict[str, Any]] = []
    predicted_ids: list[str] = []

    for hid, score in zip(HAZARD_ID_LIST, probs):
        rounded = round(score, 4)
        is_pred = rounded >= resolved_threshold
        if is_pred:
            predicted_ids.append(hid)
        predictions.append(
            {
                "hazardId": hid,
                "hazardName": HAZARD_NAME_BY_ID[hid],
                "classificationScore": rounded,
                "predicted": is_pred,
                "trainedSupportCount": int(label_support_train.get(hid, 0)),
                "isCriticalHazard": hid in CRITICAL_HAZARD_IDS,
            }
        )

    predictions.sort(key=lambda item: item["classificationScore"], reverse=True)
    readiness_status = str(metadata.get("readinessStatus", "dev_only_insufficient_data"))
    uncertainty_status = _compute_uncertainty_status(probs, resolved_threshold, readiness_status)

    return {
        "serviceAvailable": True,
        "modelVersion": metadata.get("modelVersion"),
        "datasetVersion": metadata.get("datasetVersion"),
        "readinessStatus": readiness_status,
        "uncertaintyStatus": uncertainty_status,
        "threshold": resolved_threshold,
        "predictions": predictions,
        "predictedHazardIds": predicted_ids,
        "scoreInterpretationNotice": SCORE_INTERPRETATION_NOTICE,
        "warningMessage": str(metadata.get("warningMessage", "")),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="SafeAgent 2.0 Phase 2 — Predict Hazards for a Scenario")
    parser.add_argument("--text", required=True, help="作業情境描述文字")
    parser.add_argument("--work-type", default="", help="選填標準作業類型")
    parser.add_argument("--threshold", type=float, default=None, help="選填分類閾值")
    parser.add_argument("--models-dir", type=Path, default=DEFAULT_MODELS_DIR, help="模型目錄")
    args = parser.parse_args(argv)

    result = predict_hazards(
        scenario_text=args.text,
        work_type=args.work_type,
        threshold=args.threshold,
        models_dir=args.models_dir,
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
