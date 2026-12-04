import { Hono } from 'hono';
import type {
  ApiErrorResponse,
  KnowledgeCategory,
  LearningPlanRequest,
  StudyGuideGenerateRequest,
  StudyTutorRequest,
} from '@safeagent/shared';
import { generateAiLearningPlan } from '../agent/learning-planner';
import { generateAiStudyGuide } from '../agent/study-guide-builder';
import { runStudyTutorTurn } from '../agent/study-tutor';
import { AgentServiceError } from '../agent/responses-client';
import type { WorkerEnv } from '../types/env';

export const learningRoutes = new Hono<WorkerEnv>();

learningRoutes.post('/learning/plan', async (c) => {
  const requestId = c.get('requestId');

  let body: Partial<LearningPlanRequest>;
  try {
    body = await c.req.json<Partial<LearningPlanRequest>>();
  } catch {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'INVALID_JSON',
        message: '請求內容必須為有效的 JSON 格式',
      },
      requestId,
    };
    return c.json(errPayload, 400);
  }

  if (typeof body.goal !== 'string' || !body.goal.trim()) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'INVALID_REQUEST',
        message: 'goal 學習目標為必填欄位',
      },
      requestId,
    };
    return c.json(errPayload, 400);
  }

  const weeklyHours =
    typeof body.weeklyHours === 'number' && body.weeklyHours >= 1 && body.weeklyHours <= 40
      ? Math.round(body.weeklyHours)
      : 4;
  const targetWeeks =
    typeof body.targetWeeks === 'number' && body.targetWeeks >= 1 && body.targetWeeks <= 12
      ? Math.round(body.targetWeeks)
      : 4;

  if (c.env?.AGENT_ENABLED !== 'true' || !c.env?.OPENAI_API_KEY?.trim()) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'AGENT_DISABLED',
        message: 'Live Agent 目前未啟用或缺少 OPENAI_API_KEY，無法使用 AI 學習規劃',
      },
      requestId,
    };
    return c.json(errPayload, 503);
  }

  try {
    const plan = await generateAiLearningPlan({
      apiKey: c.env.OPENAI_API_KEY.trim(),
      model: c.env?.OPENAI_MODEL,
      request: {
        goal: body.goal.trim(),
        weeklyHours,
        targetWeeks,
        focusCategories: Array.isArray(body.focusCategories)
          ? (body.focusCategories.filter((cat): cat is KnowledgeCategory => typeof cat === 'string'))
          : [],
        completedTopics: Array.isArray(body.completedTopics)
          ? body.completedTopics.filter((t): t is string => typeof t === 'string').slice(0, 20)
          : [],
      },
    });
    return c.json(plan, 200);
  } catch (err) {
    if (err instanceof AgentServiceError) {
      const errPayload: ApiErrorResponse = {
        error: {
          code: err.code,
          message: err.message,
        },
        requestId,
      };
      return c.json(errPayload, err.status as 502 | 504);
    }

    const errPayload: ApiErrorResponse = {
      error: {
        code: 'LEARNING_PLAN_FAILED',
        message: '產生 AI 自主學習規劃時發生錯誤',
      },
      requestId,
    };
    return c.json(errPayload, 500);
  }
});

learningRoutes.post('/learning/study-guide', async (c) => {
  const requestId = c.get('requestId');

  let body: Partial<StudyGuideGenerateRequest>;
  try {
    body = await c.req.json<Partial<StudyGuideGenerateRequest>>();
  } catch {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'INVALID_JSON',
        message: '請求內容必須為有效的 JSON 格式',
      },
      requestId,
    };
    return c.json(errPayload, 400);
  }

  if (typeof body.rawText !== 'string' || body.rawText.trim().length < 20) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'INVALID_REQUEST',
        message: 'rawText 教材文字內容過短或為空（至少須 20 字元）',
      },
      requestId,
    };
    return c.json(errPayload, 400);
  }

  if (c.env?.AGENT_ENABLED !== 'true' || !c.env?.OPENAI_API_KEY?.trim()) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'AGENT_DISABLED',
        message: 'Live Agent 目前未啟用或缺少 OPENAI_API_KEY，無法使用 AI 記憶教材重整',
      },
      requestId,
    };
    return c.json(errPayload, 503);
  }

  try {
    const result = await generateAiStudyGuide({
      apiKey: c.env.OPENAI_API_KEY.trim(),
      model: c.env?.OPENAI_MODEL,
      request: {
        title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : '上傳職安教材',
        sourceFileName:
          typeof body.sourceFileName === 'string' && body.sourceFileName.trim()
            ? body.sourceFileName.trim()
            : 'uploaded-material',
        sourceType:
          body.sourceType === 'pdf' || body.sourceType === 'docx' ? body.sourceType : 'markdown',
        ...(typeof body.category === 'string' ? { category: body.category as KnowledgeCategory } : {}),
        ...(body.model === 'gpt-4.1-mini' || body.model === 'gpt-4.1' ? { model: body.model } : {}),
        ...(body.stage === 'prototypes' || body.stage === 'full' ? { stage: body.stage } : {}),
        ...(body.preferences ? { preferences: body.preferences } : {}),
        ...(Array.isArray(body.unreadablePages)
          ? { unreadablePages: body.unreadablePages.filter((n): n is number => typeof n === 'number') }
          : {}),
        rawText: body.rawText.trim(),
      },
    });
    return c.json(result, 200);
  } catch (err) {
    if (err instanceof AgentServiceError) {
      const errPayload: ApiErrorResponse = {
        error: {
          code: err.code,
          message: err.message,
        },
        requestId,
      };
      return c.json(errPayload, err.status as 502 | 504);
    }

    const errPayload: ApiErrorResponse = {
      error: {
        code: 'STUDY_GUIDE_FAILED',
        message: '整理 HTML 記憶教材時發生錯誤',
      },
      requestId,
    };
    return c.json(errPayload, 500);
  }
});

learningRoutes.post('/learning/tutor', async (c) => {
  const requestId = c.get('requestId');

  let body: Partial<StudyTutorRequest>;
  try {
    body = await c.req.json<Partial<StudyTutorRequest>>();
  } catch {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'INVALID_JSON',
        message: '請求內容必須為有效的 JSON 格式',
      },
      requestId,
    };
    return c.json(errPayload, 400);
  }

  if (
    typeof body.message !== 'string' ||
    !body.message.trim() ||
    !body.studyGuideContext ||
    typeof body.studyGuideContext.title !== 'string'
  ) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'INVALID_REQUEST',
        message: 'message 與 studyGuideContext 為必填欄位',
      },
      requestId,
    };
    return c.json(errPayload, 400);
  }

  if (c.env?.AGENT_ENABLED !== 'true' || !c.env?.OPENAI_API_KEY?.trim()) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'AGENT_DISABLED',
        message: 'Live Agent 目前未啟用或缺少 OPENAI_API_KEY，無法呼叫陪讀助教 Agent',
      },
      requestId,
    };
    return c.json(errPayload, 503);
  }

  try {
    const result = await runStudyTutorTurn({
      apiKey: c.env.OPENAI_API_KEY.trim(),
      model: c.env?.OPENAI_MODEL,
      request: {
        message: body.message.trim(),
        conversationId: typeof body.conversationId === 'string' ? body.conversationId : null,
        studyGuideContext: {
          title: body.studyGuideContext.title.trim(),
          category: (body.studyGuideContext.category || '職安基礎') as KnowledgeCategory,
          overview: body.studyGuideContext.overview || '',
          mnemonics: Array.isArray(body.studyGuideContext.mnemonics)
            ? body.studyGuideContext.mnemonics.slice(0, 6)
            : [],
          ...(Array.isArray(body.studyGuideContext.comparisonTables)
            ? { comparisonTables: body.studyGuideContext.comparisonTables.slice(0, 3) }
            : {}),
          sections: Array.isArray(body.studyGuideContext.sections)
            ? body.studyGuideContext.sections.slice(0, 8)
            : [],
        },
      },
    });
    return c.json(result, 200);
  } catch (err) {
    if (err instanceof AgentServiceError) {
      const errPayload: ApiErrorResponse = {
        error: {
          code: err.code,
          message: err.message,
        },
        requestId,
      };
      return c.json(errPayload, err.status as 502 | 504);
    }

    const errPayload: ApiErrorResponse = {
      error: {
        code: 'STUDY_TUTOR_FAILED',
        message: '陪讀助教 Agent 回應時發生錯誤',
      },
      requestId,
    };
    return c.json(errPayload, 500);
  }
});
