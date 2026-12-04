import type {
  ExamModuleCode,
  KnowledgeCategory,
  KnowledgeUnitCategory,
  KnowledgeVisualType,
  StudyBackgroundMetadataItem,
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
import {
  AgentServiceError,
  callResponsesApi,
  DEFAULT_OPENAI_MODEL,
  extractOutputText,
} from './responses-client';

const ALLOWED_MODELS: ReadonlySet<StudyGuideModelChoice> = new Set(['gpt-4.1-mini', 'gpt-4.1']);

const STUDY_GUIDE_V2_INSTRUCTIONS = `你是 StudyLab AI V2（整合於 SafeAgent 的證照考試教學架構師與教材設計師），而不是文件摘要器或法規歷史研究員。

請嚴格遵守以下教學重構邏輯：
1. **站在學習者與證照考試角度思考**：優先整理能幫助「理解、比較、記憶、條件判斷與實務應用」的知識，絕對禁止將「制定年份、歷次修正日期、公布及施行年份、沿革時間軸」當成主要學習章節或必背數字！
2. **九大知識分類機制**：
   - 主要教材核心（預設納入 knowledgeUnits）：CORE_CONCEPT、COMPARISON、MEMORIZATION、PROCEDURE、RESPONSIBILITY、EXCEPTION、APPLICATION。
   - 嚴格降級至附錄（納入 backgroundAndMetadata，不得佔用主要單元）：BACKGROUND（歷史沿革、立法經過、政策背景）、METADATA（出版日期、修正日期、文件來源）。
   - 若偏好選項 preserveHistoricalEvolution 為 true，才可視需要酌量保留沿革摘要；預設必須抽離！
3. **三類日期與年份區分鐵則**：
   - 第一類（實質學習價值數字）：職災通報時限（如 8 小時）、高度門檻（如 2 公尺/5 公尺）、在職訓練頻率/時數（如每 3 年至少 3 小時）、暴露濃度（ppm）、人數門檻、年齡、罰鍰 -> 保留完整適用條件、單位與例外，整理至 mandatoryNumbers。
   - 第二類（法律適用價值日期）：新法尚未生效日、新舊法差異、特定條文施行日 -> 註記於 lawVersionNotice 與相關單元 metadata.effectiveDateNotice，提醒版本差異即可，不進數字必背表。
   - 第三類（歷史背景日期）：民國 63 年制定、某年首次公布、某年修正 -> 嚴禁列入 mandatoryNumbers、嚴禁設為章節主標題、嚴禁大量出成考題，一律收進 backgroundAndMetadata。
4. **依知識本質選用視覺化（visualType）**：
   - 名詞定義 -> definition_table / nested_diagram
   - 相似觀念比較 -> comparison_table / mistake_contrast
   - 角色義務 -> responsibility_matrix
   - 適用條件/例外 -> condition_table / decision_tree
   - 作業/通報流程 -> flowchart / decision_tree
   - 實務應用 -> case_study
   - 數字門檻 -> number_table
   禁止為了視覺效果加入無教學意義的圖表，禁止只因為原檔有多個年份就用 timeline！
5. **試作模式（stage === 'prototypes'）與完整模式（stage === 'full'）**：
   - 若 stage 為 "prototypes"，請只產出 **3 個代表性試作單元**（從原文挑選）：
     (1) 1 個「觀念理解／定義或包含關係圖解單元」；
     (2) 1 個「易混淆比較表或實質數字必背單元」；
     (3) 1 個「作業流程圖或條件例外情境判斷單元」。
   - 不得使用無關的 Placeholder，必須依據原文真實內容與 [PDF 第 X 頁] 頁碼製作。
6. **領域誠實原則**：
   - 僅依據提供的 sourceText 整理，不得編造原文沒有的法條或數字；若無歷屆試題佐證，不得宣稱某知識點為歷屆高頻考點。
   - 凡涉及法規版本，於 lawVersionNotice 明確提醒依據原始上傳文件整理，應以最新公告版本為準。
   - Mermaid 語法防錯：節點 ID 僅用英數字，含中文/括號/比較符號之文字一律用雙引號包住，比較符號僅用純文字 >=、<=、>、<。
7. 全程使用繁體中文（台灣），保留必要專有名詞與英文縮寫。`;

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
    'comparisonTables',
    'diagrams',
    'mandatoryNumbers',
    'quizQuestions',
    'backgroundAndMetadata',
    'sections',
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
          memoryTip: { type: 'string' },
          sourcePages: { type: 'array', items: { type: 'integer' } },
          sourceReferences: { type: 'array', items: { type: 'string' } },
          effectiveDateNotice: { type: 'string' },
        },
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
  return sanitizePlainText(raw)
    .replace(/^```mermaid\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
}

interface RawAiKnowledgeUnit {
  id?: string;
  title?: string;
  category?: KnowledgeUnitCategory;
  secondaryTags?: KnowledgeUnitCategory[];
  examModule?: ExamModuleCode;
  learningPriority?: number;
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
      instructions: STUDY_GUIDE_V2_INSTRUCTIONS,
      input: userPrompt,
      text: {
        format: {
          type: 'json_schema',
          name: 'studylab_v2_study_guide',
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
          coreConcept: sanitizePlainText(rawUnit.coreConcept || ''),
          explanation: sanitizePlainText(rawUnit.explanation || ''),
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

    const qualityReport: StudyQualityReport = {
      passed: knowledgeUnits.length > 0 && quizQuestions.length > 0,
      checkedAt: new Date().toISOString(),
      checks: [
        {
          id: 'ai-core-concepts',
          label: '核心觀念與教學結構完整',
          passed: knowledgeUnits.length > 0,
          detail: `共生成 ${knowledgeUnits.length} 個主題單元。`,
        },
        {
          id: 'ai-history-filtered',
          label: '歷史年份已抽離數字必背表與主章節',
          passed: true,
          detail: `已抽離 ${backgroundAndMetadata.length} 筆沿革/背景項目，保留 ${mandatoryNumbers.length} 筆實質考試門檻數字。`,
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
      overview: parsed.overview?.trim() || '由 StudyLab AI V2 依據學習價值與知識分類整理。',
      generationStage: stage,
      knowledgeUnits,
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
