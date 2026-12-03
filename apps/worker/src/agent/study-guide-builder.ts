import type {
  KnowledgeCategory,
  StudyFlashcard,
  StudyGuideGenerateRequest,
  StudyGuideSection,
  StudyGuideStructurePayload,
} from '@safeagent/shared';
import {
  AgentServiceError,
  callResponsesApi,
  DEFAULT_OPENAI_MODEL,
  extractOutputText,
} from './responses-client';

const STUDY_GUIDE_INSTRUCTIONS = `你是 SafeAgent 的職業安全衛生「互動記憶教材整理助手」。
你的任務是將使用者上傳的教材、講義或法規原文，整理成「極易閱讀、重點凸顯且有助記憶」的結構化教材資料。

請嚴格遵守以下規範：
1. 忠實於原文：僅能重組、摘要與提煉使用者提供之原文內容，絕對不得編造原文未出現的法條條號、數字規定或虛構案例。
2. 繁體中文（台灣）：所有文字皆使用流暢清楚的繁體中文。
3. 章節拆解：將長文拆成 2 至 8 個主題清楚的單元（sections），每個單元包含簡短摘要（summary）、條列重點（bulletPoints）、關鍵詞／數字（keyTerms，如法條號、公尺數、時間、縮寫）與記憶提示（memoryTip）。
4. 記憶口訣（mnemonics）：提煉 2 至 5 條真正好背的順口溜、對照口訣或核心背誦公式（若原文無特殊口訣可整理核心數字對照記憶法，無則回傳空陣列）。
5. 記憶閃卡（flashcards）：依據原文重要規定或考點，設計 3 至 8 題「問題 → 解答」主動回憶測驗卡，幫助使用者背誦。`;

const STUDY_GUIDE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'category', 'overview', 'sections', 'flashcards', 'mnemonics'],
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

export async function generateAiStudyGuide(
  options: GenerateStudyGuideOptions,
): Promise<StudyGuideAiResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const resolvedModel = options.model?.trim() || DEFAULT_OPENAI_MODEL;

  const trimmedSource = options.request.rawText.trim().slice(0, 12000);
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
          name: 'safeagent_study_guide',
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
