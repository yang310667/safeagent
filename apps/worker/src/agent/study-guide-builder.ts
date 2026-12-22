import type {
  ExamModuleCode,
  KnowledgeCategory,
  KnowledgeProcessingDecision,
  KnowledgeUnitCategory,
  KnowledgeVisualType,
  StudyBackgroundMetadataItem,
  StudyChapterQuickReview,
  StudyComparisonTable,
  StudyFlashcard,
  StudyGuideGenerateRequest,
  StudyGuideModelChoice,
  StudyGuideSection,
  StudyGuideStructurePayload,
  StudyKnowledgeUnit,
  StudyMandatoryNumberRow,
  StudyQualityReport,
  StudyQuizQuestion,
  StudyVisualDiagram,
} from '@safeagent/shared';
import { normalizeMermaidCode, validateMermaidSyntaxStructure } from '@safeagent/shared';
import {
  AgentServiceError,
  callResponsesApi,
  DEFAULT_OPENAI_MODEL,
  extractOutputText,
} from './responses-client';

const ALLOWED_MODELS: ReadonlySet<StudyGuideModelChoice> = new Set(['gpt-4.1-mini', 'gpt-4.1']);

const STUDY_GUIDE_V4_INSTRUCTIONS = `你是 StudyLab AI V4（整合於 SafeAgent 的知識分析與教材精簡教學架構師），不是電子課本排版機或 PDF 原文搬運工。

請嚴格遵守「完整分析，不代表完整呈現」的核心原則：
1. **逐段知識分析與處理決策（Section 3）**：
   先閱讀全部 sourceText，將重複投影片、相同概念、分散訓期或通報條件主動跨頁合併（MERGE），冗長官樣文字精簡為白話（SIMPLIFY），條件與流程圖表化（VISUALIZE），原文與立法沿革降級至附錄（REFERENCE），無意義佔位刪除（OMIT），絕不可把 PDF 段落全文複製進第一層！
2. **三層式閱讀精簡結構（Section 4–5）**：
   每個知識單元必須包含：
   - **oneLineSummary**：一句話重點（建議 15～40 個中文字，精準直指核心）。
   - **plainExplanation**：白話解釋（1～3 句，初學者一看就懂，禁止長篇大論）。
   - **keyTakeaways**：2～5 個簡短核心重點。
   - **mustMemorize**：需要記憶的實質法定數字／門檻／期限（須附單位與適用前提，如「死亡或 >=1 人住院職災：8 小時內通報」）。
   - **conditions** 與 **exceptions**：適用條件與但書例外不得因精簡而遺漏！
   - **detailedExplanation**（第二層深入）與 **originalText**（第三層原始條文簡要摘錄，供預設收合）。
   - **processingDecision** 與 **processingReason**：標註該單元的處理理由。
3. **跨頁合併與圖表適配（Section 6–7）**：
   若三段文字能用一張比較表／權責矩陣／流程圖講清楚，就必須合併成圖表（不要留下三段長文）；若一句話就能說清則不硬塞圖表。
4. **三類日期與年份處理鐵則**：
   - 歷史制定與歷次修正年份嚴禁放入 mandatoryNumbers 或主學習單元，必須收進 backgroundAndMetadata；新法尚未生效日／施行日保留於適用提醒。
5. **每章 30 秒快速複習（chapterQuickReview，Section 9）**：
   產出「本章一句話總結」、「3～5 必懂觀念」、「易混淆差異」與「30 秒速刷筆記」，不可把整章正文複製過來。
6. **試作模式（stage === 'prototypes'）**：
   若 stage 為 "prototypes"，僅挑選實質核心章節產出 **3 個代表單元**（觀念圖解＋比較/數字＋流程/情境）供使用者確認精簡深度。
7. 全程使用繁體中文（台灣），不得編造原文未載之法條、數字或歷屆考頻；Mermaid v12.4.1 嚴格規範：節點 ID 統一使用英數字（如 N1、N2，不可用中文或空白或保留字 end），所有含中文、括號、數字、>= 或特殊符號之節點標籤與邊標籤一律以雙引號包住（如 N1["主題：保護（含例外）"] -->|"符合條件"| N2["處置"]），每行僅放一條連線並使用標準換行，禁止字面 \\n、單箭頭 -> 或 Unicode 箭頭 →，內部引號一律改全形 ＂。`;

const DECISION_ENUM: KnowledgeProcessingDecision[] = [
  'KEEP',
  'SIMPLIFY',
  'MERGE',
  'VISUALIZE',
  'REFERENCE',
  'OMIT',
];

const CATEGORY_ENUM: KnowledgeUnitCategory[] = [
  'CORE_CONCEPT',
  'COMPARISON',
  'MEMORIZATION',
  'PROCEDURE',
  'RESPONSIBILITY',
  'EXCEPTION',
  'APPLICATION',
  'BACKGROUND',
  'METADATA',
];

const VISUAL_TYPE_ENUM: KnowledgeVisualType[] = [
  'definition_table',
  'nested_diagram',
  'tree_diagram',
  'comparison_table',
  'responsibility_matrix',
  'condition_table',
  'flowchart',
  'decision_tree',
  'cause_effect',
  'number_table',
  'case_study',
  'mistake_contrast',
  'flashcard',
  'timeline',
];

const MODULE_ENUM: ExamModuleCode[] = [
  'A_CONCEPT',
  'B_REGULATION',
  'C_NUMBERS',
  'D_CONFUSION',
  'E_PROCEDURE_CASE',
  'F_QUIZ',
  'G_CRAM',
  'H_APPENDIX',
];

const STUDY_GUIDE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: [
    'title',
    'category',
    'overview',
    'knowledgeUnits',
    'chapterQuickReview',
    'comparisonTables',
    'diagrams',
    'mandatoryNumbers',
    'quizQuestions',
    'backgroundAndMetadata',
    'flashcards',
    'mnemonics',
    'lawVersionNotice',
  ],
  properties: {
    title: { type: 'string' },
    category: {
      type: 'string',
      enum: [
        '職安基礎',
        '職業安全衛生法規',
        '勞動法令',
        '危害辨識',
        '風險評估',
        '製程安全',
        '半導體安全',
        '機械安全',
        '電氣安全',
        '高處作業',
        '化學品安全',
        '智慧工安',
        '無人機作業',
      ],
    },
    overview: { type: 'string' },
    knowledgeUnits: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id',
          'title',
          'category',
          'secondaryTags',
          'examModule',
          'learningPriority',
          'oneLineSummary',
          'plainExplanation',
          'keyTakeaways',
          'mustMemorize',
          'coreConcept',
          'explanation',
          'definitions',
          'conditions',
          'exceptions',
          'visualType',
          'tableTitle',
          'tableHeaders',
          'tableRows',
          'tableTakeaway',
          'mermaidCode',
          'diagramCaption',
          'commonMistakes',
          'examples',
          'detailedExplanation',
          'originalText',
          'processingDecision',
          'processingReason',
          'memoryTip',
          'sourcePages',
          'sourceReferences',
          'effectiveDateNotice',
        ],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          category: { type: 'string', enum: CATEGORY_ENUM },
          secondaryTags: { type: 'array', items: { type: 'string', enum: CATEGORY_ENUM } },
          examModule: { type: 'string', enum: MODULE_ENUM },
          learningPriority: { type: 'integer', enum: [1, 2, 3] },
          oneLineSummary: { type: 'string' },
          plainExplanation: { type: 'string' },
          keyTakeaways: { type: 'array', items: { type: 'string' } },
          mustMemorize: { type: 'array', items: { type: 'string' } },
          coreConcept: { type: 'string' },
          explanation: { type: 'string' },
          definitions: { type: 'array', items: { type: 'string' } },
          conditions: { type: 'array', items: { type: 'string' } },
          exceptions: { type: 'array', items: { type: 'string' } },
          visualType: { type: 'string', enum: VISUAL_TYPE_ENUM },
          tableTitle: { type: 'string' },
          tableHeaders: { type: 'array', items: { type: 'string' } },
          tableRows: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
          tableTakeaway: { type: 'string' },
          mermaidCode: { type: 'string' },
          diagramCaption: { type: 'string' },
          commonMistakes: { type: 'array', items: { type: 'string' } },
          examples: { type: 'array', items: { type: 'string' } },
          detailedExplanation: { type: 'string' },
          originalText: { type: 'string' },
          processingDecision: { type: 'string', enum: DECISION_ENUM },
          processingReason: { type: 'string' },
          memoryTip: { type: 'string' },
          sourcePages: { type: 'array', items: { type: 'integer' } },
          sourceReferences: { type: 'array', items: { type: 'string' } },
          effectiveDateNotice: { type: 'string' },
        },
      },
    },
    chapterQuickReview: {
      type: 'object',
      additionalProperties: false,
      required: [
        'chapterSummaryOneLine',
        'mustUnderstandConcepts',
        'commonConfusions',
        'thirtySecondCramNotes',
      ],
      properties: {
        chapterSummaryOneLine: { type: 'string' },
        mustUnderstandConcepts: { type: 'array', items: { type: 'string' } },
        commonConfusions: { type: 'array', items: { type: 'string' } },
        thirtySecondCramNotes: { type: 'array', items: { type: 'string' } },
      },
    },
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
          rows: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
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
          diagramType: { type: 'string', enum: ['flowchart', 'mindmap', 'decision_tree'] },
          caption: { type: 'string' },
          mermaidCode: { type: 'string' },
        },
      },
    },
    mandatoryNumbers: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['numberValue', 'unit', 'context', 'regulationOrCondition', 'exceptionNote', 'pdfPage'],
        properties: {
          numberValue: { type: 'string' },
          unit: { type: 'string' },
          context: { type: 'string' },
          regulationOrCondition: { type: 'string' },
          exceptionNote: { type: 'string' },
          pdfPage: { type: 'string' },
        },
      },
    },
    quizQuestions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id',
          'questionType',
          'question',
          'options',
          'correctIndex',
          'explanation',
          'wrongOptionNotes',
          'difficulty',
          'category',
          'pdfPage',
        ],
        properties: {
          id: { type: 'string' },
          questionType: { type: 'string', enum: ['single_choice', 'true_false', 'scenario'] },
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          correctIndex: { type: 'integer' },
          explanation: { type: 'string' },
          wrongOptionNotes: { type: 'string' },
          difficulty: { type: 'string', enum: ['基礎', '中等', '進階'] },
          category: { type: 'string' },
          pdfPage: { type: 'string' },
        },
      },
    },
    backgroundAndMetadata: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'classification', 'dateType', 'content', 'sourcePages'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          classification: { type: 'string', enum: ['BACKGROUND', 'METADATA'] },
          dateType: {
            type: 'string',
            enum: ['substantive_exam_number', 'legal_applicability_date', 'historical_background_date'],
          },
          content: { type: 'string' },
          sourcePages: { type: 'array', items: { type: 'integer' } },
        },
      },
    },
    mnemonics: { type: 'array', items: { type: 'string' } },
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
    lawVersionNotice: { type: 'string' },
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
  return normalizeMermaidCode(sanitizePlainText(raw));
}

interface RawAiKnowledgeUnit {
  id?: string;
  title?: string;
  category?: KnowledgeUnitCategory;
  secondaryTags?: KnowledgeUnitCategory[];
  examModule?: ExamModuleCode;
  learningPriority?: number;
  oneLineSummary?: string;
  plainExplanation?: string;
  keyTakeaways?: string[];
  mustMemorize?: string[];
  coreConcept?: string;
  explanation?: string;
  definitions?: string[];
  conditions?: string[];
  exceptions?: string[];
  visualType?: KnowledgeVisualType;
  tableTitle?: string;
  tableHeaders?: string[];
  tableRows?: string[][];
  tableTakeaway?: string;
  mermaidCode?: string;
  diagramCaption?: string;
  commonMistakes?: string[];
  examples?: string[];
  detailedExplanation?: string;
  originalText?: string;
  processingDecision?: KnowledgeProcessingDecision;
  processingReason?: string;
  memoryTip?: string;
  sourcePages?: number[];
  sourceReferences?: string[];
  effectiveDateNotice?: string;
}

function isHistoricalNumberLeak(num: StudyMandatoryNumberRow): boolean {
  const combined = `${num.numberValue} ${num.unit} ${num.context}`;
  return (
    /^(?:19|20)\d{2}$/.test(num.numberValue.trim()) ||
    (/(?:制定|修正|公布|沿革|發布於|初版)/.test(combined) &&
      !/(?:每年|每\d+年|在職|通報|小時|公尺|ppm|護欄|罰鍰)/.test(combined))
  );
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

  const trimmedSource = options.request.rawText.trim().slice(0, 24000);
  const stage = options.request.stage ?? 'full';
  const userPrompt = JSON.stringify(
    {
      title: options.request.title,
      sourceFileName: options.request.sourceFileName,
      sourceType: options.request.sourceType,
      stage,
      preferredCategory: options.request.category ?? null,
      preferences: options.request.preferences ?? null,
      unreadablePages: options.request.unreadablePages ?? [],
      sourceText: trimmedSource,
    },
    null,
    2,
  );

  const response = await callResponsesApi(
    options.apiKey,
    {
      model: resolvedModel,
      instructions: STUDY_GUIDE_V4_INSTRUCTIONS,
      input: userPrompt,
      text: {
        format: {
          type: 'json_schema',
          name: 'studylab_v4_study_guide',
          strict: true,
          schema: STUDY_GUIDE_SCHEMA,
        },
      },
    },
    fetchImpl,
    55000,
  );

  const rawOutput = extractOutputText(response);
  if (!rawOutput.trim()) {
    throw new AgentServiceError(502, 'OPENAI_EMPTY_RESPONSE', 'OpenAI API 未回傳有效記憶教材內容');
  }

  try {
    const parsed = JSON.parse(rawOutput) as Partial<StudyGuideStructurePayload> & {
      knowledgeUnits?: RawAiKnowledgeUnit[];
    };

    const backgroundAndMetadata: StudyBackgroundMetadataItem[] = Array.isArray(parsed.backgroundAndMetadata)
      ? parsed.backgroundAndMetadata.map((item, idx) => ({
          id: item.id?.trim() || `bg-${idx + 1}`,
          title: sanitizePlainText(item.title || '') || `背景與版本資訊 ${idx + 1}`,
          classification: item.classification === 'METADATA' ? 'METADATA' : 'BACKGROUND',
          dateType: item.dateType || 'historical_background_date',
          content: sanitizePlainText(item.content || ''),
          sourcePages: Array.isArray(item.sourcePages) ? item.sourcePages : [],
        }))
      : [];

    const knowledgeUnits: StudyKnowledgeUnit[] = [];
    if (Array.isArray(parsed.knowledgeUnits)) {
      for (let idx = 0; idx < parsed.knowledgeUnits.length; idx++) {
        const rawUnit = parsed.knowledgeUnits[idx];
        const cat = CATEGORY_ENUM.includes(rawUnit.category as KnowledgeUnitCategory)
          ? (rawUnit.category as KnowledgeUnitCategory)
          : 'CORE_CONCEPT';

        // Safety gate: never keep BACKGROUND/METADATA inside primary knowledgeUnits unless user explicitly requested it
        if (
          (cat === 'BACKGROUND' || cat === 'METADATA') &&
          !options.request.preferences?.preserveHistoricalEvolution
        ) {
          backgroundAndMetadata.push({
            id: rawUnit.id?.trim() || `bg-moved-${idx + 1}`,
            title: sanitizePlainText(rawUnit.title || '') || '歷史沿革與版本資訊',
            classification: cat,
            dateType: 'historical_background_date',
            content: sanitizePlainText(rawUnit.explanation || rawUnit.coreConcept || ''),
            sourcePages: Array.isArray(rawUnit.sourcePages) ? rawUnit.sourcePages : [],
          });
          continue;
        }

        const tableHeaders = Array.isArray(rawUnit.tableHeaders)
          ? rawUnit.tableHeaders.map((h) => sanitizePlainText(h))
          : [];
        const tableRows = Array.isArray(rawUnit.tableRows)
          ? rawUnit.tableRows.map((r) => (Array.isArray(r) ? r.map((c) => sanitizePlainText(c)) : []))
          : [];
        const cleanedMermaid = rawUnit.mermaidCode ? cleanMermaidCode(rawUnit.mermaidCode) : '';

        knowledgeUnits.push({
          id: rawUnit.id?.trim() || `unit-${knowledgeUnits.length + 1}`,
          title: sanitizePlainText(rawUnit.title || '') || `知識單元 ${knowledgeUnits.length + 1}`,
          category: cat,
          secondaryTags: Array.isArray(rawUnit.secondaryTags) ? rawUnit.secondaryTags : [],
          examModule: MODULE_ENUM.includes(rawUnit.examModule as ExamModuleCode)
            ? (rawUnit.examModule as ExamModuleCode)
            : 'A_CONCEPT',
          learningPriority:
            rawUnit.learningPriority === 1 || rawUnit.learningPriority === 2 || rawUnit.learningPriority === 3
              ? rawUnit.learningPriority
              : 3,
          oneLineSummary: sanitizePlainText(rawUnit.oneLineSummary || rawUnit.coreConcept || ''),
          plainExplanation: sanitizePlainText(rawUnit.plainExplanation || rawUnit.explanation || ''),
          keyTakeaways: Array.isArray(rawUnit.keyTakeaways)
            ? rawUnit.keyTakeaways.map(sanitizePlainText).filter(Boolean)
            : [],
          mustMemorize: Array.isArray(rawUnit.mustMemorize)
            ? rawUnit.mustMemorize.map(sanitizePlainText).filter(Boolean)
            : [],
          ...(tableHeaders.length > 0 && tableRows.length > 0
            ? {
                comparisonData: {
                  title: sanitizePlainText(rawUnit.tableTitle || '') || '重點對照表',
                  headers: tableHeaders,
                  rows: tableRows,
                  ...(rawUnit.tableTakeaway ? { takeaway: sanitizePlainText(rawUnit.tableTakeaway) } : {}),
                },
              }
            : {}),
          coreConcept: sanitizePlainText(rawUnit.oneLineSummary || rawUnit.coreConcept || ''),
          explanation: sanitizePlainText(rawUnit.plainExplanation || rawUnit.explanation || ''),
          ...(Array.isArray(rawUnit.definitions) && rawUnit.definitions.length > 0
            ? { definitions: rawUnit.definitions.map(sanitizePlainText) }
            : {}),
          conditions: Array.isArray(rawUnit.conditions) ? rawUnit.conditions.map(sanitizePlainText).filter(Boolean) : [],
          exceptions: Array.isArray(rawUnit.exceptions) ? rawUnit.exceptions.map(sanitizePlainText).filter(Boolean) : [],
          visualType: VISUAL_TYPE_ENUM.includes(rawUnit.visualType as KnowledgeVisualType)
            ? (rawUnit.visualType as KnowledgeVisualType)
            : 'definition_table',
          visualData: {
            ...(rawUnit.diagramCaption ? { caption: sanitizePlainText(rawUnit.diagramCaption) } : {}),
            ...(cleanedMermaid ? { mermaidCode: cleanedMermaid } : {}),
            ...(tableHeaders.length > 0 && tableRows.length > 0
              ? {
                  table: {
                    title: sanitizePlainText(rawUnit.tableTitle || '') || '重點對照表',
                    headers: tableHeaders,
                    rows: tableRows,
                    ...(rawUnit.tableTakeaway ? { takeaway: sanitizePlainText(rawUnit.tableTakeaway) } : {}),
                  },
                }
              : {}),
          },
          commonMistakes: Array.isArray(rawUnit.commonMistakes)
            ? rawUnit.commonMistakes.map(sanitizePlainText).filter(Boolean)
            : [],
          examples: Array.isArray(rawUnit.examples) ? rawUnit.examples.map(sanitizePlainText).filter(Boolean) : [],
          ...(rawUnit.detailedExplanation?.trim()
            ? { detailedExplanation: sanitizePlainText(rawUnit.detailedExplanation) }
            : {}),
          ...(rawUnit.originalText?.trim()
            ? { originalText: sanitizePlainText(rawUnit.originalText) }
            : {}),
          processingDecision:
            rawUnit.processingDecision && DECISION_ENUM.includes(rawUnit.processingDecision)
              ? rawUnit.processingDecision
              : 'SIMPLIFY',
          ...(rawUnit.processingReason?.trim()
            ? { processingReason: sanitizePlainText(rawUnit.processingReason) }
            : {}),
          ...(rawUnit.memoryTip?.trim() ? { memoryTip: sanitizePlainText(rawUnit.memoryTip) } : {}),
          sourcePages: Array.isArray(rawUnit.sourcePages) ? rawUnit.sourcePages : [],
          sourceReferences: Array.isArray(rawUnit.sourceReferences)
            ? rawUnit.sourceReferences.map(sanitizePlainText).filter(Boolean)
            : [],
          ...(rawUnit.effectiveDateNotice?.trim()
            ? { metadata: { effectiveDateNotice: sanitizePlainText(rawUnit.effectiveDateNotice) } }
            : {}),
        });
      }
    }

    const comparisonTables: StudyComparisonTable[] = Array.isArray(parsed.comparisonTables)
      ? parsed.comparisonTables
          .map((tbl, idx) => ({
            id: tbl.id?.trim() || `tbl-${idx + 1}`,
            title: sanitizePlainText(tbl.title || '') || `重點比較表 ${idx + 1}`,
            headers: Array.isArray(tbl.headers) ? tbl.headers.map((h) => sanitizePlainText(String(h))) : [],
            rows: Array.isArray(tbl.rows)
              ? tbl.rows.map((r) => (Array.isArray(r) ? r.map((c) => sanitizePlainText(String(c))) : []))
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

    // Filter any accidentally-included historical enactment/amendment dates out of mandatoryNumbers
    const mandatoryNumbers: StudyMandatoryNumberRow[] = Array.isArray(parsed.mandatoryNumbers)
      ? parsed.mandatoryNumbers
          .map((n) => ({
            numberValue: sanitizePlainText(n.numberValue || ''),
            unit: sanitizePlainText(n.unit || ''),
            context: sanitizePlainText(n.context || ''),
            regulationOrCondition: sanitizePlainText(n.regulationOrCondition || ''),
            ...(n.exceptionNote?.trim() ? { exceptionNote: sanitizePlainText(n.exceptionNote) } : {}),
            pdfPage: sanitizePlainText(n.pdfPage || '原檔'),
          }))
          .filter((n) => n.numberValue.length > 0 && !isHistoricalNumberLeak(n))
      : [];

    const quizQuestions: StudyQuizQuestion[] = Array.isArray(parsed.quizQuestions)
      ? parsed.quizQuestions
          .map((q, idx) => ({
            id: q.id?.trim() || `ai-quiz-${idx + 1}`,
            questionType:
              q.questionType === 'true_false' || q.questionType === 'scenario'
                ? q.questionType
                : ('single_choice' as const),
            question: sanitizePlainText(q.question || ''),
            options: Array.isArray(q.options) ? q.options.map(sanitizePlainText).filter(Boolean) : [],
            correctIndex: typeof q.correctIndex === 'number' ? q.correctIndex : 0,
            explanation: sanitizePlainText(q.explanation || ''),
            wrongOptionNotes: sanitizePlainText(q.wrongOptionNotes || ''),
            difficulty:
              q.difficulty === '基礎' || q.difficulty === '進階' ? q.difficulty : ('中等' as const),
            category: sanitizePlainText(q.category || '觀念理解'),
            pdfPage: sanitizePlainText(q.pdfPage || '原檔'),
          }))
          .filter((q) => q.question && q.options.length >= 2)
      : [];

    const sections: StudyGuideSection[] =
      Array.isArray(parsed.sections) && parsed.sections.length > 0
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
        : knowledgeUnits.map((u) => ({
            id: u.id,
            title: u.title,
            summary: u.coreConcept,
            bulletPoints: [...u.conditions, ...u.exceptions].slice(0, 6),
            ...(u.memoryTip ? { memoryTip: u.memoryTip } : {}),
            keyTerms: u.sourceReferences.slice(0, 4),
          }));

    const flashcards: StudyFlashcard[] = Array.isArray(parsed.flashcards)
      ? parsed.flashcards
          .map((fc, idx) => ({
            id: fc.id?.trim() || `fc-${idx + 1}`,
            question: fc.question?.trim() || '',
            answer: fc.answer?.trim() || '',
            ...(fc.hint?.trim() ? { hint: fc.hint.trim() } : {}),
          }))
          .filter((f) => f.question && f.answer)
      : [];

    const lawVersionNotice =
      sanitizePlainText(parsed.lawVersionNotice || '') ||
      '本教材係依據提供之原始文件整理，實際法規適用與考試指定版本仍請以全國法規資料庫與最新公告為準。';

    const rawQuick = (parsed.chapterQuickReview ?? {}) as Partial<StudyChapterQuickReview>;
    const chapterQuickReview: StudyChapterQuickReview = {
      chapterSummaryOneLine:
        sanitizePlainText(rawQuick.chapterSummaryOneLine || '') ||
        knowledgeUnits[0]?.oneLineSummary ||
        sanitizePlainText(parsed.overview || ''),
      mustUnderstandConcepts: Array.isArray(rawQuick.mustUnderstandConcepts)
        ? rawQuick.mustUnderstandConcepts.map(sanitizePlainText).filter(Boolean)
        : knowledgeUnits.slice(0, 4).map((u) => u.oneLineSummary || u.coreConcept),
      mustMemorizeNumbers: mandatoryNumbers,
      commonConfusions: Array.isArray(rawQuick.commonConfusions)
        ? rawQuick.commonConfusions.map(sanitizePlainText).filter(Boolean)
        : Array.from(new Set(knowledgeUnits.flatMap((u) => u.commonMistakes))).slice(0, 4),
      thirtySecondCramNotes: Array.isArray(rawQuick.thirtySecondCramNotes)
        ? rawQuick.thirtySecondCramNotes.map(sanitizePlainText).filter(Boolean)
        : knowledgeUnits.slice(0, 5).map((u, idx) => `${idx + 1}. ${u.oneLineSummary || u.coreConcept}`),
    };

    const allDiagramCodes = [
      ...diagrams.map((d) => ({ title: d.title, code: d.mermaidCode })),
      ...knowledgeUnits
        .filter((u) => Boolean(u.visualData?.mermaidCode))
        .map((u) => ({ title: u.title, code: u.visualData!.mermaidCode! })),
    ];
    const invalidDiagrams = allDiagramCodes
      .map((item) => ({ title: item.title, res: validateMermaidSyntaxStructure(item.code) }))
      .filter((item) => !item.res.valid);

    const qualityReport: StudyQualityReport = {
      passed: knowledgeUnits.length > 0 && quizQuestions.length > 0 && invalidDiagrams.length === 0,
      checkedAt: new Date().toISOString(),
      checks: [
        {
          id: 'ai-core-concepts',
          label: 'V4 三層精簡結構與核心觀念完整',
          passed: knowledgeUnits.length > 0 && knowledgeUnits.every((u) => Boolean(u.oneLineSummary || u.coreConcept)),
          detail: `共生成 ${knowledgeUnits.length} 個精簡主題單元。`,
        },
        {
          id: 'ai-history-filtered',
          label: '歷史年份與原文參考已收合至第三層附錄',
          passed: true,
          detail: `已抽離 ${backgroundAndMetadata.length} 筆沿革/背景項目，保留 ${mandatoryNumbers.length} 筆實質考試門檻數字。`,
        },
        {
          id: 'ai-mermaid-valid',
          label: 'Mermaid 圖表語法結構驗證通過',
          passed: invalidDiagrams.length === 0,
          detail:
            invalidDiagrams.length === 0
              ? `共檢查 ${allDiagramCodes.length} 張 Mermaid 圖表均符合英數節點 ID 與雙引號規範。`
              : `發現 ${invalidDiagrams.length} 張圖表語法待修正：${invalidDiagrams[0].title}（${invalidDiagrams[0].res.errors[0]}）`,
        },
        {
          id: 'ai-quiz-present',
          label: '包含互動練習測驗與版本提醒',
          passed: quizQuestions.length > 0 && Boolean(lawVersionNotice),
          detail: `共 ${quizQuestions.length} 題練習題。`,
        },
      ],
    };

    return {
      title: parsed.title?.trim() || options.request.title,
      category: (parsed.category || options.request.category || '職安基礎') as KnowledgeCategory,
      overview: parsed.overview?.trim() || '由 StudyLab AI V4 依據知識分析與精簡原則整理。',
      generationStage: stage,
      knowledgeUnits,
      chapterQuickReview,
      comparisonTables,
      diagrams,
      mandatoryNumbers,
      quizQuestions,
      backgroundAndMetadata,
      qualityReport,
      sections,
      flashcards,
      mnemonics: Array.isArray(parsed.mnemonics)
        ? parsed.mnemonics.filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
        : [],
      lawVersionNotice,
      ...(options.request.unreadablePages?.length ? { unreadablePages: options.request.unreadablePages } : {}),
      ...(options.request.preferences ? { preferences: options.request.preferences } : {}),
      model: response.model || resolvedModel,
    };
  } catch {
    throw new AgentServiceError(502, 'OPENAI_INVALID_OUTPUT', 'StudyLab V2 教材回傳格式不符合 JSON 規範');
  }
}
