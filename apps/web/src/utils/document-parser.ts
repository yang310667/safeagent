import { strFromU8, unzipSync } from 'fflate';
import type {
  KnowledgeArticle,
  KnowledgeCategory,
  KnowledgeEntryType,
  StudyLabPhase1Analysis,
  StudyMaterialSourceType,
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
  if (/高處|高架|屋頂|安全帶|墜落/.test(text)) return '高處作業';
  if (/感電|電氣|配電|漏電|接地/.test(text)) return '電氣安全';
  if (/機械|輸送帶|捲夾|護罩|上鎖|LOTO/.test(text)) return '機械安全';
  if (/化學|SDS|腐蝕|酸|氯氣|毒/.test(text)) return '化學品安全';
  if (/局限空間|缺氧|儲槽|製程/.test(text)) return '製程安全';
  if (/風險評估|矩陣|嚴重度|可能性/.test(text)) return '風險評估';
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
  /^(?:#{1,3}\s+.+|第\s*[一二三四五六七八九十\d]+\s*[篇編章節條單元款].*|【[^】]{2,48}】|[壹貳參肆伍陸柒捌玖拾一二三四五六七八九十]+、.{2,48})$/;

const STUDYLAB_NUMBER_REGEX =
  /(第\s*\d+(?:\s*之\s*\d+)?\s*條(?:\s*之\s*\d+)?|(?<![\d.])\d+\s*(?:小時|年)|\d+(?:\.\d+)?\s*(?:公尺|公分|毫米|日|天|分鐘|秒|歲|%|％|ppm|dB|分貝|元|萬|人|公斤|kg))/g;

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

  const detectedTopics = Array.from(
    new Set(lines.filter((line) => STUDYLAB_HEADING_REGEX.test(line) && line.length <= 72)),
  ).slice(0, 12);

  const numericRuleCandidates = Array.from(
    new Set(params.rawTextWithPageMarkers.match(STUDYLAB_NUMBER_REGEX) ?? []),
  ).slice(0, 24);

  const tableCandidates: string[] = [];
  if (/第\s*\d+/.test(params.rawTextWithPageMarkers) || /應|不得|禁止/.test(params.rawTextWithPageMarkers)) {
    tableCandidates.push('法規條文・法定義務・適用條件與例外對照表');
  }
  if (numericRuleCandidates.length >= 2) {
    tableCandidates.push(`數字必背總表（偵測到 ${numericRuleCandidates.length} 項門檻／條號數值）`);
  }
  if (/負責|管理員|業務主管|雇主|勞工|承攬/.test(params.rawTextWithPageMarkers)) {
    tableCandidates.push('易混淆角色權責與法定義務比較表');
  }
  if (tableCandidates.length === 0) {
    tableCandidates.push('核心專有名詞定義與適用情境比較表');
  }

  const diagramCandidates: string[] = [];
  if (/步驟|程序|檢查|前|停機|上鎖|檢電|通報|申報/.test(params.rawTextWithPageMarkers)) {
    diagramCandidates.push('標準作業與法規查核步驟流程圖（Flowchart）');
  }
  if (/以上|未滿|超過|達\s*\d+|若|情形/.test(params.rawTextWithPageMarkers)) {
    diagramCandidates.push('門檻條件適用判定樹（Decision Tree）');
  }
  if (diagramCandidates.length === 0) {
    diagramCandidates.push('章節知識階層概念架構圖');
  }

  const quizCandidates: string[] = [
    '法定門檻與單位記憶題（單選／是非）',
    '容易混淆之適用條件與例外情境判斷題',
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
    tableCandidates,
    diagramCandidates,
    quizCandidates,
    numericRuleCandidates,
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
        const y = Array.isArray(item.transform) && typeof item.transform[5] === 'number'
          ? item.transform[5]
          : null;

        if (lastY !== null && y !== null && Math.abs(y - lastY) > 4 && currentLine.trim()) {
          pageLines.push(currentLine.trim());
          currentLine = '';
        }
        if (str) {
          currentLine += currentLine && /^[A-Za-z0-9]/.test(str) && /[A-Za-z0-9]$/.test(currentLine)
            ? ` ${str}`
            : str;
        }
        if ('hasEOL' in item && item.hasEOL && currentLine.trim()) {
          pageLines.push(currentLine.trim());
          currentLine = '';
        }
        if (y !== null) lastY = y;
      }
      if (currentLine.trim()) pageLines.push(currentLine.trim());

      const cleanedPageText = cleanAndReflowPdfLines(pageLines);
      if (cleanedPageText.replace(/\s+/g, '').length < 15) {
        unreadableOrScannedPages.push(pageNo);
      } else {
        markedPages.push(`[PDF 第 ${pageNo} 頁]\n${cleanedPageText}`);
      }
    }

    const combined = markedPages.join('\n\n').trim();
    if (!combined) {
      throw new Error(
        `此 PDF 共 ${pdf.numPages} 頁皆無可擷取文字（可能全為掃描影像檔），無法自動辨識內容，請改用含文字層之 PDF 或 Word（.docx）。`,
      );
    }

    return buildPhase1AnalysisFromText({
      fileName: file.name,
      sourceType: 'pdf',
      totalPages: pdf.numPages,
      readablePagesCount: maxPages - unreadableOrScannedPages.length,
      unreadableOrScannedPages,
      rawTextWithPageMarkers: combined,
    });
  }

  const extracted = await extractDocumentText(file);
  return buildPhase1AnalysisFromText({
    fileName: file.name,
    sourceType: extracted.sourceType,
    totalPages: 1,
    readablePagesCount: 1,
    unreadableOrScannedPages: [],
    rawTextWithPageMarkers: extracted.text,
  });
}
