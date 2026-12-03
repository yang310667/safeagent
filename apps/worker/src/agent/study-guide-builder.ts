import type {
  KnowledgeCategory,
  StudyComparisonTable,
  StudyFlashcard,
  StudyGuideGenerateRequest,
  StudyGuideModelChoice,
  StudyGuideSection,
  StudyGuideStructurePayload,
  StudyVisualDiagram,
} from '@safeagent/shared';
import {
  AgentServiceError,
  callResponsesApi,
  DEFAULT_OPENAI_MODEL,
  extractOutputText,
} from './responses-client';

const ALLOWED_MODELS: ReadonlySet<StudyGuideModelChoice> = new Set(['gpt-4.1-mini', 'gpt-4.1']);

const STUDY_GUIDE_INSTRUCTIONS = `你是 SafeAgent 的職業安全衛生「視覺化圖解與表格記憶教材架構師（Visual Study Architect）」。
你的任務是將使用者上傳的教材、講義或法規原文，重整成**一看就懂邏輯、不靠硬背頁碼或單一數字**的高效學習教材。

請嚴格遵守以下規範：
1. 忠實於原文：僅能重組、歸納與視覺化使用者提供之原文內容，絕對不得編造原文中未出現的法條條號、數字門檻或虛構罰則。
2. 全程使用繁體中文（台灣），徹底擺脫 PDF 分頁順序束縛，改以「邏輯概念、條件判斷、實務對照」重新歸納。
3. **比較對照表（comparisonTables）**：至少產出 1 至 3 張結構化對照表！把法規中容易搞混的條件、門檻（如不同高度/人數/時間）、應採取的設備措施、責任歸屬或作業前中後檢查項目做成表格（headers 與 rows 每列欄位數務必一致），並寫出 1 句 takeaway 點出比較核心。
4. **視覺化圖示（diagrams，使用 Mermaid 語法）**：產出 1 至 2 張幫助理解與記憶的 Mermaid 圖表（優先用 flowchart TD / flowchart LR 或 mindmap）：
   - 流程或條件規定：畫成「條件判定樹」或「標準作業步驟流程圖」（例如：A["開始檢查"] --> B{"條件判斷?"} -->|"是"| C["處置方式"]）。
   - 多分支管理分類：畫成結構化架構圖。
   - **Mermaid 語法防錯鐵則**：所有包含中文、括號、數字、冒號、斜線的節點文字，一律用雙引號包住，例如 N1["高度 >= 2 公尺（防墜規定）"]，且節點 ID 僅使用英文字母與數字（如 N1、N2），不可在 ID 使用中文或空白。比較符號請統一使用純文字 >=、<=、>、<，切勿使用特殊控制字元。
5. **邏輯單元（sections）**：拆成 2 至 6 個概念清楚的學習單元，說明「為什麼這樣規定」與條列重點，並標出 keyTerms 與 memoryTip。
6. **記憶口訣（mnemonics）與主動回憶閃卡（flashcards）**：提供好記的對照口訣，以及針對「條件判斷與原因理解」的 3 至 6 題問答閃卡（不要只考死背數字）。
7. **年份與小時數格式指令**：凡整理到「年份（年限／年資／保存年數）」與「小時數（訓練時數／作業時間）」時，均一律以整數表達、不記小數點（不寫 1.5 小時或 0.5 年；未滿 1 小時改以分鐘或說明條件呈現）。`;

const STUDY_GUIDE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: [
    'title',
    'category',
    'overview',
    'comparisonTables',
    'diagrams',
    'sections',
    'flashcards',
    'mnemonics',
  ],
  properties: {
    title: { type: 'string' },
    category: {
      type: 'string',
      enum: [
        '職安基礎',
        '職業安全衛生法規',
        '危害辨識',
        '風險評估',
        '製程安全',
        '機械安全',
        '電氣安全',
        '高處作業',
        '化學品安全',
        '智慧工安',
      ],
    },
    overview: { type: 'string' },
    comparisonTables: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'headers', 'rows', 'takeaway'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          headers: { type: 'array', items: { type: 'string' } },
          rows: {
            type: 'array',
            items: {
              type: 'array',
              items: { type: 'string' },
            },
          },
          takeaway: { type: 'string' },
        },
      },
    },
    diagrams: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'diagramType', 'caption', 'mermaidCode'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          diagramType: {
            type: 'string',
            enum: ['flowchart', 'mindmap', 'decision_tree'],
          },
          caption: { type: 'string' },
          mermaidCode: { type: 'string' },
        },
      },
    },
    mnemonics: {
      type: 'array',
      items: { type: 'string' },
    },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'summary', 'bulletPoints', 'memoryTip', 'keyTerms'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          summary: { type: 'string' },
          bulletPoints: { type: 'array', items: { type: 'string' } },
          memoryTip: { type: 'string' },
          keyTerms: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    flashcards: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'question', 'answer', 'hint'],
        properties: {
          id: { type: 'string' },
          question: { type: 'string' },
          answer: { type: 'string' },
          hint: { type: 'string' },
        },
      },
    },
  },
};

export interface GenerateStudyGuideOptions {
  apiKey: string;
  model?: string;
  request: StudyGuideGenerateRequest;
  fetchImpl?: typeof fetch;
}

export interface StudyGuideAiResult extends StudyGuideStructurePayload {
  model: string;
}

export function sanitizePlainText(raw: string): string {
  return raw
    .split('')
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127);
    })
    .join('')
    .trim();
}

export function cleanMermaidCode(raw: string): string {
  return sanitizePlainText(raw)
    .replace(/^```mermaid\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
}

export async function generateAiStudyGuide(
  options: GenerateStudyGuideOptions,
): Promise<StudyGuideAiResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const requestedModel = options.request.model;
  const resolvedModel =
    requestedModel && ALLOWED_MODELS.has(requestedModel)
      ? requestedModel
      : options.model?.trim() || DEFAULT_OPENAI_MODEL;

  const trimmedSource = options.request.rawText.trim().slice(0, 18000);
  const userPrompt = JSON.stringify(
    {
      title: options.request.title,
      sourceFileName: options.request.sourceFileName,
      sourceType: options.request.sourceType,
      preferredCategory: options.request.category ?? null,
      sourceText: trimmedSource,
    },
    null,
    2,
  );

  const response = await callResponsesApi(
    options.apiKey,
    {
      model: resolvedModel,
      instructions: STUDY_GUIDE_INSTRUCTIONS,
      input: userPrompt,
      text: {
        format: {
          type: 'json_schema',
          name: 'safeagent_visual_study_guide',
          strict: true,
          schema: STUDY_GUIDE_SCHEMA,
        },
      },
    },
    fetchImpl,
  );

  const rawOutput = extractOutputText(response);
  if (!rawOutput.trim()) {
    throw new AgentServiceError(502, 'OPENAI_EMPTY_RESPONSE', 'OpenAI API 未回傳有效記憶教材內容');
  }

  try {
    const parsed = JSON.parse(rawOutput) as Partial<StudyGuideStructurePayload>;

    const comparisonTables: StudyComparisonTable[] = Array.isArray(parsed.comparisonTables)
      ? parsed.comparisonTables
          .map((tbl, idx) => ({
            id: tbl.id?.trim() || `tbl-${idx + 1}`,
            title: sanitizePlainText(tbl.title || '') || `重點比較表 ${idx + 1}`,
            headers: Array.isArray(tbl.headers)
              ? tbl.headers.map((h) => sanitizePlainText(String(h)))
              : [],
            rows: Array.isArray(tbl.rows)
              ? tbl.rows.map((r) =>
                  Array.isArray(r) ? r.map((c) => sanitizePlainText(String(c))) : [],
                )
              : [],
            ...(tbl.takeaway?.trim() ? { takeaway: sanitizePlainText(tbl.takeaway) } : {}),
          }))
          .filter((tbl) => tbl.headers.length > 0 && tbl.rows.length > 0)
      : [];

    const diagrams: StudyVisualDiagram[] = Array.isArray(parsed.diagrams)
      ? parsed.diagrams
          .map((diag, idx) => ({
            id: diag.id?.trim() || `diag-${idx + 1}`,
            title: diag.title?.trim() || `概念視覺圖解 ${idx + 1}`,
            diagramType:
              diag.diagramType === 'mindmap' || diag.diagramType === 'decision_tree'
                ? diag.diagramType
                : ('flowchart' as const),
            caption: diag.caption?.trim() || '',
            mermaidCode: cleanMermaidCode(diag.mermaidCode || ''),
          }))
          .filter((diag) => diag.mermaidCode.length > 0)
      : [];

    const sections: StudyGuideSection[] = Array.isArray(parsed.sections)
      ? parsed.sections.map((sec, idx) => ({
          id: sec.id?.trim() || `part-${idx + 1}`,
          title: sec.title?.trim() || `學習單元 ${idx + 1}`,
          summary: sec.summary?.trim() || '',
          bulletPoints: Array.isArray(sec.bulletPoints)
            ? sec.bulletPoints.filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
            : [],
          ...(sec.memoryTip?.trim() ? { memoryTip: sec.memoryTip.trim() } : {}),
          keyTerms: Array.isArray(sec.keyTerms)
            ? sec.keyTerms.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
            : [],
        }))
      : [];

    const flashcards: StudyFlashcard[] = Array.isArray(parsed.flashcards)
      ? parsed.flashcards.map((fc, idx) => ({
          id: fc.id?.trim() || `fc-${idx + 1}`,
          question: fc.question?.trim() || '',
          answer: fc.answer?.trim() || '',
          ...(fc.hint?.trim() ? { hint: fc.hint.trim() } : {}),
        }))
      : [];

    return {
      title: parsed.title?.trim() || options.request.title,
      category: (parsed.category || options.request.category || '職安基礎') as KnowledgeCategory,
      overview: parsed.overview?.trim() || '由 AI 依據上傳教材原文結構化整理。',
      comparisonTables,
      diagrams,
      sections,
      flashcards: flashcards.filter((f) => f.question && f.answer),
      mnemonics: Array.isArray(parsed.mnemonics)
        ? parsed.mnemonics.filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
        : [],
      model: response.model || resolvedModel,
    };
  } catch {
    throw new AgentServiceError(502, 'OPENAI_INVALID_OUTPUT', '記憶教材回傳格式不符合 JSON 規範');
  }
}
