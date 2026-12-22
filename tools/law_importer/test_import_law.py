#!/usr/bin/env python3
"""Unit tests for SafeAgent 2.0 official law XML/ZIP importer and schema validator."""

from __future__ import annotations

import datetime as dt
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from import_law import (
    LawImportError,
    classify_effective_status,
    merge_with_existing_law_document,
    normalize_article_no,
    normalize_taiwan_date,
    parse_laws_from_xml_bytes,
    parse_laws_from_zip_bytes,
    run_import,
)
from validator import validate_law_document

SAMPLE_MOJ_XML = """<?xml version="1.0" encoding="utf-8"?>
<LAWS>
  <Law>
    <LawName>職業安全衛生法</LawName>
    <LawURL>https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=N0060001</LawURL>
    <LawCategory>行政＞勞動部＞職業安全衛生目</LawCategory>
    <LawModifiedDate>20251219</LawModifiedDate>
    <LawEffectiveDate>20251219</LawEffectiveDate>
    <LawEffectiveNote></LawEffectiveNote>
    <LawArticles>
      <Article>
        <ArticleType>C</ArticleType>
        <ArticleNo></ArticleNo>
        <ArticleContent>第 一 章 總則</ArticleContent>
      </Article>
      <Article>
        <ArticleType>A</ArticleType>
        <ArticleNo>第 1 條</ArticleNo>
        <ArticleContent>為防止職業災害，保障工作者安全及健康，特制定本法；其他法律有特別規定者，從其規定。</ArticleContent>
      </Article>
      <Article>
        <ArticleType>C</ArticleType>
        <ArticleNo></ArticleNo>
        <ArticleContent>第 二 章 安全衛生設施</ArticleContent>
      </Article>
      <Article>
        <ArticleType>A</ArticleType>
        <ArticleNo>第 6 條</ArticleNo>
        <ArticleContent>雇主對下列事項應有符合規定之必要安全衛生設備及措施。</ArticleContent>
      </Article>
      <Article>
        <ArticleType>A</ArticleType>
        <ArticleNo>第 6 條之 1</ArticleNo>
        <ArticleContent>測試尚未生效增訂條文。</ArticleContent>
        <EffectiveDate>20280101</EffectiveDate>
        <EffectiveNote>自中華民國一百十七年一月一日施行</EffectiveNote>
      </Article>
      <Article>
        <ArticleType>A</ArticleType>
        <ArticleNo>第 55 條</ArticleNo>
        <ArticleContent>本法施行日期，由行政院定之。</ArticleContent>
        <EffectiveDate></EffectiveDate>
        <EffectiveNote>施行日期，由行政院定之</EffectiveNote>
      </Article>
    </LawArticles>
  </Law>
</LAWS>
""".encode("utf-8")


class TestLawImporter(unittest.TestCase):
    def test_date_and_article_normalization(self) -> None:
        self.assertEqual(normalize_taiwan_date("20251219"), "2025-12-19")
        self.assertEqual(normalize_taiwan_date("1141219"), "2025-12-19")
        self.assertEqual(normalize_taiwan_date("民國 114 年 12 月 19 日"), "2025-12-19")
        self.assertEqual(normalize_article_no("第 6 條"), "6")
        self.assertEqual(normalize_article_no("第 6 條之 1"), "6-1")

    def test_effective_status_classification(self) -> None:
        today = dt.date(2026, 12, 22)
        self.assertEqual(classify_effective_status("2025-12-19", "", "2025-12-19", today)[0], "effective")
        self.assertEqual(
            classify_effective_status("2028-01-01", "未來施行", "2025-12-19", today)[0],
            "not_yet_effective",
        )
        self.assertEqual(
            classify_effective_status(None, "施行日期，由行政院定之", "2025-12-19", today)[0],
            "unknown",
        )

    def test_parse_xml_preserves_chapters_versions_and_effective_status(self) -> None:
        docs = parse_laws_from_xml_bytes(
            SAMPLE_MOJ_XML,
            target_pcodes={"N0060001"},
            import_method="local_xml",
            reference_today=dt.date(2026, 12, 22),
        )
        self.assertEqual(len(docs), 1)
        doc = docs[0]
        self.assertEqual(validate_law_document(doc), [])
        self.assertEqual(doc["pcode"], "N0060001")
        self.assertEqual(len(doc["articles"]), 4)
        self.assertEqual(doc["articles"][0]["chapter"], "第 一 章 總則")
        self.assertEqual(doc["articles"][1]["chapter"], "第 二 章 安全衛生設施")
        self.assertEqual(doc["articles"][1]["articleNoNormalized"], "6")
        self.assertEqual(doc["articles"][2]["effectiveStatus"], "not_yet_effective")
        self.assertEqual(doc["articles"][3]["effectiveStatus"], "unknown")

    def test_zip_import_and_duplicate_prevention(self) -> None:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("ChLaw.xml", SAMPLE_MOJ_XML)

        docs = parse_laws_from_zip_bytes(
            buf.getvalue(),
            target_pcodes={"N0060001"},
            reference_today=dt.date(2026, 12, 22),
        )
        self.assertEqual(len(docs), 1)

        # Duplicate import produces changed=False
        merged, changed = merge_with_existing_law_document(docs[0], docs[0])
        self.assertFalse(changed)
        self.assertEqual(len(merged["versions"]), 1)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            zip_path = tmp_dir / "official.zip"
            zip_path.write_bytes(buf.getvalue())
            out_dir = tmp_dir / "out"
            run_import(pcodes={"N0060001"}, output_dir=out_dir, local_input=zip_path)
            self.assertTrue((out_dir / "N0060001.json").exists())
            self.assertTrue((out_dir / "index.json").exists())
            idx = json.loads((out_dir / "index.json").read_text(encoding="utf-8"))
            self.assertEqual(idx["laws"][0]["pcode"], "N0060001")

    def test_missing_local_file_raises_without_fabricating(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(LawImportError):
                run_import(
                    pcodes={"N0060001"},
                    output_dir=Path(tmp) / "out",
                    local_input=Path(tmp) / "does-not-exist.xml",
                )


if __name__ == "__main__":
    unittest.main()
