#!/usr/bin/env python3
"""
SafeAgent 2.0 Phase 2 — Dataset loader, validator, group-based leakage guard, and stats.

Rules:
- Strictly uses the 10 standardized Phase 1 hazard IDs (HAZ-01 .. HAZ-10).
- Formal training ONLY uses records with reviewStatus == "approved".
- Distinguishes real public cases (public_case) from AI synthetic cases (synthetic_ai).
- Enforces group-based splitting by caseGroupId to prevent similar-scenario Data Leakage.
- Clearly flags insufficient dataset size as dev_only_insufficient_data.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pandas as pd
from sklearn.model_selection import GroupShuffleSplit

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATASET_PATH = REPO_ROOT / "knowledge" / "datasets" / "scenarios.jsonl"

# Reuse Phase 1 canonical hazard IDs without duplication.
STANDARD_HAZARDS: list[tuple[str, str]] = [
    ("HAZ-01", "高處墜落"),
    ("HAZ-02", "物體飛落"),
    ("HAZ-03", "感電"),
    ("HAZ-04", "捲夾及機械危害"),
    ("HAZ-05", "火災爆炸"),
    ("HAZ-06", "化學品暴露"),
    ("HAZ-07", "缺氧"),
    ("HAZ-08", "倒塌崩塌"),
    ("HAZ-09", "車輛與吊掛危害"),
    ("HAZ-10", "滑倒及絆倒"),
]

HAZARD_ID_LIST: list[str] = [hid for hid, _ in STANDARD_HAZARDS]
HAZARD_NAME_BY_ID: dict[str, str] = dict(STANDARD_HAZARDS)

# High-fatality critical hazard categories tracked for Critical Hazard Miss Rate.
CRITICAL_HAZARD_IDS: set[str] = {
    "HAZ-01",
    "HAZ-03",
    "HAZ-04",
    "HAZ-05",
    "HAZ-06",
    "HAZ-07",
    "HAZ-08",
}

MIN_APPROVED_SAMPLES_FOR_READY = 50
MIN_POSITIVE_PER_LABEL_FOR_READY = 5


class DatasetValidationError(ValueError):
    """Raised when JSONL dataset input violates Phase 1/2 schema or leakage rules."""


@dataclass
class SplitDatasets:
    train_df: pd.DataFrame
    val_df: pd.DataFrame
    test_df: pd.DataFrame
    dataset_version: str
    split_strategy: str
    data_leakage_check_passed: bool
    readiness_status: str
    readiness_note: str


def compute_dataset_version(records: list[dict[str, Any]]) -> str:
    """Deterministic dataset version hash over sorted record IDs and labels."""
    canonical = "\n".join(
        f"{r.get('id')}|{r.get('reviewStatus')}|{r.get('split')}|{','.join(sorted(r.get('hazardIds', [])))}|{r.get('scenarioText', '')}"
        for r in sorted(records, key=lambda item: str(item.get("id", "")))
    )
    short_hash = hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:12]
    return f"ds-v1-{short_hash}"


def load_jsonl_records(dataset_path: Path = DEFAULT_DATASET_PATH) -> list[dict[str, Any]]:
    if not dataset_path.exists():
        raise DatasetValidationError(f"找不到資料集檔案：{dataset_path}")

    records: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    valid_hazard_set = set(HAZARD_ID_LIST)

    for line_no, raw in enumerate(dataset_path.read_text(encoding="utf-8").splitlines(), start=1):
        line = raw.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError as exc:
            raise DatasetValidationError(f"第 {line_no} 行 JSON 格式錯誤：{exc}") from exc

        rid = str(obj.get("id", "")).strip()
        if not rid:
            raise DatasetValidationError(f"第 {line_no} 行缺少 id")
        if rid in seen_ids:
            raise DatasetValidationError(f"第 {line_no} 行出現重複資料 id：{rid}")
        seen_ids.add(rid)

        scenario_text = str(obj.get("scenarioText", "")).strip()
        if len(scenario_text) < 10:
            raise DatasetValidationError(f"第 {line_no} 行（{rid}）scenarioText 過短")

        raw_hazards = obj.get("hazardIds")
        if not isinstance(raw_hazards, list) or len(raw_hazards) == 0:
            raise DatasetValidationError(f"第 {line_no} 行（{rid}）缺少 hazardIds")
        unknown_hazards = [h for h in raw_hazards if h not in valid_hazard_set]
        if unknown_hazards:
            raise DatasetValidationError(
                f"第 {line_no} 行（{rid}）含未授權危害代碼（禁止新增重複類別）：{unknown_hazards}"
            )

        review_status = str(obj.get("reviewStatus", "pending"))
        if review_status not in {"pending", "approved", "rejected"}:
            raise DatasetValidationError(f"第 {line_no} 行（{rid}）無效的 reviewStatus：{review_status}")

        data_source_type = str(obj.get("dataSourceType", "public_case"))
        if data_source_type not in {"public_case", "synthetic_ai"}:
            raise DatasetValidationError(f"第 {line_no} 行（{rid}）無效的 dataSourceType：{data_source_type}")

        split = str(obj.get("split", "training"))
        if split not in {"training", "validation", "test"}:
            raise DatasetValidationError(f"第 {line_no} 行（{rid}）無效的 split：{split}")

        # Fall back to record id as group id if caseGroupId is not explicitly supplied.
        case_group_id = str(obj.get("caseGroupId") or rid).strip()

        normalized = dict(obj)
        normalized["id"] = rid
        normalized["caseGroupId"] = case_group_id
        normalized["hazardIds"] = sorted(set(raw_hazards))
        normalized["featureText"] = f"[{obj.get('workType', '')}] {obj.get('title', '')} {scenario_text}".strip()
        records.append(normalized)

    if not records:
        raise DatasetValidationError(f"資料集檔案 {dataset_path} 中無任何有效資料")

    return records


def assess_readiness(approved_df: pd.DataFrame) -> tuple[str, str]:
    approved_count = len(approved_df)
    if approved_count == 0:
        return (
            "not_trained",
            "目前無任何經人工審核通過（approved）的訓練資料，禁止啟動正式模型訓練。",
        )

    counts = {hid: 0 for hid in HAZARD_ID_LIST}
    for hlist in approved_df["hazardIds"]:
        for h in hlist:
            if h in counts:
                counts[h] += 1

    scarce = [f"{hid}({c})" for hid, c in counts.items() if c < MIN_POSITIVE_PER_LABEL_FOR_READY]
    if approved_count < MIN_APPROVED_SAMPLES_FOR_READY or scarce:
        return (
            "dev_only_insufficient_data",
            f"目前僅有 {approved_count} 筆已審核資料（建議正式門檻 >= {MIN_APPROVED_SAMPLES_FOR_READY} 筆且每類 >= {MIN_POSITIVE_PER_LABEL_FOR_READY} 筆；樣本不足類別：{', '.join(scarce[:6])}{'...' if len(scarce) > 6 else ''}）。僅供開發測試流程驗證，不得宣稱模型已具備專業辨識能力。",
        )

    return (
        "ready",
        f"已通過基礎樣本量檢核（{approved_count} 筆已審核資料，10 大危害類別均達基礎正樣本門檻）。",
    )


def verify_no_group_leakage(train_df: pd.DataFrame, val_df: pd.DataFrame, test_df: pd.DataFrame) -> bool:
    train_groups = set(train_df["caseGroupId"].tolist()) if not train_df.empty else set()
    val_groups = set(val_df["caseGroupId"].tolist()) if not val_df.empty else set()
    test_groups = set(test_df["caseGroupId"].tolist()) if not test_df.empty else set()
    return (
        len(train_groups & val_groups) == 0
        and len(train_groups & test_groups) == 0
        and len(val_groups & test_groups) == 0
    )


def load_approved_splits(
    dataset_path: Path = DEFAULT_DATASET_PATH,
    random_seed: int = 42,
    use_group_resplit: bool = True,
) -> SplitDatasets:
    """
    Load JSONL dataset, filter strictly to reviewStatus == 'approved',
    and split by caseGroupId (GroupShuffleSplit) to prevent Data Leakage.
    """
    all_records = load_jsonl_records(dataset_path)
    dataset_version = compute_dataset_version(all_records)
    df_all = pd.DataFrame(all_records)
    approved_df = df_all[df_all["reviewStatus"] == "approved"].copy().reset_index(drop=True)
    readiness_status, readiness_note = assess_readiness(approved_df)

    if approved_df.empty:
        raise DatasetValidationError("找不到任何 reviewStatus == 'approved' 的資料，無法進行訓練。")

    unique_groups = approved_df["caseGroupId"].nunique()

    # Check if predefined splits already exist and have zero group leakage.
    pre_train = approved_df[approved_df["split"] == "training"].copy().reset_index(drop=True)
    pre_val = approved_df[approved_df["split"] == "validation"].copy().reset_index(drop=True)
    pre_test = approved_df[approved_df["split"] == "test"].copy().reset_index(drop=True)

    if not use_group_resplit and len(pre_train) > 0 and len(pre_test) > 0 and verify_no_group_leakage(pre_train, pre_val, pre_test):
        return SplitDatasets(
            train_df=pre_train,
            val_df=pre_val,
            test_df=pre_test,
            dataset_version=dataset_version,
            split_strategy="predefined_verified_no_group_leakage",
            data_leakage_check_passed=True,
            readiness_status=readiness_status,
            readiness_note=readiness_note,
        )

    if unique_groups < 3:
        raise DatasetValidationError(
            f"已審核資料僅含 {unique_groups} 個獨立原始案例群組（caseGroupId），至少需要 3 個群組才能拆分為 train/validation/test。"
        )

    groups = approved_df["caseGroupId"].values
    gss_test = GroupShuffleSplit(n_splits=1, test_size=0.25, random_state=random_seed)
    train_val_idx, test_idx = next(gss_test.split(approved_df, groups=groups))

    train_val_df = approved_df.iloc[train_val_idx].reset_index(drop=True)
    test_df = approved_df.iloc[test_idx].reset_index(drop=True)

    if train_val_df["caseGroupId"].nunique() >= 2:
        gss_val = GroupShuffleSplit(n_splits=1, test_size=0.25, random_state=random_seed + 1)
        train_idx, val_idx = next(gss_val.split(train_val_df, groups=train_val_df["caseGroupId"].values))
        train_df = train_val_df.iloc[train_idx].reset_index(drop=True)
        val_df = train_val_df.iloc[val_idx].reset_index(drop=True)
    else:
        train_df = train_val_df
        val_df = approved_df.iloc[0:0].copy()

    leakage_ok = verify_no_group_leakage(train_df, val_df, test_df)
    if not leakage_ok:
        raise DatasetValidationError("偵測到跨 split 原始案例群組重疊（Data Leakage），已中止拆分！")

    return SplitDatasets(
        train_df=train_df,
        val_df=val_df,
        test_df=test_df,
        dataset_version=dataset_version,
        split_strategy=f"GroupShuffleSplit(caseGroupId, seed={random_seed})",
        data_leakage_check_passed=True,
        readiness_status=readiness_status,
        readiness_note=readiness_note,
    )


def compute_dataset_stats(dataset_path: Path = DEFAULT_DATASET_PATH) -> dict[str, Any]:
    all_records = load_jsonl_records(dataset_path)
    dataset_version = compute_dataset_version(all_records)
    df = pd.DataFrame(all_records)
    approved_df = df[df["reviewStatus"] == "approved"].copy().reset_index(drop=True)

    readiness_status, readiness_note = assess_readiness(approved_df)

    by_hazard: list[dict[str, Any]] = []
    for hid, hname in STANDARD_HAZARDS:
        cnt = sum(1 for hlist in approved_df["hazardIds"] if hid in hlist)
        by_hazard.append({"hazardId": hid, "hazardName": hname, "count": cnt})

    pre_train = approved_df[approved_df["split"] == "training"]
    pre_val = approved_df[approved_df["split"] == "validation"]
    pre_test = approved_df[approved_df["split"] == "test"]
    leakage_ok = verify_no_group_leakage(pre_train, pre_val, pre_test)

    return {
        "datasetVersion": dataset_version,
        "totalRecords": int(len(df)),
        "approvedRecords": int((df["reviewStatus"] == "approved").sum()),
        "pendingRecords": int((df["reviewStatus"] == "pending").sum()),
        "rejectedRecords": int((df["reviewStatus"] == "rejected").sum()),
        "bySourceType": {
            "public_case": int((df["dataSourceType"] == "public_case").sum()),
            "synthetic_ai": int((df["dataSourceType"] == "synthetic_ai").sum()),
        },
        "bySplit": {
            "training": int((df["split"] == "training").sum()),
            "validation": int((df["split"] == "validation").sum()),
            "test": int((df["split"] == "test").sum()),
        },
        "byHazardApproved": by_hazard,
        "uniqueCaseGroups": int(approved_df["caseGroupId"].nunique()) if not approved_df.empty else 0,
        "dataLeakageCheckPassed": bool(leakage_ok),
        "readinessStatus": readiness_status,
        "readinessNote": readiness_note,
    }
