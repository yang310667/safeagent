import { Hono } from 'hono';
import {
  STANDARD_HAZARDS,
  type ApiErrorResponse,
  type ResearchMethodKey,
  type StandardHazardId,
} from '@safeagent/shared';
import {
  AgentServiceError,
  callResponsesApi,
  DEFAULT_OPENAI_MODEL,
  extractOutputText,
  runSingleAgentTurn,
} from '../agent/responses-client';
import {
  defaultKnowledgeRepositories,
  resolveStandardHazardId,
} from '../repositories/json-knowledge.repository';
import {
  computeResearchMethodMetrics,
  evaluateAgentCaseResponse,
  getBenchmarkCaseById,
  getEvaluationReport,
  getResearchComparisonReport,
  type ComparisonPredictionRecord,
} from '../services/evaluation.service';
import { requestMlHazardPrediction } from '../services/ml-client';
import type { WorkerEnv } from '../types/env';

export const evaluationRoutes = new Hono<WorkerEnv>();

evaluationRoutes.get('/evaluation', (c) => {
  const report = getEvaluationReport();
  return c.json(report, 200);
});

evaluationRoutes.post('/evaluation/run', async (c) => {
  const requestId = c.get('requestId');

  let body: { caseId?: string };
  try {
    body = await c.req.json<{ caseId?: string }>();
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

  const caseId = typeof body.caseId === 'string' ? body.caseId.trim() : '';
  const benchmarkCase = getBenchmarkCaseById(caseId);
  if (!benchmarkCase) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'EVALUATION_CASE_NOT_FOUND',
        message: '找不到指定的基準測試案例',
      },
      requestId,
    };
    return c.json(errPayload, 404);
  }

  if (c.env?.AGENT_ENABLED !== 'true' || !c.env?.OPENAI_API_KEY?.trim()) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'AGENT_DISABLED',
        message: 'Live Agent 未啟用或缺少 OPENAI_API_KEY，無法即時執行基準測試',
      },
      requestId,
    };
    return c.json(errPayload, 503);
  }

  const startedAt = Date.now();
  try {
    const response = await runSingleAgentTurn({
      apiKey: c.env.OPENAI_API_KEY.trim(),
      model: c.env?.OPENAI_MODEL,
      message: benchmarkCase.prompt,
      conversationId: null,
    });
    const result = evaluateAgentCaseResponse(
      benchmarkCase,
      response,
      Math.max(1, Date.now() - startedAt),
    );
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
        code: 'EVALUATION_RUN_FAILED',
        message: '執行評估基準案例時發生錯誤',
      },
      requestId,
    };
    return c.json(errPayload, 500);
  }
});

const VALID_METHODS = new Set<ResearchMethodKey>([
  'baseline_a_llm_only',
  'baseline_b_llm_rag',
  'baseline_c_ml_classifier',
  'proposed_hybrid_ai',
]);

evaluationRoutes.get('/evaluation/comparison', (c) => {
  return c.json(getResearchComparisonReport(), 200);
});

evaluationRoutes.post('/evaluation/comparison/run', async (c) => {
  const requestId = c.get('requestId');
  let body: { methodKey?: string };
  try {
    body = await c.req.json<{ methodKey?: string }>();
  } catch {
    return c.json<ApiErrorResponse>(
      { error: { code: 'INVALID_JSON', message: '請求內容必須為有效的 JSON 格式' }, requestId },
      400,
    );
  }

  const methodKey = body.methodKey as ResearchMethodKey;
  if (!VALID_METHODS.has(methodKey)) {
    return c.json<ApiErrorResponse>(
      { error: { code: 'INVALID_REQUEST', message: '不支援的評估比較方法（methodKey）' }, requestId },
      400,
    );
  }

  const allApproved = await defaultKnowledgeRepositories.datasets.listRecords({
    reviewStatus: 'approved',
  });
  const evalRecords = allApproved.filter((r) => r.split === 'test' || r.split === 'validation');
  const targetRecords = evalRecords.length > 0 ? evalRecords : allApproved.slice(0, 3);

  if (methodKey === 'baseline_c_ml_classifier') {
    const entries: ComparisonPredictionRecord[] = [];
    for (const rec of targetRecords) {
      const t0 = Date.now();
      const pred = await requestMlHazardPrediction(
        { scenarioText: rec.scenarioText, workType: rec.workType },
        c.env?.ML_API_BASE_URL,
      );
      if (!pred.serviceAvailable || pred.readinessStatus === 'not_trained') {
        return c.json<ApiErrorResponse>(
          {
            error: {
              code: 'ML_SERVICE_UNAVAILABLE',
              message: pred.warningMessage || 'ML 模型服務不可用或尚未訓練，無法即時執行 Baseline C',
            },
            requestId,
          },
          503,
        );
      }
      entries.push({
        record: rec,
        predictedHazardIds: pred.predictedHazardIds,
        citedText: '',
        durationMs: Math.max(1, Date.now() - t0),
      });
    }

    const result = computeResearchMethodMetrics({
      methodKey,
      methodName: 'Baseline C：ML 危害分類模型',
      description: 'TF-IDF（中文 char n-gram）+ OneVsRest LogisticRegression 多標籤分類模型。',
      entries,
      includeRegulationAccuracy: false,
      notes: [`即時於 ${targetRecords.length} 筆已審核非訓練案例完成實測。`],
    });
    return c.json(result, 200);
  }

  // LLM-based methods require AGENT_ENABLED=true and OPENAI_API_KEY
  if (c.env?.AGENT_ENABLED !== 'true' || !c.env?.OPENAI_API_KEY?.trim()) {
    return c.json<ApiErrorResponse>(
      {
        error: {
          code: 'AGENT_DISABLED',
          message: 'Live Agent 未啟用或缺少 OPENAI_API_KEY，無法執行即時 LLM／Hybrid 研究比較',
        },
        requestId,
      },
      503,
    );
  }

  const apiKey = c.env.OPENAI_API_KEY.trim();
  const model = c.env?.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;

  try {
    const entries: ComparisonPredictionRecord[] = [];
    for (const rec of targetRecords) {
      const t0 = Date.now();
      if (methodKey === 'baseline_a_llm_only') {
        const res = await callResponsesApi(
          apiKey,
          {
            model,
            instructions:
              '請根據作業情境辨識適用的標準危害代碼（HAZ-01～HAZ-10）並簡述可能涉及之台灣職業安全衛生法條號。僅回傳 JSON。',
            input: `[${rec.workType}] ${rec.scenarioText}`,
            text: {
              format: {
                type: 'json_schema',
                name: 'baseline_a_eval',
                strict: true,
                schema: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['hazardIds', 'regulationsText'],
                  properties: {
                    hazardIds: {
                      type: 'array',
                      items: { type: 'string', enum: STANDARD_HAZARDS.map((h) => h.id) },
                    },
                    regulationsText: { type: 'string' },
                  },
                },
              },
            },
          },
          fetch,
        );
        const parsed = JSON.parse(extractOutputText(res)) as {
          hazardIds?: StandardHazardId[];
          regulationsText?: string;
        };
        entries.push({
          record: rec,
          predictedHazardIds: Array.from(new Set(parsed.hazardIds ?? [])),
          citedText: parsed.regulationsText ?? '',
          durationMs: Math.max(1, Date.now() - t0),
        });
      } else {
        const useMl = methodKey === 'proposed_hybrid_ai' ? c.env?.ML_API_BASE_URL : undefined;
        const turn = await runSingleAgentTurn({
          apiKey,
          model,
          message: `作業類型：${rec.workType}\n情境描述：${rec.scenarioText}`,
          conversationId: null,
          mlApiBaseUrl: useMl,
        });

        const predictedSet = new Set<StandardHazardId>();
        for (const h of turn.analysis.identifiedHazards) {
          const resolved = resolveStandardHazardId(h.hazardId || h.hazardType);
          if (resolved) predictedSet.add(resolved);
        }
        if (methodKey === 'proposed_hybrid_ai' && turn.hybridBreakdown) {
          for (const d of turn.hybridBreakdown.discrepancies) {
            if (d.isCriticalHazard) {
              predictedSet.add(d.hazardId);
            }
          }
        }
        const citedText = [
          turn.reply,
          ...turn.analysis.identifiedHazards.flatMap((h) => h.relatedRegulations),
          ...turn.referenceSources.map((s) => `${s.title} ${s.citationSummary}`),
        ].join(' ');

        entries.push({
          record: rec,
          predictedHazardIds: Array.from(predictedSet),
          citedText,
          durationMs: Math.max(1, Date.now() - t0),
        });
      }
    }

    const metaByKey: Record<
      Exclude<ResearchMethodKey, 'baseline_c_ml_classifier'>,
      { name: string; desc: string }
    > = {
      baseline_a_llm_only: {
        name: 'Baseline A：純 LLM',
        desc: '僅呼叫語言模型，未接入法規檢索、專家規則與 ML 模型。',
      },
      baseline_b_llm_rag: {
        name: 'Baseline B：LLM + RAG',
        desc: '語言模型結合官方知識庫與法規條文檢索，未啟用 ML 模型分歧比對。',
      },
      proposed_hybrid_ai: {
        name: 'Proposed Method：Hybrid AI',
        desc: '整合 LLM 情境理解 + ML 多標籤分類模型 + 專家規則引擎 + 官方法規檢索與重大危害分歧保守保留。',
      },
    };

    const meta = metaByKey[methodKey];
    const result = computeResearchMethodMetrics({
      methodKey,
      methodName: meta.name,
      description: meta.desc,
      entries,
      includeRegulationAccuracy: true,
      notes: [`即時使用模型 ${model} 於 ${targetRecords.length} 筆已審核案例完成實測。`],
    });
    return c.json(result, 200);
  } catch (err) {
    if (err instanceof AgentServiceError) {
      return c.json<ApiErrorResponse>(
        { error: { code: err.code, message: err.message }, requestId },
        err.status as 502 | 504,
      );
    }
    return c.json<ApiErrorResponse>(
      { error: { code: 'COMPARISON_RUN_FAILED', message: '執行研究比較實測時發生錯誤' }, requestId },
      500,
    );
  }
});
