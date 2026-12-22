#!/usr/bin/env python3
"""
SafeAgent 2.0 — Official Taiwan Law XML/ZIP Importer (Phase 1).

Imports verified statutory text from Taiwan's official Open Data / MOJ Law Database
(data.gov.tw dataset 18289 / 18290 or local official XML/ZIP export).

Strict Integrity Guarantee:
- Never fabricates, paraphrases, or synthesizes missing law articles.
- Fails loudly with clear guidance if official XML cannot be fetched or parsed.
- Preserves amendment dates, effective dates, effective status, version history,
  source URLs, import timestamps, and SHA-256 hashes to prevent duplicate imports.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import io
import json
import re
import sys
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

from validator import validate_law_document

DEFAULT_PCODE = "N0060001"
OPEN_DATA_DATASET_URLS = [
    "https://data.gov.tw/dataset/18289",
    "https://data.gov.tw/dataset/18290",
]
OPEN_DATA_API_ENDPOINTS = [
    "https://data.gov.tw/api/v2/rest/dataset/18289",
    "https://data.gov.tw/api/v2/rest/dataset/18290",
]
DIRECT_MOJ_OPEN_DATA_CANDIDATES = [
    "https://law.moj.gov.tw/api/Ch/Law/xml",
]
REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT_DIR = REPO_ROOT / "knowledge" / "laws"


class LawImportError(RuntimeError):
    """Raised when official law XML/ZIP data cannot be obtained or validated."""


def sha256_text(text: str) -> str:
    return f"sha256:{hashlib.sha256(text.encode('utf-8')).hexdigest()}"


def normalize_taiwan_date(raw: str | None) -> str | None:
    """Normalize ROC/Gregorian date strings into YYYY-MM-DD, or return None if unparseable."""
    if not raw:
        return None
    cleaned = raw.strip()
    if not cleaned:
        return None

    # YYYY-MM-DD or YYYY/MM/DD
    m_iso = re.search(r"(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})", cleaned)
    if m_iso:
        year, month, day = int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3))
        if 1911 <= year <= 2100 and 1 <= month <= 12 and 1 <= day <= 31:
            return f"{year:04d}-{month:02d}-{day:02d}"

    # 8-digit Gregorian YYYYMMDD
    m_ymd = re.fullmatch(r"(\d{4})(\d{2})(\d{2})", cleaned)
    if m_ymd:
        year, month, day = int(m_ymd.group(1)), int(m_ymd.group(2)), int(m_ymd.group(3))
        if 1911 <= year <= 2100 and 1 <= month <= 12 and 1 <= day <= 31:
            return f"{year:04d}-{month:02d}-{day:02d}"

    # 7-digit ROC YYYMMDD (e.g. 1141219 -> 2025-12-19)
    m_roc7 = re.fullmatch(r"(\d{2,3})(\d{2})(\d{2})", cleaned)
    if m_roc7:
        year = int(m_roc7.group(1)) + 1911
        month, day = int(m_roc7.group(2)), int(m_roc7.group(3))
        if 1 <= month <= 12 and 1 <= day <= 31:
            return f"{year:04d}-{month:02d}-{day:02d}"

    # Chinese ROC date: 民國 114 年 12 月 19 日
    m_roc_zh = re.search(r"(?:民國)?\s*(\d{2,3})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日", cleaned)
    if m_roc_zh:
        year = int(m_roc_zh.group(1)) + 1911
        month, day = int(m_roc_zh.group(2)), int(m_roc_zh.group(3))
        if 1 <= month <= 12 and 1 <= day <= 31:
            return f"{year:04d}-{month:02d}-{day:02d}"

    return None


def normalize_article_no(raw_no: str) -> str:
    """Convert '第 6 條之 1' / '第6-1條' / '6-1' into canonical '6-1'."""
    cleaned = raw_no.strip().replace("　", " ")
    # Patterns like "第 6 條之 1" or "第6條之1"
    m_sub = re.search(r"(\d+)\s*條?\s*(?:之|-|_)\s*(\d+)", cleaned)
    if m_sub:
        return f"{int(m_sub.group(1))}-{int(m_sub.group(2))}"
    m_main = re.search(r"(\d+)", cleaned)
    if m_main:
        return str(int(m_main.group(1)))
    return re.sub(r"\s+", "", cleaned)


def format_article_no(raw_no: str, normalized: str) -> str:
    cleaned = re.sub(r"\s+", " ", raw_no.strip())
    if "條" in cleaned:
        return cleaned
    if "-" in normalized:
        main, sub = normalized.split("-", 1)
        return f"第 {main} 條之 {sub}"
    if normalized.isdigit():
        return f"第 {normalized} 條"
    return cleaned or normalized


def classify_effective_status(
    effective_date: str | None,
    effective_note: str,
    amended_date: str | None,
    reference_today: dt.date | None = None,
) -> tuple[str, str | None]:
    """
    Classify article/law effective status into:
    - 'effective'
    - 'not_yet_effective'
    - 'unknown'
    """
    today = reference_today or dt.date.today()
    note = effective_note.strip()

    # Check explicit note phrases for un-enacted / separate date
    if any(kw in note for kw in ["施行日期，由行政院定之", "施行日期由行政院定之", "尚未施行", "另定施行日期"]):
        if not effective_date:
            return ("unknown", None)

    if effective_date:
        try:
            eff_dt = dt.date.fromisoformat(effective_date)
            if eff_dt > today:
                return ("not_yet_effective", effective_date)
            return ("effective", effective_date)
        except ValueError:
            return ("unknown", None)

    # Check if note itself mentions a future effective date
    inferred_from_note = normalize_taiwan_date(note)
    if inferred_from_note:
        try:
            eff_dt = dt.date.fromisoformat(inferred_from_note)
            if eff_dt > today:
                return ("not_yet_effective", inferred_from_note)
            return ("effective", inferred_from_note)
        except ValueError:
            pass

    if amended_date:
        try:
            amd_dt = dt.date.fromisoformat(amended_date)
            if amd_dt > today:
                return ("not_yet_effective", amended_date)
            return ("effective", amended_date)
        except ValueError:
            return ("unknown", None)

    return ("unknown", None)


def _strip_tag(tag: str) -> str:
    if "}" in tag:
        return tag.split("}", 1)[1]
    return tag


def _find_child_text(elem: ET.Element, candidate_tags: tuple[str, ...]) -> str:
    for child in elem:
        if _strip_tag(child.tag) in candidate_tags:
            return (child.text or "").strip()
    return ""


def _extract_pcode_from_url(url: str) -> str:
    m = re.search(r"[?&]pcode=([A-Z]\d{7})", url, flags=re.IGNORECASE)
    return m.group(1).upper() if m else ""


def parse_laws_from_xml_bytes(
    xml_bytes: bytes,
    target_pcodes: set[str] | None,
    import_method: str,
    imported_at: str | None = None,
    reference_today: dt.date | None = None,
) -> list[dict[str, Any]]:
    """
    Parse one or more Taiwan official law records from MOJ Open Data XML bytes.
    Supports both Chinese-tagged (<LAWS><法規>...) and English-tagged (<LAWS><Law>...) formats.
    """
    # Strip UTF-8 BOM if present
    cleaned_bytes = xml_bytes.lstrip(b"\xef\xbb\xbf")
    try:
        root = ET.fromstring(cleaned_bytes)
    except ET.ParseError as exc:
        raise LawImportError(f"XML 解析失敗：{exc}") from exc

    now_iso = imported_at or dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    law_elements: list[ET.Element] = []

    root_name = _strip_tag(root.tag)
    if root_name in {"Law", "法規", "LAW"}:
        law_elements = [root]
    else:
        for elem in root.iter():
            if _strip_tag(elem.tag) in {"Law", "法規", "LAW"}:
                law_elements.append(elem)

    if not law_elements:
        raise LawImportError("XML 檔案中找不到 <Law> 或 <法規> 節點，請確認檔案來自全國法規資料庫官方開放資料。")

    results: list[dict[str, Any]] = []
    for law_el in law_elements:
        law_name = _find_child_text(law_el, ("LawName", "法規名稱"))
        law_url = _find_child_text(law_el, ("LawURL", "法規網址"))
        law_category = _find_child_text(law_el, ("LawCategory", "LawClass", "法規類別")) or "法律"
        pcode_raw = _find_child_text(law_el, ("PCode", "pcode", "法規代碼")) or _extract_pcode_from_url(law_url)
        pcode = pcode_raw.strip().upper()

        if not pcode:
            continue
        if target_pcodes and pcode not in target_pcodes:
            continue

        official_url = law_url if law_url.startswith("https://") else f"https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode={pcode}"
        amended_raw = _find_child_text(
            law_el, ("LawModifiedDate", "最新異動日期", "最新修正日期", "異動日期", "UpdateDate")
        )
        amended_date = normalize_taiwan_date(amended_raw) or "unknown"
        law_eff_raw = _find_child_text(law_el, ("LawEffectiveDate", "生效日期", "EffectiveDate"))
        law_eff_note = _find_child_text(law_el, ("LawEffectiveNote", "生效內容", "EffectiveNote"))
        law_eff_date = normalize_taiwan_date(law_eff_raw)
        law_eff_status, resolved_law_eff_date = classify_effective_status(
            law_eff_date, law_eff_note, amended_date if amended_date != "unknown" else None, reference_today
        )

        version_id = f"{pcode}@{amended_date}"
        current_chapter = ""
        articles: list[dict[str, Any]] = []
        seen_article_ids: set[str] = set()

        # Traverse children inside LawArticles / 法規內容 or directly under law_el
        article_containers = [
            child
            for child in law_el
            if _strip_tag(child.tag) in {"LawArticles", "法規內容", "Articles"}
        ]
        nodes_to_scan = list(article_containers[0]) if article_containers else list(law_el)

        for node in nodes_to_scan:
            tag = _strip_tag(node.tag)
            if tag in {"編章節", "Chapter", "Part", "Section"}:
                chapter_text = (node.text or "").strip()
                if chapter_text:
                    current_chapter = re.sub(r"\s+", " ", chapter_text)
                continue

            if tag not in {"Article", "條文"}:
                continue

            article_type = _find_child_text(node, ("ArticleType", "條文類型"))
            raw_no = _find_child_text(node, ("ArticleNo", "條號", "No"))
            raw_content = _find_child_text(node, ("ArticleContent", "條文內容", "Content"))

            # MOJ Open Data represents chapters as ArticleType="C" inside <Article>
            if article_type == "C" or (not raw_no and raw_content and raw_content.startswith(("第", "壹", "貳"))):
                if raw_content:
                    current_chapter = re.sub(r"\s+", " ", raw_content.strip())
                continue

            if not raw_no or not raw_content:
                continue

            normalized_no = normalize_article_no(raw_no)
            formatted_no = format_article_no(raw_no, normalized_no)
            content_clean = raw_content.replace("\r\n", "\n").strip()

            art_eff_raw = _find_child_text(node, ("EffectiveDate", "EffDate", "生效日期"))
            art_own_note = _find_child_text(node, ("EffectiveNote", "生效內容"))
            art_eff_note = art_own_note or law_eff_note
            own_eff_date = normalize_taiwan_date(art_eff_raw)
            has_explicit_unknown_note = bool(
                art_own_note
                and not own_eff_date
                and any(
                    kw in art_own_note
                    for kw in ["施行日期，由行政院定之", "施行日期由行政院定之", "尚未施行", "另定施行日期"]
                )
            )
            art_eff_date = None if has_explicit_unknown_note else (own_eff_date or resolved_law_eff_date)

            # Detect per-article future effective date or un-enacted note inside article text
            article_status, resolved_art_eff_date = classify_effective_status(
                art_eff_date,
                art_eff_note,
                amended_date if amended_date != "unknown" else None,
                reference_today,
            )

            art_id = f"{pcode}:{amended_date}:art-{normalized_no}"
            if art_id in seen_article_ids:
                continue
            seen_article_ids.add(art_id)

            article_hash = sha256_text(f"{pcode}|{version_id}|{normalized_no}|{content_clean}")
            articles.append(
                {
                    "id": art_id,
                    "pcode": pcode,
                    "lawName": law_name or pcode,
                    "versionId": version_id,
                    "chapter": current_chapter,
                    "articleNo": formatted_no,
                    "articleNoNormalized": normalized_no,
                    "content": content_clean,
                    "amendedDate": amended_date,
                    "effectiveDate": resolved_art_eff_date,
                    "effectiveStatus": article_status,
                    "effectiveNote": art_eff_note,
                    "sourceUrl": f"https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode={pcode}&flno={normalized_no}",
                    "importedAt": now_iso,
                    "reviewStatus": "approved",
                    "contentHash": article_hash,
                }
            )

        if not articles:
            raise LawImportError(f"法規 {pcode}（{law_name}）未解析出任何有效條文，請檢查來源 XML 結構。")

        version_hash = sha256_text(
            "\n".join(f"{a['articleNoNormalized']}:{a['contentHash']}" for a in articles)
        )
        doc: dict[str, Any] = {
            "schemaVersion": "1.0.0",
            "pcode": pcode,
            "lawName": law_name or pcode,
            "lawCategory": law_category,
            "source": {
                "datasetName": "全國法規資料庫（法務部政府資料開放平臺）",
                "officialUrl": official_url,
                "openDataUrls": OPEN_DATA_DATASET_URLS,
                "importedAt": now_iso,
                "importMethod": import_method,
            },
            "reviewStatus": "approved",
            "versions": [
                {
                    "versionId": version_id,
                    "amendedDate": amended_date,
                    "effectiveDate": resolved_law_eff_date,
                    "effectiveStatus": law_eff_status,
                    "effectiveNote": law_eff_note,
                    "isLatest": True,
                    "articleCount": len(articles),
                    "contentHash": version_hash,
                }
            ],
            "articles": articles,
        }

        validation_errors = validate_law_document(doc)
        if validation_errors:
            raise LawImportError(f"法規 {pcode} 驗證失敗：{'; '.join(validation_errors[:5])}")

        results.append(doc)

    if target_pcodes and not results:
        raise LawImportError(f"在來源檔案中找不到指定法規代碼：{', '.join(sorted(target_pcodes))}")

    return results


def parse_laws_from_zip_bytes(
    zip_bytes: bytes,
    target_pcodes: set[str] | None,
    import_method: str = "official_zip",
    imported_at: str | None = None,
    reference_today: dt.date | None = None,
) -> list[dict[str, Any]]:
    """Extract XML files from an official ZIP archive and parse matching laws."""
    try:
        zf = zipfile.ZipFile(io.BytesIO(zip_bytes))
    except zipfile.BadZipFile as exc:
        raise LawImportError(f"無法解壓縮 ZIP 檔案：{exc}") from exc

    xml_names = [n for n in zf.namelist() if n.lower().endswith(".xml") and not n.startswith("__MACOSX")]
    if not xml_names:
        raise LawImportError("ZIP 壓縮檔中找不到任何 .xml 法規檔案。")

    collected: list[dict[str, Any]] = []
    seen_pcodes: set[str] = set()
    for name in xml_names:
        raw_xml = zf.read(name)
        try:
            docs = parse_laws_from_xml_bytes(
                raw_xml,
                target_pcodes=target_pcodes,
                import_method=import_method,
                imported_at=imported_at,
                reference_today=reference_today,
            )
            for doc in docs:
                if doc["pcode"] not in seen_pcodes:
                    collected.append(doc)
                    seen_pcodes.add(doc["pcode"])
        except LawImportError:
            # Skip non-matching XML files inside multi-file ZIP bundles
            continue

    if not collected:
        raise LawImportError(
            f"已掃描 ZIP 內 {len(xml_names)} 個 XML 檔，但未找到指定法規：{', '.join(sorted(target_pcodes or []))}"
        )
    return collected


def merge_with_existing_law_document(
    existing: dict[str, Any], incoming: dict[str, Any]
) -> tuple[dict[str, Any], bool]:
    """
    Merge a newly imported version into an existing law JSON file while preventing duplicates.
    Returns (merged_doc, changed).
    """
    incoming_ver = incoming["versions"][0]
    existing_versions: list[dict[str, Any]] = list(existing.get("versions", []))

    for ver in existing_versions:
        if ver["versionId"] == incoming_ver["versionId"] and ver["contentHash"] == incoming_ver["contentHash"]:
            # Identical version already imported; skip to prevent duplication.
            return existing, False

    # Mark older versions as non-latest and retain version history
    updated_versions = [
        {**ver, "isLatest": False}
        for ver in existing_versions
        if ver["versionId"] != incoming_ver["versionId"]
    ]
    updated_versions.append({**incoming_ver, "isLatest": True})
    updated_versions.sort(key=lambda v: v.get("amendedDate", ""), reverse=True)

    # Deduplicate articles by id while preserving historical versions
    existing_articles = [
        art for art in existing.get("articles", []) if art.get("versionId") != incoming_ver["versionId"]
    ]
    merged_articles = [*incoming["articles"], *existing_articles]

    merged: dict[str, Any] = {
        **incoming,
        "versions": updated_versions,
        "articles": merged_articles,
    }
    errors = validate_law_document(merged)
    if errors:
        raise LawImportError(f"合併版本後驗證失敗：{'; '.join(errors[:5])}")
    return merged, True


def discover_official_download_urls(timeout: int = 20) -> list[str]:
    """Query data.gov.tw dataset 18289/18290 API for official XML/ZIP download URLs."""
    urls: list[str] = []
    headers = {"User-Agent": "SafeAgent-LawImporter/1.0 (+https://github.com/yang310667/safeagent)"}
    for endpoint in OPEN_DATA_API_ENDPOINTS:
        req = urllib.request.Request(endpoint, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
        except Exception:
            continue

        result = payload.get("result") or payload
        distributions = result.get("distribution") or result.get("resources") or []
        for dist in distributions:
            fmt = str(dist.get("resourceFormat") or dist.get("format") or "").upper()
            dl_url = str(
                dist.get("resourceDownloadUrl")
                or dist.get("downloadUrl")
                or dist.get("url")
                or ""
            ).strip()
            if dl_url.startswith("http") and any(k in fmt or k in dl_url.upper() for k in ("XML", "ZIP")):
                if dl_url not in urls:
                    urls.append(dl_url)

    for candidate in DIRECT_MOJ_OPEN_DATA_CANDIDATES:
        if candidate not in urls:
            urls.append(candidate)
    return urls


def fetch_official_payload(url: str, timeout: int = 45) -> bytes:
    headers = {"User-Agent": "SafeAgent-LawImporter/1.0 (+https://github.com/yang310667/safeagent)"}
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read()
    except urllib.error.URLError as exc:
        raise LawImportError(f"無法下載官方資料（{url}）：{exc}") from exc


def write_law_outputs(docs: list[dict[str, Any]], output_dir: Path) -> list[Path]:
    output_dir.mkdir(parents=True, exist_ok=True)
    written_paths: list[Path] = []

    for doc in docs:
        target_path = output_dir / f"{doc['pcode']}.json"
        if target_path.exists():
            existing = json.loads(target_path.read_text(encoding="utf-8"))
            merged, changed = merge_with_existing_law_document(existing, doc)
            if changed:
                target_path.write_text(
                    json.dumps(merged, ensure_ascii=False, indent=2) + "\n",
                    encoding="utf-8",
                )
                written_paths.append(target_path)
            else:
                print(f"[SKIP] {doc['pcode']}（{doc['lawName']}）版本 {doc['versions'][0]['versionId']} 已存在且內容一致，略過重複匯入。")
        else:
            target_path.write_text(
                json.dumps(doc, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
            written_paths.append(target_path)

    # Rebuild index.json from all law files in output_dir
    index_entries: list[dict[str, Any]] = []
    for file_path in sorted(output_dir.glob("*.json")):
        if file_path.name == "index.json":
            continue
        law_doc = json.loads(file_path.read_text(encoding="utf-8"))
        latest_ver = next((v for v in law_doc["versions"] if v.get("isLatest")), law_doc["versions"][0])
        index_entries.append(
            {
                "pcode": law_doc["pcode"],
                "lawName": law_doc["lawName"],
                "lawCategory": law_doc["lawCategory"],
                "latestVersionId": latest_ver["versionId"],
                "latestAmendedDate": latest_ver["amendedDate"],
                "effectiveStatus": latest_ver["effectiveStatus"],
                "articleCount": latest_ver["articleCount"],
                "officialUrl": law_doc["source"]["officialUrl"],
                "importedAt": law_doc["source"]["importedAt"],
                "reviewStatus": law_doc["reviewStatus"],
                "file": file_path.name,
            }
        )

    index_path = output_dir / "index.json"
    index_path.write_text(
        json.dumps(
            {
                "schemaVersion": "1.0.0",
                "updatedAt": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
                "laws": index_entries,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    return written_paths


def run_import(
    pcodes: set[str],
    output_dir: Path,
    local_input: Path | None = None,
    direct_url: str | None = None,
) -> list[dict[str, Any]]:
    if local_input is not None:
        if not local_input.exists():
            raise LawImportError(f"找不到本機匯入檔案：{local_input}")
        raw_bytes = local_input.read_bytes()
        if local_input.suffix.lower() == ".zip" or raw_bytes[:2] == b"PK":
            docs = parse_laws_from_zip_bytes(raw_bytes, target_pcodes=pcodes, import_method="local_xml")
        else:
            docs = parse_laws_from_xml_bytes(raw_bytes, target_pcodes=pcodes, import_method="local_xml")
        write_law_outputs(docs, output_dir)
        return docs

    urls = [direct_url] if direct_url else discover_official_download_urls()
    last_error: str = "未找到可用的官方開放資料下載網址"
    for url in urls:
        try:
            raw_bytes = fetch_official_payload(url)
            if url.lower().endswith(".zip") or raw_bytes[:2] == b"PK":
                docs = parse_laws_from_zip_bytes(raw_bytes, target_pcodes=pcodes, import_method="official_zip")
            else:
                docs = parse_laws_from_xml_bytes(raw_bytes, target_pcodes=pcodes, import_method="official_xml")
            write_law_outputs(docs, output_dir)
            return docs
        except LawImportError as exc:
            last_error = str(exc)
            continue

    raise LawImportError(
        f"無法自動從政府開放資料平臺下載官方 XML（原因：{last_error}）。\n"
        "依 SafeAgent 誠實原則絕不產生假法規！請手動自 https://data.gov.tw/dataset/18289 下載官方 ZIP/XML 後執行：\n"
        f"  python3 tools/law_importer/import_law.py --input <下載檔案.zip> --pcode {','.join(sorted(pcodes))}"
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="SafeAgent 2.0 官方法規 XML/ZIP 匯入工具（預設匯入職業安全衛生法 N0060001）"
    )
    parser.add_argument(
        "--pcode",
        default=DEFAULT_PCODE,
        help="欲匯入的法規代碼（多部請以逗號分隔，預設 N0060001 職業安全衛生法）",
    )
    parser.add_argument(
        "--input",
        type=Path,
        default=None,
        help="本機官方 XML 或 ZIP 檔案路徑（離線／Fallback 匯入）",
    )
    parser.add_argument(
        "--url",
        default=None,
        help="指定官方 XML/ZIP 直接下載網址",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=DEFAULT_OUTPUT_DIR,
        help=f"輸出目錄（預設：{DEFAULT_OUTPUT_DIR}）",
    )
    args = parser.parse_args(argv)
    pcodes = {code.strip().upper() for code in args.pcode.split(",") if code.strip()}

    try:
        docs = run_import(
            pcodes=pcodes,
            output_dir=args.output_dir,
            local_input=args.input,
            direct_url=args.url,
        )
    except LawImportError as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1

    for doc in docs:
        ver = doc["versions"][0]
        print(
            f"[OK] 匯入 {doc['pcode']} {doc['lawName']}（版本 {ver['versionId']}，共 {ver['articleCount']} 條，狀態：{ver['effectiveStatus']}）"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
