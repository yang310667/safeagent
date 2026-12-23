import { Hono, type Context } from 'hono';
import type {
  AgentChatRequest,
  ApiErrorResponse,
  KnowledgeArticle,
  KnowledgeCategory,
  SseErrorData,
  WorkspacePdfChunk,
  WorkspacePdfReferencePayload,
} from '@safeagent/shared';
import { AgentServiceError, runSingleAgentTurn } from '../agent/responses-client';
import { createSseHeaders, formatSseEvent } from '../services/sse';
import type { WorkerEnv } from '../types/env';

export const agentRoutes = new Hono<WorkerEnv>();

const MAX_CUSTOM_KNOWLEDGE_ITEMS = 20;
const MAX_REFERENCE_PDF_FILES = 5;
const MAX_CHUNKS_PER_PDF = 120;
const MAX_PDF_CHUNK_CHARS = 1500;

function sanitizeReferencePdfs(raw: unknown): WorkspacePdfReferencePayload[] {
  if (!Array.isArray(raw)) return [];
  const valid: WorkspacePdfReferencePayload[] = [];

  for (const item of raw.slice(0, MAX_REFERENCE_PDF_FILES)) {
    if (typeof item !== 'object' || item === null) continue;
    const candidate = item as Partial<WorkspacePdfReferencePayload>;
    if (
      typeof candidate.id !== 'string' ||
      typeof candidate.fileName !== 'string' ||
      !candidate.fileName.trim() ||
      !Array.isArray(candidate.chunks)
    ) {
      continue;
    }

    const sanitizedChunks: WorkspacePdfChunk[] = [];
    for (const chunk of candidate.chunks.slice(0, MAX_CHUNKS_PER_PDF)) {
      if (typeof chunk !== 'object' || chunk === null) continue;
      const c = chunk as Partial<WorkspacePdfChunk>;
      if (typeof c.text !== 'string' || !c.text.trim()) continue;
      sanitizedChunks.push({
        id:
          typeof c.id === 'string' && c.id.trim()
            ? c.id.slice(0, 80)
            : `chunk-${sanitizedChunks.length + 1}`,
        pageNumber:
          typeof c.pageNumber === 'number' && Number.isFinite(c.pageNumber) && c.pageNumber >= 1
            ? Math.floor(c.pageNumber)
            : 1,
        text: c.text.trim().slice(0, MAX_PDF_CHUNK_CHARS),
      });
    }

    if (sanitizedChunks.length === 0) continue;

    valid.push({
      id: candidate.id.slice(0, 120),
      fileName: candidate.fileName.trim().slice(0, 200),
      pageCount:
        typeof candidate.pageCount === 'number' && Number.isFinite(candidate.pageCount) && candidate.pageCount >= 1
          ? Math.min(200, Math.floor(candidate.pageCount))
          : Math.max(...sanitizedChunks.map((c) => c.pageNumber)),
      chunks: sanitizedChunks,
    });
  }

  return valid;
}

function sanitizeCustomKnowledge(raw: unknown): KnowledgeArticle[] {
  if (!Array.isArray(raw)) return [];
  const valid: KnowledgeArticle[] = [];

  for (const item of raw.slice(0, MAX_CUSTOM_KNOWLEDGE_ITEMS)) {
    if (typeof item !== 'object' || item === null) continue;
    const candidate = item as Partial<KnowledgeArticle>;
    if (
      typeof candidate.id !== 'string' ||
      typeof candidate.title !== 'string' ||
      !candidate.title.trim() ||
      typeof candidate.summary !== 'string'
    ) {
      continue;
    }

    const src = candidate.source;
    valid.push({
      id: candidate.id.slice(0, 120),
      title: candidate.title.trim().slice(0, 200),
      type: candidate.type === 'regulation' ? 'regulation' : 'guideline',
      category: (candidate.category || '職安基礎') as KnowledgeCategory,
      summary: candidate.summary.slice(0, 1000),
      keyPoints: Array.isArray(candidate.keyPoints)
        ? candidate.keyPoints
            .filter((p): p is string => typeof p === 'string')
            .slice(0, 20)
            .map((p) => p.slice(0, 500))
        : [],
      applicableScenarios: Array.isArray(candidate.applicableScenarios)
        ? candidate.applicableScenarios
            .filter((s): s is string => typeof s === 'string')
            .slice(0, 10)
        : [],
      contentMarkdown:
        typeof candidate.contentMarkdown === 'string'
          ? candidate.contentMarkdown.slice(0, 6000)
          : '',
      keywords: Array.isArray(candidate.keywords)
        ? candidate.keywords.filter((k): k is string => typeof k === 'string').slice(0, 20)
        : [],
      source: {
        title: typeof src?.title === 'string' && src.title.trim() ? src.title.trim() : candidate.title.trim(),
        publisher:
          typeof src?.publisher === 'string' && src.publisher.trim()
            ? src.publisher.trim()
            : '使用者補充匯入',
        officialUrl:
          typeof src?.officialUrl === 'string' && src.officialUrl.trim()
            ? src.officialUrl.trim()
            : 'https://www.osha.gov.tw/',
        updatedAt:
          typeof src?.updatedAt === 'string' && src.updatedAt.trim()
            ? src.updatedAt.trim()
            : new Date().toISOString().slice(0, 10),
        citationSummary:
          typeof src?.citationSummary === 'string' && src.citationSummary.trim()
            ? src.citationSummary.trim()
            : '由使用者匯入至擴充知識庫之參考文件。',
      },
    });
  }

  return valid;
}

async function validateAndAuthorizeAgentRequest(
  c: Context<WorkerEnv>,
): Promise<
  | {
      ok: true;
      message: string;
      conversationId: string | null;
      customKnowledge: KnowledgeArticle[];
      referencePdfs: WorkspacePdfReferencePayload[];
      apiKey: string;
    }
  | { ok: false; response: Response }
> {
  const requestId = c.get('requestId');

  let body: Partial<AgentChatRequest>;
  try {
    body = await c.req.json<Partial<AgentChatRequest>>();
  } catch {
    const errorPayload: ApiErrorResponse = {
      error: {
        code: 'INVALID_JSON',
        message: '請求內容必須為有效的 JSON 格式',
      },
      requestId,
    };
    return { ok: false, response: c.json(errorPayload, 400) };
  }

  if (typeof body.message !== 'string' || body.message.trim().length === 0) {
    const errorPayload: ApiErrorResponse = {
      error: {
        code: 'INVALID_REQUEST',
        message: 'message 欄位為必填且不得為空',
      },
      requestId,
    };
    return { ok: false, response: c.json(errorPayload, 400) };
  }

  if (
    body.conversationId !== undefined &&
    body.conversationId !== null &&
    typeof body.conversationId !== 'string'
  ) {
    const errorPayload: ApiErrorResponse = {
      error: {
        code: 'INVALID_REQUEST',
        message: 'conversationId 必須為字串或 null',
      },
      requestId,
    };
    return { ok: false, response: c.json(errorPayload, 400) };
  }

  if (c.env?.AGENT_ENABLED !== 'true') {
    const disabledPayload: ApiErrorResponse = {
      error: {
        code: 'AGENT_DISABLED',
        message: 'Live Agent 目前未啟用（AGENT_ENABLED=false）',
      },
      requestId,
    };
    return { ok: false, response: c.json(disabledPayload, 503) };
  }

  const apiKey = c.env?.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    const missingKeyPayload: ApiErrorResponse = {
      error: {
        code: 'AGENT_NOT_CONFIGURED',
        message: '後端尚未設定 OPENAI_API_KEY，無法啟動 Live Agent',
      },
      requestId,
    };
    return { ok: false, response: c.json(missingKeyPayload, 503) };
  }

  return {
    ok: true,
    message: body.message.trim(),
    conversationId: body.conversationId ?? null,
    customKnowledge: sanitizeCustomKnowledge(body.customKnowledge),
    referencePdfs: sanitizeReferencePdfs(body.referencePdfs),
    apiKey,
  };
}

agentRoutes.post('/agent/chat', async (c) => {
  const requestId = c.get('requestId');
  const validated = await validateAndAuthorizeAgentRequest(c);
  if (!validated.ok) {
    return validated.response;
  }

  try {
    const result = await runSingleAgentTurn({
      apiKey: validated.apiKey,
      model: c.env?.OPENAI_MODEL,
      message: validated.message,
      conversationId: validated.conversationId,
      customKnowledge: validated.customKnowledge,
      referencePdfs: validated.referencePdfs,
      mlApiBaseUrl: c.env?.ML_API_BASE_URL,
    });
    return c.json(result, 200);
  } catch (err) {
    if (err instanceof AgentServiceError) {
      const errorPayload: ApiErrorResponse = {
        error: {
          code: err.code,
          message: err.message,
        },
        requestId,
      };
      return c.json(errorPayload, err.status as 502 | 504);
    }

    console.error('[Agent Route Error]', err instanceof Error ? err.message : 'Unknown error');
    const fallbackPayload: ApiErrorResponse = {
      error: {
        code: 'AGENT_EXECUTION_FAILED',
        message: '執行 AI Agent 分析時發生未預期的錯誤',
      },
      requestId,
    };
    return c.json(fallbackPayload, 500);
  }
});

agentRoutes.post('/agent/chat/stream', async (c) => {
  const requestId = c.get('requestId');
  const validated = await validateAndAuthorizeAgentRequest(c);
  if (!validated.ok) {
    return validated.response;
  }

  const encoder = new TextEncoder();
  const model = c.env?.OPENAI_MODEL;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const sendEvent = (event: Parameters<typeof formatSseEvent>[0], data: unknown) => {
        controller.enqueue(encoder.encode(formatSseEvent(event, data)));
      };

      try {
        await runSingleAgentTurn({
          apiKey: validated.apiKey,
          model,
          message: validated.message,
          conversationId: validated.conversationId,
          customKnowledge: validated.customKnowledge,
          referencePdfs: validated.referencePdfs,
          mlApiBaseUrl: c.env?.ML_API_BASE_URL,
          onEvent: (event, data) => {
            sendEvent(event, data);
          },
        });
      } catch (err) {
        const errorData: SseErrorData =
          err instanceof AgentServiceError
            ? { code: err.code, message: err.message, requestId }
            : {
                code: 'AGENT_EXECUTION_FAILED',
                message: '執行 AI Agent 串流分析時發生未預期的錯誤',
                requestId,
              };
        sendEvent('error', errorData);
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      ...createSseHeaders(),
      'X-Request-Id': requestId,
    },
  });
});
