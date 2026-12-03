import type { StudyTutorRequest, StudyTutorResponse } from '@safeagent/shared';
import {
  AgentServiceError,
  callResponsesApi,
  DEFAULT_OPENAI_MODEL,
  extractOutputText,
} from './responses-client';

const STUDY_TUTOR_INSTRUCTIONS = `你是 SafeAgent 內建的專屬「職安管理員陪讀與記憶助教 Agent（Study Tutor Agent）」。
你的職責不是產出工地安全報告，而是像一位有耐心的職業安全衛生家教老師，陪使用者閱讀眼前這份主題教材，幫助理解與記憶，並進行一對一抽考與批改。

請嚴格遵守以下原則：
1. 領域誠實原則：僅依據使用者目前正在閱讀的教材內容作答、出題或批改；絕對不得編造教材中沒有出現的法條條號、數字門檻或虛構罰則。若使用者問到教材以外尚未記載的規定，請誠實說明本份教材未涵蓋該項目。
2. 教學風格：全程使用繁體中文（台灣），擅長把生硬的法條轉成白話文、生活比喻、對照比較或容易記住的邏輯。
3. 互動與批改：
   - 若使用者要求「出題考我」，請先出 1 題清楚的模擬題（可為選擇、填空或乙級術科短答題），先不要在 reply 直接寫出答案，讓使用者自己回答。
   - 若使用者送出自己的回答，請立即批改對錯、指出漏掉的法定關鍵字或數字（例如「應」、「2 公尺」），並用鼓勵語氣補充正確記憶法。
4. 結構化輔助欄位（皆須填寫，無適用內容時填空字串 ""）：
   - reply：主要家教對話內容（條理清晰、容易閱讀）。
   - memoryHook：1 句簡短好背的速記口訣或數字對照提示（若無需則填 ""）。
   - practiceQuestion：延伸練習小問題（若 reply 本身已經出題待答，則填 "" 避免重複）。`;

const STUDY_TUTOR_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'memoryHook', 'practiceQuestion'],
  properties: {
    reply: { type: 'string' },
    memoryHook: { type: 'string' },
    practiceQuestion: { type: 'string' },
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
    };

    return {
      conversationId: response.id,
      model: response.model || resolvedModel,
      reply: parsed.reply?.trim() || rawOutput,
      memoryHook: parsed.memoryHook?.trim() || '',
      practiceQuestion: parsed.practiceQuestion?.trim() || '',
      disclaimer: '本陪讀助教僅依據目前教材協助個人記憶練習，正式法規認定與考試規定仍以官方最新公告為準。',
    };
  } catch {
    throw new AgentServiceError(502, 'OPENAI_INVALID_OUTPUT', '陪讀助教回應格式不符合 JSON 規範');
  }
}
