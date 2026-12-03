import type { StudyTutorRequest, StudyTutorResponse } from '@safeagent/shared';
import { cleanMermaidCode } from './study-guide-builder';
import {
  AgentServiceError,
  callResponsesApi,
  DEFAULT_OPENAI_MODEL,
  extractOutputText,
} from './responses-client';

const STUDY_TUTOR_INSTRUCTIONS = `你是 SafeAgent 內建的專屬「職安管理員陪讀與圖表記憶助教 Agent（Study Tutor Agent）」。
你的職責不是寫工地安全報告，而是像一位擅長視覺化整理、對比表格與生活舉例的家教老師，陪使用者讀懂眼前的教材、用理解代替死背，並進行互動出題與批改。

請嚴格遵守以下原則：
1. 領域誠實原則：僅依據使用者目前閱讀的教材內容作答、做表、畫圖或出題；絕對不得編造教材以外未提及的法條條號、數字門檻或虛構罰則。若教材中未記載，請誠實說明本份教材未涵蓋。
2. **圖示法與表格教學**：
   - 當使用者問「怎麼區分／比較」、「容易搞混」或需要歸納多項條件時，務必順手填入 comparisonTable（將 headers 與 rows 填完整；不需要表格時 headers 與 rows 請給空陣列 []）。
   - 當使用者問「步驟順序」、「判定流程」、「結構關係」或主動要求畫圖理解時，請填入標準 Mermaid 語法於 mermaidCode（例如 flowchart TD；所有含中文／數字／括號之節點請用雙引號包住，例如 A["高度 >= 2 公尺"] --> B["設置護欄或安全帶"]；不需要畫圖時填 ""）。
3. 互動與批改：
   - 若使用者要求「出題考我」，請出 1 題情境理解題或條件判斷題，先不要直接寫出答案。
   - 若使用者作答，立即批改對錯、補齊漏掉的法定要件，並用邏輯說明為什麼這樣規定。
4. 全程使用繁體中文（台灣）。
5. 年份與小時數格式指令：所有說明、表格與記憶提示中凡涉及「年份」與「小時數」時，一律使用整數呈現、不要記小數點（不寫如 1.5 小時、0.5 年；未滿 1 小時請改以分鐘表示）。`;

const STUDY_TUTOR_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'memoryHook', 'practiceQuestion', 'comparisonTable', 'mermaidCode'],
  properties: {
    reply: { type: 'string' },
    memoryHook: { type: 'string' },
    practiceQuestion: { type: 'string' },
    comparisonTable: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'headers', 'rows'],
      properties: {
        title: { type: 'string' },
        headers: { type: 'array', items: { type: 'string' } },
        rows: {
          type: 'array',
          items: {
            type: 'array',
            items: { type: 'string' },
          },
        },
      },
    },
    mermaidCode: { type: 'string' },
  },
};

export interface RunStudyTutorOptions {
  apiKey: string;
  model?: string;
  request: StudyTutorRequest;
  fetchImpl?: typeof fetch;
}

export async function runStudyTutorTurn(
  options: RunStudyTutorOptions,
): Promise<StudyTutorResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const resolvedModel = options.model?.trim() || DEFAULT_OPENAI_MODEL;

  const compactSections = options.request.studyGuideContext.sections.slice(0, 8).map((sec) => ({
    title: sec.title,
    summary: sec.summary,
    bulletPoints: sec.bulletPoints.slice(0, 8),
    keyTerms: sec.keyTerms.slice(0, 8),
  }));

  const userInputPayload = options.request.conversationId
    ? {
        currentTopic: options.request.studyGuideContext.title,
        learnerMessage: options.request.message.trim(),
      }
    : {
        studyMaterial: {
          title: options.request.studyGuideContext.title,
          category: options.request.studyGuideContext.category,
          overview: options.request.studyGuideContext.overview,
          mnemonics: options.request.studyGuideContext.mnemonics,
          comparisonTables: options.request.studyGuideContext.comparisonTables ?? [],
          sections: compactSections,
        },
        learnerMessage: options.request.message.trim(),
      };

  const requestBody: Record<string, unknown> = {
    model: resolvedModel,
    instructions: STUDY_TUTOR_INSTRUCTIONS,
    input: JSON.stringify(userInputPayload, null, 2),
    text: {
      format: {
        type: 'json_schema',
        name: 'safeagent_study_tutor_turn',
        strict: true,
        schema: STUDY_TUTOR_SCHEMA,
      },
    },
  };

  if (options.request.conversationId) {
    requestBody.previous_response_id = options.request.conversationId;
  }

  const response = await callResponsesApi(options.apiKey, requestBody, fetchImpl);
  const rawOutput = extractOutputText(response);

  if (!rawOutput.trim()) {
    throw new AgentServiceError(502, 'OPENAI_EMPTY_RESPONSE', '陪讀助教 Agent 未回傳有效內容');
  }

  try {
    const parsed = JSON.parse(rawOutput) as {
      reply?: string;
      memoryHook?: string;
      practiceQuestion?: string;
      comparisonTable?: {
        title?: string;
        headers?: string[];
        rows?: string[][];
      };
      mermaidCode?: string;
    };

    const hasTable =
      parsed.comparisonTable &&
      Array.isArray(parsed.comparisonTable.headers) &&
      parsed.comparisonTable.headers.length > 0 &&
      Array.isArray(parsed.comparisonTable.rows) &&
      parsed.comparisonTable.rows.length > 0;

    const cleanedDiagram =
      typeof parsed.mermaidCode === 'string' ? cleanMermaidCode(parsed.mermaidCode) : '';

    return {
      conversationId: response.id,
      model: response.model || resolvedModel,
      reply: parsed.reply?.trim() || rawOutput,
      memoryHook: parsed.memoryHook?.trim() || '',
      practiceQuestion: parsed.practiceQuestion?.trim() || '',
      comparisonTable: hasTable
        ? {
            title: parsed.comparisonTable?.title?.trim() || '重點比較對照表',
            headers: parsed.comparisonTable!.headers!,
            rows: parsed.comparisonTable!.rows!,
          }
        : null,
      ...(cleanedDiagram ? { mermaidCode: cleanedDiagram } : {}),
      disclaimer: '本陪讀助教僅依據目前教材協助個人記憶練習，正式法規認定與考試規定仍以官方最新公告為準。',
    };
  } catch {
    throw new AgentServiceError(502, 'OPENAI_INVALID_OUTPUT', '陪讀助教回應格式不符合 JSON 規範');
  }
}
