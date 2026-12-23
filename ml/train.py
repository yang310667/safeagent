#!/usr/bin/env python3
"""
SafeAgent 2.0 Phase 2 — Multi-label Hazard Classification Model Trainer.

Pipeline:
- TF-IDF (Chinese character n-gram: char_wb 2..4)
- MultiLabelBinarizer (fixed to Phase 1 canonical HAZ-01 .. HAZ-10)
- OneVsRestClassifier(LogisticRegression)
- Fixed random_seed + Group-based split preventing Data Leakage
- Saves joblib artifact + transparent model_metadata.json
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from pathlib import Path
from typing import Any

import joblib
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.multiclass import OneVsRestClassifier
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import MultiLabelBinarizer

from dataset import (
    DEFAULT_DATASET_PATH,
    HAZARD_ID_LIST,
    HAZARD_NAME_BY_ID,
    load_approved_splits,
)

ML_DIR = Path(__file__).resolve().parent
DEFAULT_MODELS_DIR = ML_DIR / "models"
DEFAULT_THRESHOLD = 0.45


def train_hazard_model(
    dataset_path: Path = DEFAULT_DATASET_PATH,
    models_dir: Path = DEFAULT_MODELS_DIR,
    random_seed: int = 42,
    threshold: float = DEFAULT_THRESHOLD,
    use_group_resplit: bool = True,
) -> dict[str, Any]:
    splits = load_approved_splits(
        dataset_path=dataset_path,
        random_seed=random_seed,
        use_group_resplit=use_group_resplit,
    )

    mlb = MultiLabelBinarizer(classes=HAZARD_ID_LIST)
    mlb.fit([HAZARD_ID_LIST])

    X_train = splits.train_df["featureText"].tolist()
    Y_train = mlb.transform(splits.train_df["hazardIds"].tolist())

    pipeline = Pipeline(
        steps=[
            (
                "tfidf",
                TfidfVectorizer(
                    analyzer="char_wb",
                    ngram_range=(2, 4),
                    min_df=1,
                    sublinear_tf=True,
                ),
            ),
            (
                "clf",
                OneVsRestClassifier(
                    LogisticRegression(
                        C=2.0,
                        max_iter=1000,
                        class_weight="balanced",
                        random_state=random_seed,
                    )
                ),
            ),
        ]
    )
    pipeline.fit(X_train, Y_train)

    trained_at = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    model_version = f"hazard-ovr-lr-{trained_at[:10].replace('-', '')}-s{random_seed}"

    label_support_train: dict[str, int] = {}
    active_labels: list[str] = []
    insufficient_labels: list[str] = []
    for idx, hid in enumerate(HAZARD_ID_LIST):
        pos = int(Y_train[:, idx].sum())
        neg = int(len(Y_train) - pos)
        label_support_train[hid] = pos
        if pos > 0 and neg > 0:
            active_labels.append(hid)
        else:
            insufficient_labels.append(hid)

    models_dir.mkdir(parents=True, exist_ok=True)
    model_artifact_path = models_dir / "hazard_classifier.joblib"
    metadata_path = models_dir / "model_metadata.json"

    bundle = {
        "pipeline": pipeline,
        "mlb": mlb,
        "classes": HAZARD_ID_LIST,
        "threshold": threshold,
        "modelVersion": model_version,
        "datasetVersion": splits.dataset_version,
        "trainedAt": trained_at,
        "randomSeed": random_seed,
        "readinessStatus": splits.readiness_status,
        "labelSupportTrain": label_support_train,
    }
    joblib.dump(bundle, model_artifact_path)

    approved_total = len(splits.train_df) + len(splits.val_df) + len(splits.test_df)
    public_count = int(
        (splits.train_df["dataSourceType"] == "public_case").sum()
        + (splits.val_df["dataSourceType"] == "public_case").sum()
        + (splits.test_df["dataSourceType"] == "public_case").sum()
    )
    synthetic_count = approved_total - public_count

    metadata: dict[str, Any] = {
        "modelVersion": model_version,
        "datasetVersion": splits.dataset_version,
        "trainedAt": trained_at,
        "randomSeed": random_seed,
        "algorithm": "TF-IDF (char_wb 2-4) + OneVsRestClassifier(LogisticRegression)",
        "threshold": threshold,
        "readinessStatus": splits.readiness_status,
        "warningMessage": splits.readiness_note,
        "splitStrategy": splits.split_strategy,
        "dataLeakageCheckPassed": splits.data_leakage_check_passed,
        "approvedSamplesCount": approved_total,
        "trainSamplesCount": int(len(splits.train_df)),
        "validationSamplesCount": int(len(splits.val_df)),
        "testSamplesCount": int(len(splits.test_df)),
        "sourceBreakdownApproved": {
            "public_case": public_count,
            "synthetic_ai": synthetic_count,
        },
        "activeLabelCount": len(active_labels),
        "totalLabelCount": len(HAZARD_ID_LIST),
        "activeLabels": active_labels,
        "insufficientLabelsInTrain": insufficient_labels,
        "labelSupportTrain": {
            hid: {"name": HAZARD_NAME_BY_ID[hid], "positiveCount": label_support_train[hid]}
            for hid in HAZARD_ID_LIST
        },
        "trainRecordIds": splits.train_df["id"].tolist(),
        "validationRecordIds": splits.val_df["id"].tolist(),
        "testRecordIds": splits.test_df["id"].tolist(),
        "artifactPath": (
            str(model_artifact_path.relative_to(ML_DIR.parent))
            if model_artifact_path.is_relative_to(ML_DIR.parent)
            else str(model_artifact_path)
        ),
    }
    metadata_path.write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return metadata


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="SafeAgent 2.0 Phase 2 — Train Multi-Label Hazard Classifier")
    parser.add_argument("--dataset", type=Path, default=DEFAULT_DATASET_PATH, help="JSONL 資料集路徑")
    parser.add_argument("--models-dir", type=Path, default=DEFAULT_MODELS_DIR, help="模型輸出目錄")
    parser.add_argument("--seed", type=int, default=42, help="固定隨機種子（預設 42）")
    parser.add_argument("--threshold", type=float, default=DEFAULT_THRESHOLD, help="分類分數閾值（預設 0.45）")
    parser.add_argument(
        "--use-predefined-split",
        action="store_true",
        help="沿用 JSONL 內預先指定的 split 欄位（仍會檢查群組防漏）",
    )
    args = parser.parse_args(argv)

    try:
        meta = train_hazard_model(
            dataset_path=args.dataset,
            models_dir=args.models_dir,
            random_seed=args.seed,
            threshold=args.threshold,
            use_group_resplit=not args.use_predefined_split,
        )
    except Exception as exc:
        print(f"[ERROR] 訓練失敗：{exc}", file=sys.stderr)
        return 1

    print(f"[OK] 模型訓練完成：{meta['modelVersion']}")
    print(f"     資料集版本：{meta['datasetVersion']}（已審核 {meta['approvedSamplesCount']} 筆：train={meta['trainSamplesCount']}, val={meta['validationSamplesCount']}, test={meta['testSamplesCount']}）")
    print(f"     就緒狀態：{meta['readinessStatus']}")
    print(f"     提醒：{meta['warningMessage']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
