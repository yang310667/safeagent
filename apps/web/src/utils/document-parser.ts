import { strFromU8, unzipSync } from 'fflate';
import type {
  DateInfoClassification,
  KnowledgeArticle,
  KnowledgeCategory,
  KnowledgeEntryType,
  KnowledgeUnitCategory,
  KnowledgeVisualType,
  StudyLabPhase1Analysis,
  StudyMaterialSourceType,
  WorkspacePdfChunk,
  WorkspacePdfReference,
} from '@safeagent/shared';

export interface ParsedKnowledgeDraft {
  title: string;
  summary: string;
  keyPoints: string[];
  contentMarkdown: string;
  keywords: string[];
  suggestedType: KnowledgeEntryType;
  suggestedCategory: KnowledgeCategory;
}

function stripExtension(fileName: string): string {
  return fileName.replace(/\.(pdf|docx|md|markdown|txt|json)$/i, '').trim() || '未命名文件';
}

function extractKeyPointsFromText(text: string): string[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const bullets = lines
    .filter((line) => /^([-*•]|\d+[.)、])\s*/.test(line))
    .map((line) => line.replace(/^([-*•]|\d+[.)、])\s*/, '').trim())
    .filter((line) => line.length >= 6);

  if (bullets.length >= 2) {
    return bullets.slice(0, 6);
  }

  return lines
    .filter((line) => !line.startsWith('#') && line.length >= 10)
    .slice(0, 4)
    .map((line) => line.slice(0, 180));
}

export function detectSuggestedCategory(text: string): KnowledgeCategory {
  if (/無人機|UAV|遙控無人機|空拍|民用航空法/.test(text)) return '無人機作業';
  if (/半導體|晶圓|SEMI\s*S2|矽甲烷|SiH4|特氣|氣體櫃|無塵室/.test(text)) return '半導體安全';
  if (/勞動基準法|勞基法|職災保險|性別平等工作法|勞動檢查法|勞工健康保護/.test(text)) return '勞動法令';
  if (/高處|高架|屋頂|安全帶|墜落/.test(text)) return '高處作業';
  if (/感電|電氣|配電|漏電|接地/.test(text)) return '電氣安全';
  if (/機械|輸送帶|捲夾|護罩|上鎖|LOTO/.test(text)) return '機械安全';
  if (/化學|SDS|腐蝕|酸|氯氣|毒/.test(text)) return '化學品安全';
  if (/局限空間|缺氧|儲槽|製程/.test(text)) return '製程安全';
  if (/風險評估|矩陣|嚴重度|可能性|CCB|HAZOP|ISO\s*45001/.test(text)) return '風險評估';
  if (/職業安全衛生法|設施規則|第\d+條/.test(text)) return '職業安全衛生法規';
  return '職安基礎';
}

export function parseMarkdownOrTextContent(rawText: string, fileName: string): ParsedKnowledgeDraft {
  const normalized = rawText.trim();
  const headingMatch = normalized.match(/^#\s+(.+)$/m);
  const title = headingMatch?.[1]?.trim() || stripExtension(fileName);

  const plainLines = normalized
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  const summary =
    plainLines[0]?.replace(/^[-*]\s*/, '').slice(0, 220) ||
    `自 ${fileName} 匯入之職業安全衛生補充文件。`;
  const keyPoints = extractKeyPointsFromText(normalized);
  const suggestedCategory = detectSuggestedCategory(normalized);
  const suggestedType: KnowledgeEntryType = /法|規則|標準|條/.test(title)
    ? 'regulation'
    : 'guideline';

  return {
    title,
    summary,
    keyPoints,
    contentMarkdown: normalized.slice(0, 6000),
    keywords: [title, suggestedCategory, stripExtension(fileName)].filter(Boolean),
    suggestedType,
    suggestedCategory,
  };
}

const PDF_PAGE_NOISE_REGEX =
  /^[-—–\s]*(?:第?\s*\d+\s*頁(?:\s*\/\s*共?\s*\d+\s*頁?)?|page\s*\d+(?:\s*of\s*\d+)?|\d+\s*\/\s*\d+|\d{1,3})[-—–\s]*$/i;

function isStructuralLine(line: string): boolean {
  return /^(?:#{1,3}\s+|第\s*[一二三四五六七八九十\d]+\s*[章節條單元款]|【[^】]+】|[壹貳參肆伍陸柒捌玖拾一二三四五六七八九十]+、|（[一二三四五六七八九十\d]+）|[-*•●◆▪]|\d+[.)、])/.test(
    line,
  );
}

function cleanAndReflowPdfLines(rawLines: string[]): string {
  const cleaned = rawLines
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0 && !PDF_PAGE_NOISE_REGEX.test(line));

  const merged: string[] = [];
  for (const line of cleaned) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      !isStructuralLine(line) &&
      !/[。！？：；:!?]$/.test(prev) &&
      prev.length < 180
    ) {
      merged[merged.length - 1] = `${prev}${/^[A-Za-z0-9]/.test(line) ? ' ' : ''}${line}`;
    } else {
      merged.push(line);
    }
  }
  return merged.join('\n');
}

export async function extractTextFromPdfBuffer(buffer: ArrayBuffer): Promise<string> {
  const [pdfjs, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;

  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const maxPages = Math.min(pdf.numPages, 60);
  const allLines: string[] = [];

  for (let pageNo = 1; pageNo <= maxPages; pageNo++) {
    const page = await pdf.getPage(pageNo);
    const content = await page.getTextContent();
    let currentLine = '';
    let lastY: number | null = null;

    for (const item of content.items) {
      if (!('str' in item)) continue;
      const str = item.str;
      const y = Array.isArray(item.transform) && typeof item.transform[5] === 'number'
        ? item.transform[5]
        : null;

      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4 && currentLine.trim()) {
        allLines.push(currentLine.trim());
        currentLine = '';
      }

      if (str) {
        currentLine += currentLine && /^[A-Za-z0-9]/.test(str) && /[A-Za-z0-9]$/.test(currentLine)
          ? ` ${str}`
          : str;
      }

      if ('hasEOL' in item && item.hasEOL && currentLine.trim()) {
        allLines.push(currentLine.trim());
        currentLine = '';
      }
      if (y !== null) {
        lastY = y;
      }
    }

    if (currentLine.trim()) {
      allLines.push(currentLine.trim());
    }
  }

  return cleanAndReflowPdfLines(allLines);
}

function getLocalTagName(node: Element): string {
  return (node.localName || node.nodeName.split(':').pop() || '').toLowerCase();
}

function readWordTextInElement(el: Element): string {
  const walker = el.getElementsByTagName('*');
  const chunks: string[] = [];
  for (let i = 0; i < walker.length; i++) {
    const child = walker[i];
    if (!child) continue;
    const tag = getLocalTagName(child);
    if (tag === 't') {
      chunks.push(child.textContent ?? '');
    } else if (tag === 'tab') {
      chunks.push(' ');
    } else if (tag === 'br' || tag === 'cr') {
      chunks.push('\n');
    }
  }
  return chunks.join('').replace(/[ \t]+/g, ' ').trim();
}

export function extractTextFromDocxBuffer(buffer: ArrayBuffer): string {
  const files = unzipSync(new Uint8Array(buffer));
  const documentXmlBytes = files['word/document.xml'];
  if (!documentXmlBytes) {
    throw new Error('無效的 .docx 檔案結構（找不到 word/document.xml）');
  }

  const xmlStr = strFromU8(documentXmlBytes);
  if (typeof DOMParser === 'undefined') {
    return xmlStr.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  const doc = new DOMParser().parseFromString(xmlStr, 'application/xml');
  const parserErrors = doc.getElementsByTagName('parsererror');
  if (parserErrors.length > 0) {
    throw new Error('無法解析 Word 文件 XML 內容，請確認檔案未損毀');
  }

  const lines: string[] = [];
  const body = Array.from(doc.getElementsByTagName('*')).find(
    (el) => getLocalTagName(el) === 'body',
  );
  const topNodes = body ? Array.from(body.children) : Array.from(doc.getElementsByTagName('*'));

  for (const node of topNodes) {
    const tag = getLocalTagName(node);
    if (tag === 'p') {
      const text = readWordTextInElement(node);
      if (!text) continue;

      const pStyleEl = Array.from(node.getElementsByTagName('*')).find(
        (el) => getLocalTagName(el) === 'pstyle',
      );
      const styleVal = (pStyleEl?.getAttribute('w:val') || pStyleEl?.getAttribute('val') || '').toLowerCase();
      const hasListPr = Array.from(node.getElementsByTagName('*')).some(
        (el) => getLocalTagName(el) === 'numpr',
      );

      if (/heading1|title|標題\s*1/.test(styleVal)) {
        lines.push(`# ${text}`);
      } else if (/heading|標題/.test(styleVal)) {
        lines.push(`## ${text}`);
      } else if (hasListPr && !/^[-*•]\s*/.test(text)) {
        lines.push(`- ${text}`);
      } else {
        lines.push(text);
      }
    } else if (tag === 'tbl') {
      const rows = Array.from(node.children).filter((child) => getLocalTagName(child) === 'tr');
      for (const row of rows) {
        const cells = Array.from(row.children)
          .filter((child) => getLocalTagName(child) === 'tc')
          .map((cell) => readWordTextInElement(cell))
          .filter(Boolean);
        if (cells.length > 0) {
          lines.push(`- ${cells.join('｜')}`);
        }
      }
    }
  }

  return lines.join('\n').trim();
}

export async function extractDocumentText(file: File): Promise<{
  text: string;
  sourceType: StudyMaterialSourceType;
  suggestedTitle: string;
}> {
  const lower = file.name.toLowerCase();
  const suggestedTitle = stripExtension(file.name);

  if (lower.endsWith('.pdf')) {
    const buffer = await file.arrayBuffer();
    const text = await extractTextFromPdfBuffer(buffer);
    if (!text) {
      throw new Error(
        '無法從此 PDF 擷取文字（可能為純掃描影像 PDF），請改用可選取文字之 PDF、Word（.docx）或 Markdown',
      );
    }
    return { text, sourceType: 'pdf', suggestedTitle };
  }

  if (lower.endsWith('.docx')) {
    const buffer = await file.arrayBuffer();
    const text = extractTextFromDocxBuffer(buffer);
    if (!text) {
      throw new Error('Word（.docx）檔案中未包含可擷取之文字內容');
    }
    return { text, sourceType: 'docx', suggestedTitle };
  }

  if (lower.endsWith('.doc')) {
    throw new Error('不支援舊版二進位 .doc 格式，請在 Word 中「另存新檔」為 .docx 或 .pdf 後再上傳');
  }

  if (lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt')) {
    const text = await file.text();
    if (!text.trim()) {
      throw new Error('上傳的文字檔案內容為空');
    }
    return { text: text.trim(), sourceType: 'markdown', suggestedTitle };
  }

  throw new Error('不支援的檔案格式，請選擇 .pdf、.docx（Word）、.md 或 .txt');
}

export async function parseUploadedKnowledgeFile(
  file: File,
): Promise<{ draft?: ParsedKnowledgeDraft; importedArticles?: KnowledgeArticle[] }> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.json')) {
    const raw = await file.text();
    const parsed = JSON.parse(raw) as unknown;
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const valid = list.filter(
      (item): item is KnowledgeArticle =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as KnowledgeArticle).title === 'string' &&
        typeof (item as KnowledgeArticle).summary === 'string',
    );
    if (valid.length === 0) {
      throw new Error('JSON 檔案中未找到有效的知識庫條目結構');
    }
    return { importedArticles: valid };
  }

  const extracted = await extractDocumentText(file);
  return { draft: parseMarkdownOrTextContent(extracted.text, file.name) };
}

const STUDYLAB_HEADING_REGEX =
  /^(?:#{1,3}\s+.+|第\s*[一二三四五六七八九十\d]+\s*[篇編章節條單元].*|【[^】]{2,40}】|[壹貳參肆伍陸柒捌玖拾一二三四五六七八九十]+、.+)$/;

const SUBSTANTIVE_NUMBER_CANDIDATE_REGEX =
  /(?:\d+(?:\.\d+)?\s*(?:hr|小時)\s*\/\s*\d+\s*年|每\s*\d+\s*年|滿\s*\d+\s*年|保存\s*\d+\s*年|\d+(?:\.\d+)?\s*(?:公尺|公分|毫米|小時|分鐘|秒|天|歲|%|％|ppm|dB|分貝|伏特|V|度|℃|公斤|kg|人|萬元|元)|(?<!月\s*)\d+\s*日)/g;

const CALENDAR_DATE_YEAR_REGEX =
  /(?:(?:民國\s*)?\d{2,3}\s*年(?:\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*日)?)?|(?:19|20)\d{2}\s*[-/.年](?:\s*\d{1,2}\s*[-/.月](?:\s*\d{1,2}\s*日?)?)?)/g;

const HISTORICAL_CONTEXT_REGEX =
  /(?:制定|最初|沿革|修法歷程|歷次修正|修正發布|修正公布|總統公布|首次公布|改名為|更名為|改制|出版年|發行日期|編印|修正日期|更新日期|資料來源)/;

const LEGAL_APPLICABILITY_CONTEXT_REGEX =
  /(?:尚未生效|尚未施行|自\s*(?:民國\s*)?\d{2,4}\s*年.*施行|施行日|新舊法|考試指定版本|指定版本|適用年度|過渡期)/;

/**
 * Classifies numbers/dates into StudyLab V2's three categories so historical enactment/amendment
 * dates never pollute exam memorization tables.
 */
export function classifyDateOrNumberInContext(
  sentence: string,
  token: string,
): DateInfoClassification {
  const clean = sentence.trim();
  if (/(?:hr|小時)\s*\/\s*\d+\s*年|^(?:每|滿|保存)\s*\d+\s*年/.test(token.trim())) {
    return 'substantive_exam_number';
  }
  if (/\d{1,2}\s*月\s*\d{1,2}\s*日/.test(token)) {
    return LEGAL_APPLICABILITY_CONTEXT_REGEX.test(clean)
      ? 'legal_applicability_date'
      : 'historical_background_date';
  }
  const isCalendarYear = CALENDAR_DATE_YEAR_REGEX.test(token);
  CALENDAR_DATE_YEAR_REGEX.lastIndex = 0;

  if (LEGAL_APPLICABILITY_CONTEXT_REGEX.test(clean) && (isCalendarYear || /施行|生效|年度|版本/.test(clean))) {
    return 'legal_applicability_date';
  }

  if (HISTORICAL_CONTEXT_REGEX.test(clean) || isCalendarYear) {
    return 'historical_background_date';
  }

  return 'substantive_exam_number';
}

export function classifyKnowledgeText(text: string): {
  category: KnowledgeUnitCategory;
  secondaryTags: KnowledgeUnitCategory[];
  visualType: KnowledgeVisualType;
} {
  const normalized = text.trim();
  const tags: KnowledgeUnitCategory[] = [];

  const isMetadata =
    /^(?:法規名稱|最近修正|發布日期|資料來源|法規代號|檔案資訊|編印|頁數|目次|目錄)\s*[:：]?/i.test(
      normalized,
    ) || /全國法規資料庫|pcode=|updatedAt/i.test(normalized);
  if (isMetadata) tags.push('METADATA');

  const isHistory =
    /(?:歷史沿革|沿革|制定經過|立法沿革|最初制定|歷次修法|改名為|前身為|年代)/.test(normalized) ||
    (/(?:民國\s*\d{2,3}\s*年|(?:19|20)\d{2}\s*年)/.test(normalized) &&
      /(?:制定|公布|修正|沿革)/.test(normalized) &&
      !/通報|在職|公尺|ppm|護欄|安全帶|雇主應|不得/.test(normalized));
  if (isHistory) tags.push('BACKGROUND');

  if (/(?:比較|差異|區別|不同|有何區分|相較|正誤|容易混淆|誤以為)/.test(normalized)) {
    tags.push('COMPARISON');
  }
  if (/(?:例外|但書|除.*外|不適用|得免|免設|免予|除外)/.test(normalized)) {
    tags.push('EXCEPTION');
  }
  if (/(?:步驟|流程|程序|通報|應先|依序|判斷|檢視前|停機.*上鎖|申請.*許可)/.test(normalized)) {
    tags.push('PROCEDURE');
  }
  if (/(?:雇主|勞工|承攬人|原事業單位|管理員|業務主管|工作場所負責人).*(?:應|義務|責任|罰鍰|負擔)/.test(normalized)) {
    tags.push('RESPONSIBILITY');
  }
  if (SUBSTANTIVE_NUMBER_CANDIDATE_REGEX.test(normalized)) {
    SUBSTANTIVE_NUMBER_CANDIDATE_REGEX.lastIndex = 0;
    tags.push('MEMORIZATION');
  }
  if (/(?:案例|實務|現場|情境|事故|維修作業|施工架|作業時)/.test(normalized)) {
    tags.push('APPLICATION');
  }
  if (/(?:名詞定義|定義|所稱|架構|原則|分類|包含|母法|宗旨|定義為)/.test(normalized)) {
    tags.push('CORE_CONCEPT');
  }

  if (tags.length === 0) {
    tags.push('CORE_CONCEPT');
  }

  const primary = tags[0];
  const secondary = tags.slice(1, 4);

  let visualType: KnowledgeVisualType = 'definition_table';
  switch (primary) {
    case 'COMPARISON':
      visualType = /(?:定義|名詞|工作者|勞工)/.test(normalized)
        ? 'definition_table'
        : 'comparison_table';
      break;
    case 'EXCEPTION':
      visualType = 'condition_table';
      break;
    case 'PROCEDURE':
      visualType = /(?:若|以上|未滿|是否|條件)/.test(normalized) ? 'decision_tree' : 'flowchart';
      break;
    case 'RESPONSIBILITY':
      visualType = 'responsibility_matrix';
      break;
    case 'MEMORIZATION':
      visualType = 'number_table';
      break;
    case 'APPLICATION':
      visualType = 'case_study';
      break;
    case 'BACKGROUND':
      visualType = 'timeline';
      break;
    case 'METADATA':
      visualType = 'definition_table';
      break;
    default:
      visualType = /(?:包含|屬於|分成|階層|組織)/.test(normalized) ? 'tree_diagram' : 'definition_table';
  }

  return { category: primary, secondaryTags: secondary, visualType };
}

export function countDuplicatePageSegments(rawTextWithPageMarkers: string): number {
  const blocks = rawTextWithPageMarkers
    .split(/\[(?:PDF|文件)\s*第\s*\d+\s*頁\]/)
    .map((b) =>
      b
        .replace(/^\s*\d+\s*$/gm, '')
        .replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, '')
        .trim(),
    )
    .filter((b) => b.length >= 25);

  const seenFingerprints = new Set<string>();
  let dupes = 0;
  for (const norm of blocks) {
    const fingerprint = norm.slice(0, 120);
    if (seenFingerprints.has(fingerprint)) {
      dupes += 1;
    } else {
      seenFingerprints.add(fingerprint);
    }
  }
  return dupes;
}

export function buildPhase1AnalysisFromText(params: {
  fileName: string;
  sourceType: StudyMaterialSourceType;
  totalPages: number;
  readablePagesCount: number;
  unreadableOrScannedPages: number[];
  rawTextWithPageMarkers: string;
}): StudyLabPhase1Analysis {
  const lines = params.rawTextWithPageMarkers
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^\[PDF 第 \d+ 頁\]$/.test(line));

  const categoryBreakdown: Partial<Record<KnowledgeUnitCategory, number>> = {};
  const substantiveSet = new Set<string>();
  const applicabilitySet = new Set<string>();
  const historicalSet = new Set<string>();

  for (const line of lines) {
    if (line.length < 4 || /^\[警告：/.test(line)) continue;
    const { category } = classifyKnowledgeText(line);
    categoryBreakdown[category] = (categoryBreakdown[category] ?? 0) + 1;

    const strippedCal = line.replace(/\d{1,2}\s*月\s*\d{1,2}\s*日/g, '');
    const numMatches = strippedCal.match(SUBSTANTIVE_NUMBER_CANDIDATE_REGEX) ?? [];
    for (const token of numMatches) {
      const cls = classifyDateOrNumberInContext(line, token);
      if (cls === 'substantive_exam_number') {
        substantiveSet.add(token.trim());
      } else if (cls === 'legal_applicability_date') {
        applicabilitySet.add(token.trim());
      } else {
        historicalSet.add(token.trim());
      }
    }

    const lineWithoutIntervals = line.replace(/(?:\d+(?:\.\d+)?\s*(?:hr|小時)\s*\/\s*|每|滿|保存)\s*\d+\s*年/g, '');
    const dateMatches = lineWithoutIntervals.match(CALENDAR_DATE_YEAR_REGEX) ?? [];
    for (const token of dateMatches) {
      const cls = classifyDateOrNumberInContext(line, token);
      if (cls === 'legal_applicability_date') {
        applicabilitySet.add(token.trim());
      } else {
        historicalSet.add(token.trim());
      }
    }
  }

  const detectedTopics = Array.from(
    new Set(lines.filter((line) => STUDYLAB_HEADING_REGEX.test(line) && line.length <= 72)),
  ).slice(0, 14);

  const tableCandidates: string[] = [];
  if ((categoryBreakdown.COMPARISON ?? 0) > 0 || /第\s*\d+/.test(params.rawTextWithPageMarkers)) {
    tableCandidates.push('易混淆名詞・角色權責・條件與例外對照表');
  }
  if (substantiveSet.size > 0) {
    tableCandidates.push(`實質考點數字必背表（已過濾歷史年分，保留 ${substantiveSet.size} 項法定數值／門檻）`);
  }
  if ((categoryBreakdown.RESPONSIBILITY ?? 0) > 0) {
    tableCandidates.push('雇主／勞工／承攬人／管理人員權責矩陣');
  }
  if (tableCandidates.length === 0) {
    tableCandidates.push('核心概念定義比較表');
  }

  const diagramCandidates: string[] = [];
  if ((categoryBreakdown.PROCEDURE ?? 0) > 0 || /步驟|程序|檢查|停機|上鎖|通報/.test(params.rawTextWithPageMarkers)) {
    diagramCandidates.push('標準作業／法規判斷決策樹與流程圖');
  }
  if ((categoryBreakdown.CORE_CONCEPT ?? 0) > 0) {
    diagramCandidates.push('核心概念階層與包含關係架構圖');
  }

  const quizCandidates: string[] = [
    '易錯觀念正誤對照題（單選／是非）',
    '實務作業條件與例外判斷情境題',
  ];

  return {
    fileName: params.fileName,
    sourceType: params.sourceType,
    totalPages: params.totalPages,
    readablePagesCount: params.readablePagesCount,
    unreadableOrScannedPages: params.unreadableOrScannedPages,
    detectedCategory: detectSuggestedCategory(params.rawTextWithPageMarkers),
    detectedTopics:
      detectedTopics.length > 0 ? detectedTopics : [stripExtension(params.fileName)],
    categoryBreakdown,
    substantiveNumbersFound: Array.from(substantiveSet).slice(0, 24),
    legalApplicabilityDatesFound: Array.from(applicabilitySet).slice(0, 12),
    historicalBackgroundDatesFiltered: Array.from(historicalSet).slice(0, 16),
    duplicateGroupsDetected: countDuplicatePageSegments(params.rawTextWithPageMarkers),
    tableCandidates,
    diagramCandidates,
    quizCandidates,
    rawTextWithPageMarkers: params.rawTextWithPageMarkers,
  };
}

export async function analyzeDocumentForStudyLab(file: File): Promise<StudyLabPhase1Analysis> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.pdf')) {
    const buffer = await file.arrayBuffer();
    const [pdfjs, workerModule] = await Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]);
    pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;

    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
    const pdf = await loadingTask.promise;
    const maxPages = Math.min(pdf.numPages, 80);
    const unreadableOrScannedPages: number[] = [];
    const markedPages: string[] = [];

    for (let pageNo = 1; pageNo <= maxPages; pageNo++) {
      const page = await pdf.getPage(pageNo);
      const content = await page.getTextContent();
      const pageLines: string[] = [];
      let currentLine = '';
      let lastY: number | null = null;

      for (const item of content.items) {
        if (!('str' in item)) continue;
        const str = item.str;
        const y =
          'transform' in item && Array.isArray(item.transform)
            ? Number(item.transform[5])
            : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
          if (currentLine.trim()) pageLines.push(currentLine.trim());
          currentLine = str;
        } else {
          currentLine += (currentLine && str && !currentLine.endsWith(' ') ? ' ' : '') + str;
        }
        if (y !== null) lastY = y;
      }
      if (currentLine.trim()) pageLines.push(currentLine.trim());

      const cleanedPageText = cleanAndReflowPdfLines(pageLines);
      if (cleanedPageText.replace(/\s+/g, '').length < 15) {
        unreadableOrScannedPages.push(pageNo);
        markedPages.push(
          `[PDF 第 ${pageNo} 頁]\n[警告：本頁未擷取到可讀文字，疑似掃描圖片頁，請人工複查原檔第 ${pageNo} 頁]`,
        );
      } else {
        markedPages.push(`[PDF 第 ${pageNo} 頁]\n${cleanedPageText}`);
      }
    }

    return buildPhase1AnalysisFromText({
      fileName: file.name,
      sourceType: 'pdf',
      totalPages: pdf.numPages,
      readablePagesCount: maxPages - unreadableOrScannedPages.length,
      unreadableOrScannedPages,
      rawTextWithPageMarkers: markedPages.join('\n\n'),
    });
  }

  const extracted = await extractDocumentText(file);
  const linesCount = extracted.text.split(/\r?\n/).length;
  const approxPages = Math.max(1, Math.ceil(linesCount / 35));
  return buildPhase1AnalysisFromText({
    fileName: file.name,
    sourceType: extracted.sourceType,
    totalPages: approxPages,
    readablePagesCount: approxPages,
    unreadableOrScannedPages: [],
    rawTextWithPageMarkers: `[文件第 1 頁]\n${extracted.text}`,
  });
}

const PDF_REF_CHUNK_TARGET_CHARS = 900;
const PDF_REF_MAX_PAGES = 60;
const PDF_REF_MAX_CHUNKS = 120;

export function buildPdfChunksFromPages(
  pages: Array<{ pageNumber: number; text: string }>,
): WorkspacePdfChunk[] {
  const chunks: WorkspacePdfChunk[] = [];
  for (const page of pages) {
    const cleaned = page.text.trim();
    if (!cleaned) continue;

    if (cleaned.length <= PDF_REF_CHUNK_TARGET_CHARS) {
      chunks.push({
        id: `p${page.pageNumber}-c1`,
        pageNumber: page.pageNumber,
        text: cleaned,
      });
    } else {
      const paragraphs = cleaned.split(/\n+/).map((p) => p.trim()).filter(Boolean);
      let buffer = '';
      let subIdx = 1;
      for (const para of paragraphs) {
        if (buffer && buffer.length + para.length + 1 > PDF_REF_CHUNK_TARGET_CHARS) {
          chunks.push({
            id: `p${page.pageNumber}-c${subIdx++}`,
            pageNumber: page.pageNumber,
            text: buffer.trim(),
          });
          buffer = para;
        } else {
          buffer = buffer ? `${buffer}\n${para}` : para;
        }
        while (buffer.length > PDF_REF_CHUNK_TARGET_CHARS + 200) {
          chunks.push({
            id: `p${page.pageNumber}-c${subIdx++}`,
            pageNumber: page.pageNumber,
            text: buffer.slice(0, PDF_REF_CHUNK_TARGET_CHARS).trim(),
          });
          buffer = buffer.slice(PDF_REF_CHUNK_TARGET_CHARS).trim();
        }
      }
      if (buffer.trim()) {
        chunks.push({
          id: `p${page.pageNumber}-c${subIdx++}`,
          pageNumber: page.pageNumber,
          text: buffer.trim(),
        });
      }
    }

    if (chunks.length >= PDF_REF_MAX_CHUNKS) {
      break;
    }
  }
  return chunks.slice(0, PDF_REF_MAX_CHUNKS);
}

export interface ParsedPdfReferenceResult {
  document: WorkspacePdfReference;
  scannedPagesCount: number;
  truncatedByPageLimit: boolean;
}

export async function parsePdfReferenceFile(file: File): Promise<ParsedPdfReferenceResult> {
  if (!/\.pdf$/i.test(file.name)) {
    throw new Error('請選擇 .pdf 格式檔案');
  }

  const buffer = await file.arrayBuffer();
  const [pdfjs, workerModule] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;

  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const maxPages = Math.min(pdf.numPages, PDF_REF_MAX_PAGES);
  const extractedPages: Array<{ pageNumber: number; text: string }> = [];
  let scannedPagesCount = 0;

  for (let pageNo = 1; pageNo <= maxPages; pageNo++) {
    const page = await pdf.getPage(pageNo);
    const content = await page.getTextContent();
    const pageLines: string[] = [];
    let currentLine = '';
    let lastY: number | null = null;

    for (const item of content.items) {
      if (!('str' in item)) continue;
      const str = item.str;
      const y =
        'transform' in item && Array.isArray(item.transform)
          ? Number(item.transform[5])
          : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
        if (currentLine.trim()) pageLines.push(currentLine.trim());
        currentLine = str;
      } else {
        currentLine += (currentLine && str && !currentLine.endsWith(' ') ? ' ' : '') + str;
      }
      if (y !== null) lastY = y;
    }
    if (currentLine.trim()) pageLines.push(currentLine.trim());

    const cleanedPageText = cleanAndReflowPdfLines(pageLines);
    if (cleanedPageText.replace(/\s+/g, '').length < 15) {
      scannedPagesCount += 1;
    } else {
      extractedPages.push({ pageNumber: pageNo, text: cleanedPageText });
    }
  }

  const chunks = buildPdfChunksFromPages(extractedPages);
  const charCount = chunks.reduce((sum, chunk) => sum + chunk.text.length, 0);

  if (chunks.length === 0 || charCount < 20) {
    throw new Error(
      '此 PDF 未擷取到足夠的可讀文字，可能為掃描圖片檔或受保護 PDF，建議先進行 OCR 文字辨識後再上傳。',
    );
  }

  const doc: WorkspacePdfReference = {
    id: `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    fileName: file.name,
    pageCount: pdf.numPages,
    charCount,
    uploadedAt: new Date().toISOString(),
    enabled: true,
    chunks,
  };

  return {
    document: doc,
    scannedPagesCount,
    truncatedByPageLimit: pdf.numPages > PDF_REF_MAX_PAGES,
  };
}
