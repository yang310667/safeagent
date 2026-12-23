import { Hono } from 'hono';
import type { ApiErrorResponse } from '@safeagent/shared';
import {
  fetchMlDatasetStats,
  fetchMlModelStatus,
  requestMlHazardPrediction,
} from '../services/ml-client';
import type { WorkerEnv } from '../types/env';

export const mlRoutes = new Hono<WorkerEnv>();

mlRoutes.get('/ml/status', async (c) => {
  const status = await fetchMlModelStatus(c.env?.ML_API_BASE_URL);
  return c.json(status, 200);
});

mlRoutes.get('/ml/dataset/stats', async (c) => {
  const stats = await fetchMlDatasetStats(c.env?.ML_API_BASE_URL);
  return c.json(stats, 200);
});

mlRoutes.post('/ml/hazard/predict', async (c) => {
  const requestId = c.get('requestId');
  let body: { scenarioText?: string; workType?: string; threshold?: number };
  try {
    body = await c.req.json<{ scenarioText?: string; workType?: string; threshold?: number }>();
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

  if (typeof body.scenarioText !== 'string' || body.scenarioText.trim().length === 0) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'INVALID_REQUEST',
        message: 'scenarioText 為必填欄位且不得為空',
      },
      requestId,
    };
    return c.json(errPayload, 400);
  }

  const threshold =
    typeof body.threshold === 'number' && body.threshold >= 0.05 && body.threshold <= 0.95
      ? body.threshold
      : undefined;

  const prediction = await requestMlHazardPrediction(
    {
      scenarioText: body.scenarioText.trim(),
      workType: typeof body.workType === 'string' ? body.workType.trim() : '',
      threshold,
    },
    c.env?.ML_API_BASE_URL,
  );
  return c.json(prediction, 200);
});
