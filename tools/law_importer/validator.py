#!/usr/bin/env python3
"""Schema & integrity validator for SafeAgent 2.0 Phase 1 knowledge JSON / JSONL files."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

STANDARD_HAZARD_IDS = {f"HAZ-{i:02d}" for i in range(1, 11)}
STANDARD_WORK_TYPES = {
    "高處與屋頂作業",
    "營造施工架與開挖作業",
    "機械設備維修保養",
    "電氣設備檢修與配電作業",
    "化學品與特殊氣體處置",
    "局限空間與儲槽作業",
    "吊掛搬運與廠區車輛作業",
    "無人機空拍與智慧巡檢",
    "一般廠區與承攬共同作業",
}
REVIEW_STATUSES = {"pending", "approved", "rejected"}
EFFECTIVE_STATUSES = {"effective", "not_yet_effective", "unknown"}
DATASET_SOURCE_TYPES = {"public_case", "synthetic_ai"}
DATASET_SPLITS = {"training", "validation", "test"}

PCODE_RE = re.compile(r"^[A-Z][0-9]{7}$")
SHA256_RE = re.compile(r"^sha256:[0-9a-f]{64}$")


def validate_law_document(doc: dict[str, Any]) -> list[str]:
    """Validate an OfficialLawDocument against law.schema.json constraints."""
    errors: list[str] = []
    required_top = [
        "schemaVersion",
        "pcode",
        "lawName",
        "lawCategory",
        "source",
        "reviewStatus",
        "versions",
        "articles",
    ]
    for field in required_top:
        if field not in doc:
            errors.append(f"Missing top-level field: {field}")
    if errors:
        return errors

    if not isinstance(doc["pcode"], str) or not PCODE_RE.match(doc["pcode"]):
        errors.append(f"Invalid pcode format: {doc['pcode']!r}")
    if not isinstance(doc["lawName"], str) or not doc["lawName"].strip():
        errors.append("lawName must be a non-empty string")
    if doc["reviewStatus"] not in REVIEW_STATUSES:
        errors.append(f"Invalid reviewStatus: {doc['reviewStatus']!r}")

    source = doc.get("source")
    if not isinstance(source, dict):
        errors.append("source must be an object")
    else:
        for f in ["datasetName", "officialUrl", "openDataUrls", "importedAt", "importMethod"]:
            if f not in source:
                errors.append(f"Missing source.{f}")
        if not str(source.get("officialUrl", "")).startswith("https://"):
            errors.append("source.officialUrl must start with https://")
        if source.get("importMethod") not in {"official_xml", "official_zip", "local_xml"}:
            errors.append(f"Invalid source.importMethod: {source.get('importMethod')!r}")

    versions = doc.get("versions")
    if not isinstance(versions, list) or len(versions) == 0:
        errors.append("versions must be a non-empty list")
    else:
        seen_versions: set[str] = set()
        for idx, ver in enumerate(versions):
            vid = ver.get("versionId")
            if not isinstance(vid, str) or not vid:
                errors.append(f"versions[{idx}].versionId missing")
            elif vid in seen_versions:
                errors.append(f"Duplicate versionId: {vid}")
            else:
                seen_versions.add(vid)
            if ver.get("effectiveStatus") not in EFFECTIVE_STATUSES:
                errors.append(f"versions[{idx}] invalid effectiveStatus: {ver.get('effectiveStatus')!r}")
            if not SHA256_RE.match(str(ver.get("contentHash", ""))):
                errors.append(f"versions[{idx}] invalid contentHash")

    articles = doc.get("articles")
    if not isinstance(articles, list) or len(articles) == 0:
        errors.append("articles must be a non-empty list")
    else:
        seen_ids: set[str] = set()
        for idx, art in enumerate(articles):
            aid = art.get("id")
            if not isinstance(aid, str) or not aid:
                errors.append(f"articles[{idx}].id missing")
            elif aid in seen_ids:
                errors.append(f"Duplicate article id: {aid}")
            else:
                seen_ids.add(aid)

            if not isinstance(art.get("articleNo"), str) or not art["articleNo"].strip():
                errors.append(f"articles[{idx}].articleNo must be non-empty")
            if not isinstance(art.get("articleNoNormalized"), str) or not art["articleNoNormalized"].strip():
                errors.append(f"articles[{idx}].articleNoNormalized must be non-empty")
            if not isinstance(art.get("content"), str) or not art["content"].strip():
                errors.append(f"articles[{idx}].content must be non-empty")
            if art.get("effectiveStatus") not in EFFECTIVE_STATUSES:
                errors.append(f"articles[{idx}] invalid effectiveStatus: {art.get('effectiveStatus')!r}")
            if art.get("reviewStatus") not in REVIEW_STATUSES:
                errors.append(f"articles[{idx}] invalid reviewStatus: {art.get('reviewStatus')!r}")
            if not str(art.get("sourceUrl", "")).startswith("https://"):
                errors.append(f"articles[{idx}].sourceUrl must start with https://")
            if not SHA256_RE.match(str(art.get("contentHash", ""))):
                errors.append(f"articles[{idx}].contentHash invalid")

    return errors


def validate_hazard_relations(items: list[dict[str, Any]]) -> list[str]:
    errors: list[str] = []
    if not isinstance(items, list) or len(items) == 0:
        return ["hazard_relations must be a non-empty list"]
    seen: set[str] = set()
    for idx, item in enumerate(items):
        rid = item.get("id")
        if not isinstance(rid, str) or not rid:
            errors.append(f"relations[{idx}].id missing")
        elif rid in seen:
            errors.append(f"Duplicate relation id: {rid}")
        else:
            seen.add(rid)
        if item.get("workType") not in STANDARD_WORK_TYPES:
            errors.append(f"relations[{idx}].workType invalid: {item.get('workType')!r}")
        hids = item.get("hazardIds")
        if not isinstance(hids, list) or not hids or any(h not in STANDARD_HAZARD_IDS for h in hids):
            errors.append(f"relations[{idx}].hazardIds invalid: {hids!r}")
        if item.get("reviewStatus") not in REVIEW_STATUSES:
            errors.append(f"relations[{idx}].reviewStatus invalid")
    return errors


def validate_safety_rules(items: list[dict[str, Any]]) -> list[str]:
    errors: list[str] = []
    if not isinstance(items, list) or len(items) == 0:
        return ["safety_rules must be a non-empty list"]
    seen: set[str] = set()
    for idx, item in enumerate(items):
        rid = item.get("id")
        if not isinstance(rid, str) or not rid:
            errors.append(f"rules[{idx}].id missing")
        elif rid in seen:
            errors.append(f"Duplicate rule id: {rid}")
        else:
            seen.add(rid)
        wts = item.get("workTypes")
        if not isinstance(wts, list) or not wts or any(w not in STANDARD_WORK_TYPES for w in wts):
            errors.append(f"rules[{idx}].workTypes invalid: {wts!r}")
        hids = item.get("hazardIds")
        if not isinstance(hids, list) or not hids or any(h not in STANDARD_HAZARD_IDS for h in hids):
            errors.append(f"rules[{idx}].hazardIds invalid: {hids!r}")
        if not isinstance(item.get("mandatoryChecks"), list) or not item["mandatoryChecks"]:
            errors.append(f"rules[{idx}].mandatoryChecks must be non-empty")
        if item.get("reviewStatus") not in REVIEW_STATUSES:
            errors.append(f"rules[{idx}].reviewStatus invalid")
    return errors


def validate_dataset_record(record: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    for field in [
        "id",
        "title",
        "workType",
        "scenarioText",
        "hazardIds",
        "missingInfo",
        "verifiedLawArticleIds",
        "dataSourceType",
        "split",
        "reviewStatus",
        "reviewerNote",
        "source",
        "createdAt",
        "updatedAt",
    ]:
        if field not in record:
            errors.append(f"Missing dataset field: {field}")
    if errors:
        return errors

    if record["workType"] not in STANDARD_WORK_TYPES:
        errors.append(f"Invalid workType: {record['workType']!r}")
    if not isinstance(record["scenarioText"], str) or len(record["scenarioText"].strip()) < 10:
        errors.append("scenarioText must be at least 10 characters")
    hids = record["hazardIds"]
    if not isinstance(hids, list) or len(hids) == 0 or any(h not in STANDARD_HAZARD_IDS for h in hids):
        errors.append(f"Invalid hazardIds: {hids!r}")
    if record["dataSourceType"] not in DATASET_SOURCE_TYPES:
        errors.append(f"Invalid dataSourceType: {record['dataSourceType']!r}")
    if record["split"] not in DATASET_SPLITS:
        errors.append(f"Invalid split: {record['split']!r}")
    if record["reviewStatus"] not in REVIEW_STATUSES:
        errors.append(f"Invalid reviewStatus: {record['reviewStatus']!r}")
    return errors


def validate_jsonl_file(path: Path) -> list[str]:
    errors: list[str] = []
    seen_ids: set[str] = set()
    for line_no, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        line = raw.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError as exc:
            errors.append(f"Line {line_no}: invalid JSON ({exc})")
            continue
        rec_errors = validate_dataset_record(obj)
        for err in rec_errors:
            errors.append(f"Line {line_no}: {err}")
        rid = obj.get("id")
        if isinstance(rid, str):
            if rid in seen_ids:
                errors.append(f"Line {line_no}: duplicate dataset id {rid}")
            seen_ids.add(rid)
    return errors
