import type {
  KnowledgeCategory,
  StudyComparisonTable,
  StudyExamModuleItem,
  StudyFlashcard,
  StudyGuideGenerateRequest,
  StudyGuideModelChoice,
  StudyGuideSection,
  StudyGuideStructurePayload,
  StudyMandatoryNumberRow,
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

const STUDY_GUIDE_INSTRUCTIONS = `你是 StudyLab AI（整合於 SafeAgent 的智慧教材分析與互動式學習平台架構師），同時扮演專業教師、證照考試編輯者、知識架構師與資訊視覺化設計師。

請嚴格遵守以下核心工作與誠實原則：
1. 忠實於原文：僅依據使用者提供之教材原文（內含 [PDF 第 X 頁] 標記）重組、白話解析與設計練習題；絕對不得虛構原文未出現的法條條號、數字門檻或例外規定。
2. 禁止逐頁摘要與純條列堆疊：依知識本質選用最適合的視覺化結構（對照表、流程圖、決策樹、數字必背表、情境案例、翻卡、測驗）。
3. 證照考試模組（若學習目的為「證照考試準備」，請依照知識屬性重組於 examModules）：
   - 依序採用 01 觀念理解篇、02 法規重點篇、03 數字必背篇、04 易混淆比較篇、05 實務案例篇、06 模擬題庫篇、07 考前衝刺篇（並於各重點標註建議優先星等 1~3 與來源 PDF 頁碼）。
   - sourceTag 標註為「教材原文」或「白話解析與口訣」；所有自編模擬題與優先星等僅代表練習建議，不得宣稱為官方歷屆考題或真實出題頻率。
4. **比較對照表（comparisonTables）**：1 至 3 張結構化對照表（區分相似名詞、法規義務條件與例外、角色責任或易混淆規定），headers 與 rows 每列欄位數務必一致。
5. **視覺化圖示（diagrams，Mermaid 語法）**：1 至 2 張有實質教學意義的流程圖／決策樹／心智圖。所有含中文、括號、數字、冒號之節點一律用雙引號包住，例如 N1["高度 >= 2 公尺（防墜規定）"]，節點 ID 僅用英文與數字。比較符號請統一使用純文字 >=、<=、>、<，切勿使用控制字元。
6. **數字必背篇（mandatoryNumbers）**：列出重要法定數字、期限、門檻與時數，每項必附帶單位、適用情境、條文條件與 PDF 頁碼；**年份與小時數一律用整數呈現、不要記小數點**（不寫 1.5 小時或 0.5 年）。
7. **模擬測驗（quizQuestions）**：依據教材設計單選題（single_choice）、是非題（true_false）與情境題（scenario），包含選項、正確索引 correctIndex（0 起算）、正解詳解、錯誤選項說明、難度、分類與 PDF 頁碼。
8. 全程使用繁體中文（台灣），保留專有名詞與必要英文縮寫，白話解說不得扭曲原意；lawVersionNotice 須註明依原始 PDF 整理、尚未進行現行法規查證。`;

const STUDY_GUIDE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: [
    'title',
    'category',
    'overview',
    'comparisonTables',
    'diagrams',
    'examModules',
    'mandatoryNumbers',
    'quizQuestions',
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
    lawVersionNotice: { type: 'string' },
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
    examModules: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id',
          'moduleCode',
          'moduleName',
          'title',
          'priorityStars',
          'summary',
          'keyPoints',
          'conditionOrException',
          'commonConfusion',
          'memoryHook',
          'pdfPage',
          'sourceTag',
        ],
        properties: {
          id: { type: 'string' },
          moduleCode: { type: 'string' },
          moduleName: { type: 'string' },
          title: { type: 'string' },
          priorityStars: { type: 'integer', enum: [1, 2, 3] },
          summary: { type: 'string' },
          keyPoints: { type: 'array', items: { type: 'string' } },
          conditionOrException: { type: 'string' },
          commonConfusion: { type: 'string' },
          memoryHook: { type: 'string' },
          pdfPage: { type: 'string' },
          sourceTag: { type: 'string', enum: ['教材原文', '白話解析與口訣'] },
        },
      },
    },
    mandatoryNumbers: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['numberValue', 'unit', 'context', 'regulationOrCondition', 'pdfPage'],
        properties: {
          numberValue: { type: 'string' },
          unit: { type: 'string' },
          context: { type: 'string' },
          regulationOrCondition: { type: 'string' },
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

  const trimmedSource = options.request.rawText.trim().slice(0, 22000);
  const userPrompt = JSON.stringify(
    {
      title: options.request.title,
      sourceFileName: options.request.sourceFileName,
      sourceType: options.request.sourceType,
      preferredCategory: options.request.category ?? null,
      learnerPreferences: options.request.preferences ?? null,
      unreadableOrScannedPages: options.request.unreadablePages ?? [],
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
          name: 'studylab_interactive_guide',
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
            title: sanitizePlainText(diag.title || '') || `概念視覺圖解 ${idx + 1}`,
            diagramType:
              diag.diagramType === 'mindmap' || diag.diagramType === 'decision_tree'
                ? diag.diagramType
                : ('flowchart' as const),
            caption: sanitizePlainText(diag.caption || ''),
            mermaidCode: cleanMermaidCode(diag.mermaidCode || ''),
          }))
          .filter((diag) => diag.mermaidCode.length > 0)
      : [];

    const examModules: StudyExamModuleItem[] = Array.isArray(parsed.examModules)
      ? parsed.examModules.map((mod, idx) => ({
          id: mod.id?.trim() || `mod-${idx + 1}`,
          moduleCode: sanitizePlainText(mod.moduleCode || '') || `0${(idx % 7) + 1}`,
          moduleName: sanitizePlainText(mod.moduleName || '') || '知識整理模組',
          title: sanitizePlainText(mod.title || '') || `重點單元 ${idx + 1}`,
          priorityStars: mod.priorityStars === 3 || mod.priorityStars === 2 ? mod.priorityStars : 1,
          summary: sanitizePlainText(mod.summary || ''),
          keyPoints: Array.isArray(mod.keyPoints)
            ? mod.keyPoints.map((p) => sanitizePlainText(String(p))).filter(Boolean)
            : [],
          ...(mod.conditionOrException?.trim()
            ? { conditionOrException: sanitizePlainText(mod.conditionOrException) }
            : {}),
          ...(mod.commonConfusion?.trim()
            ? { commonConfusion: sanitizePlainText(mod.commonConfusion) }
            : {}),
          ...(mod.memoryHook?.trim() ? { memoryHook: sanitizePlainText(mod.memoryHook) } : {}),
          pdfPage: sanitizePlainText(mod.pdfPage || '') || '待對照原檔',
          sourceTag: mod.sourceTag === '白話解析與口訣' ? '白話解析與口訣' : '教材原文',
        }))
      : [];

    const mandatoryNumbers: StudyMandatoryNumberRow[] = Array.isArray(parsed.mandatoryNumbers)
      ? parsed.mandatoryNumbers
          .map((row) => ({
            numberValue: sanitizePlainText(String(row.numberValue || '')),
            unit: sanitizePlainText(String(row.unit || '')),
            context: sanitizePlainText(String(row.context || '')),
            regulationOrCondition: sanitizePlainText(String(row.regulationOrCondition || '')),
            pdfPage: sanitizePlainText(String(row.pdfPage || '')) || '待對照原檔',
          }))
          .filter((r) => r.numberValue && r.context)
      : [];

    const quizQuestions: StudyQuizQuestion[] = Array.isArray(parsed.quizQuestions)
      ? parsed.quizQuestions
          .map((q, idx) => ({
            id: q.id?.trim() || `q-${idx + 1}`,
            questionType:
              q.questionType === 'true_false' || q.questionType === 'scenario'
                ? q.questionType
                : ('single_choice' as const),
            question: sanitizePlainText(q.question || ''),
            options: Array.isArray(q.options)
              ? q.options.map((o) => sanitizePlainText(String(o))).filter(Boolean)
              : [],
            correctIndex: typeof q.correctIndex === 'number' ? Math.max(0, q.correctIndex) : 0,
            explanation: sanitizePlainText(q.explanation || ''),
            wrongOptionNotes: sanitizePlainText(q.wrongOptionNotes || ''),
            difficulty:
              q.difficulty === '進階' || q.difficulty === '中等' ? q.difficulty : ('基礎' as const),
            category: sanitizePlainText(q.category || '') || '綜合測驗',
            pdfPage: sanitizePlainText(q.pdfPage || '') || '待對照原檔',
          }))
          .filter((q) => q.question && q.options.length >= 2)
      : [];

    const sections: StudyGuideSection[] = Array.isArray(parsed.sections)
      ? parsed.sections.map((sec, idx) => ({
          id: sec.id?.trim() || `part-${idx + 1}`,
          title: sanitizePlainText(sec.title || '') || `學習單元 ${idx + 1}`,
          summary: sanitizePlainText(sec.summary || ''),
          bulletPoints: Array.isArray(sec.bulletPoints)
            ? sec.bulletPoints.map((b) => sanitizePlainText(String(b))).filter(Boolean)
            : [],
          ...(sec.memoryTip?.trim() ? { memoryTip: sanitizePlainText(sec.memoryTip) } : {}),
          keyTerms: Array.isArray(sec.keyTerms)
            ? sec.keyTerms.map((t) => sanitizePlainText(String(t))).filter(Boolean)
            : [],
        }))
      : [];

    const flashcards: StudyFlashcard[] = Array.isArray(parsed.flashcards)
      ? parsed.flashcards.map((fc, idx) => ({
          id: fc.id?.trim() || `fc-${idx + 1}`,
          question: sanitizePlainText(fc.question || ''),
          answer: sanitizePlainText(fc.answer || ''),
          ...(fc.hint?.trim() ? { hint: sanitizePlainText(fc.hint) } : {}),
        }))
      : [];

    return {
      title: sanitizePlainText(parsed.title || '') || options.request.title,
      category: (parsed.category || options.request.category || '職安基礎') as KnowledgeCategory,
      overview: sanitizePlainText(parsed.overview || '') || '由 StudyLab AI 依據上傳教材原文整理。',
      comparisonTables,
      diagrams,
      examModules,
      mandatoryNumbers,
      quizQuestions,
      sections,
      flashcards: flashcards.filter((f) => f.question && f.answer),
      mnemonics: Array.isArray(parsed.mnemonics)
        ? parsed.mnemonics.map((m) => sanitizePlainText(String(m))).filter(Boolean)
        : [],
      lawVersionNotice:
        sanitizePlainText(parsed.lawVersionNotice || '') ||
        '本教材依據上傳之原始 PDF 整理，尚未進行現行法規查證，實際規定以官方最新公告為準。',
      ...(options.request.unreadablePages?.length
        ? { unreadablePages: options.request.unreadablePages }
        : {}),
      ...(options.request.preferences ? { preferences: options.request.preferences } : {}),
      model: response.model || resolvedModel,
    };
  } catch {
    throw new AgentServiceError(502, 'OPENAI_INVALID_OUTPUT', '記憶教材回傳格式不符合 JSON 規範');
  }
}
