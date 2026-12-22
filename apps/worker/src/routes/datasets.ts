import { Hono } from 'hono';
import {
  STANDARD_HAZARDS,
  STANDARD_WORK_TYPES,
  type ApiErrorResponse,
  type DatasetListResponse,
  type DatasetSplit,
  type DatasetSuggestRequest,
  type ReviewStatus,
  type StandardHazardId,
  type StandardWorkType,
} from '@safeagent/shared';
import { generateDatasetCandidate } from '../agent/dataset-suggester';
import { AgentServiceError } from '../agent/responses-client';
import { defaultKnowledgeRepositories } from '../repositories/json-knowledge.repository';
import type { WorkerEnv } from '../types/env';

export const datasetRoutes = new Hono<WorkerEnv>();

const VALID_REVIEW = new Set<ReviewStatus>(['pending', 'approved', 'rejected']);
const VALID_SPLIT = new Set<DatasetSplit>(['training', 'validation', 'test']);
const VALID_WORK_TYPES = new Set<string>(STANDARD_WORK_TYPES);
const VALID_HAZARD_IDS = new Set<string>(STANDARD_HAZARDS.map((h) => h.id));

datasetRoutes.get('/datasets', async (c) => {
  const workType = c.req.query('workType');
  const hazardId = c.req.query('hazardId');
  const rawReview = c.req.query('reviewStatus') as ReviewStatus | undefined;
  const rawSplit = c.req.query('split') as DatasetSplit | undefined;

  const reviewStatus = rawReview && VALID_REVIEW.has(rawReview) ? rawReview : undefined;
  const split = rawSplit && VALID_SPLIT.has(rawSplit) ? rawSplit : undefined;

  const items = await defaultKnowledgeRepositories.datasets.listRecords({
    workType,
    hazardId,
    reviewStatus,
    split,
  });
  const stats = await defaultKnowledgeRepositories.datasets.getDistributionStats(items);

  const payload: DatasetListResponse = {
    items,
    stats,
    storageNotice:
      'Phase 1 採用唯讀 JSON / JSONL 基準資料集（未寫入雲端資料庫）；前端新增、標註與審核修改暫存於本機瀏覽器，離開前請務必匯出 JSONL 保存。',
  };
  return c.json(payload, 200);
});

datasetRoutes.post('/datasets/suggest', async (c) => {
  const requestId = c.get('requestId');

  let body: Partial<DatasetSuggestRequest>;
  try {
    body = await c.req.json<Partial<DatasetSuggestRequest>>();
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

  if (typeof body.workType !== 'string' || !VALID_WORK_TYPES.has(body.workType)) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'INVALID_REQUEST',
        message: '請選擇有效的標準作業類型（workType）',
      },
      requestId,
    };
    return c.json(errPayload, 400);
  }

  if (c.env?.AGENT_ENABLED !== 'true' || !c.env?.OPENAI_API_KEY?.trim()) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'AGENT_DISABLED',
        message: 'Live Agent 目前未啟用或缺少 OPENAI_API_KEY，無法呼叫 AI 候選情境生成',
      },
      requestId,
    };
    return c.json(errPayload, 503);
  }

  const focusHazardIds = Array.isArray(body.focusHazardIds)
    ? body.focusHazardIds.filter((id): id is StandardHazardId => typeof id === 'string' && VALID_HAZARD_IDS.has(id))
    : undefined;

  try {
    const result = await generateDatasetCandidate({
      apiKey: c.env.OPENAI_API_KEY.trim(),
      model: c.env?.OPENAI_MODEL,
      request: {
        workType: body.workType as StandardWorkType,
        topicHint: typeof body.topicHint === 'string' ? body.topicHint.slice(0, 200) : undefined,
        focusHazardIds,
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
        code: 'DATASET_SUGGEST_FAILED',
        message: '生成候選訓練情境時發生錯誤',
      },
      requestId,
    };
    return c.json(errPayload, 500);
  }
});
