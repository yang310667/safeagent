# SafeAgent 2.0 官方法規 XML／ZIP 匯入工具

本工具專門用於從台灣官方開放資料平臺（法務部全國法規資料庫）匯入**真實、未經改寫之法規逐條原文**至 `knowledge/laws/`，供 SafeAgent 2.0 Repository 與 Agent `lookup_law_article` 精確查詢使用。

## 官方資料來源

- 全國法規資料庫（職業安全衛生法）：https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=N0060001
- 政府資料開放平臺（中央法規 XML/ZIP）：https://data.gov.tw/dataset/18289
- 政府資料開放平臺（法規命令／相關開放資料集）：https://data.gov.tw/dataset/18290

## 使用方式

### 1. 線上自動下載並匯入《職業安全衛生法》（預設 `N0060001`）

```bash
python3 tools/law_importer/import_law.py --pcode N0060001
```

### 2. 日後擴充匯入多部法規

```bash
python3 tools/law_importer/import_law.py --pcode N0060001,N0060013,N0060027
```

### 3. 本機官方 XML / ZIP 匯入（離線／Fallback 模式）

若所處網路環境無法直連政府資料開放平臺，請自行至 https://data.gov.tw/dataset/18289 下載官方 ZIP/XML 後執行：

```bash
python3 tools/law_importer/import_law.py --input /path/to/ChLaw.zip --pcode N0060001
```

> **誠實原則**：若無法取得官方 XML 資料，本工具將直接回報錯誤中止，**絕不產生任何虛構法規條文**。

## 執行單元測試

```bash
python3 -m unittest discover -s tools/law_importer -v
```
