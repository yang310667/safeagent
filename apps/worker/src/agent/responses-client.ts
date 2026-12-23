import {
  STANDARD_HAZARDS,
  type AgentChatResponse,
  type AgentStructuredAnalysis,
  type AgentToolName,
  type AgentToolTraceItem,
  type HybridAnalysisBreakdown,
  type HybridDiscrepancyItem,
  type HybridRagEvidenceItem,
  type HybridRuleEngineResult,
  type KnowledgeArticle,
  type MlPredictResponse,
  type ReferenceSourceItem,
  type SseAgentStatusData,
  type SseEventType,
  type SseMessageCompletedData,
  type SseMessageDeltaData,
  type SseToolCompletedData,
  type SseToolStartedData,
  type StandardHazardId,
  type WorkspacePdfReferencePayload,
} from '@safeagent/shared';
import {
  buildUnavailableMlPrediction,
  CRITICAL_HAZARD_IDS,
  ML_SCORE_INTERPRETATION_NOTICE,
} from '../services/ml-client';
import {
  DAY3_AGENT_TOOLS,
  executeSafetyToolAsync,
  formatToolInputSummary,
} from '../tools/safety-tools';
import { SAFEAGENT_OUTPUT_JSON_SCHEMA, SAFEAGENT_SYSTEM_INSTRUCTIONS } from './prompts';

export const DEFAULT_OPENAI_MODEL = 'gpt-4.1-mini';
const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';
const OPENAI_REQUEST_TIMEOUT_MS = 25000;
const MAX_TOOL_ROUNDS = 4;

interface OpenAIOutputTextContent {
  type: string;
  text?: string;
}

interface OpenAIOutputItem {
  type: string;
  id?: string;
  call_id?: string;
  name?: string;
  arguments?: string;
  content?: OpenAIOutputTextContent[];
}

export interface OpenAIResponsesPayload {
  id: string;
  model?: string;
  output_text?: string;
  output?: OpenAIOutputItem[];
  error?: {
    message?: string;
    type?: string;
    code?: string;
  };
}

interface ParsedModelOutput extends AgentStructuredAnalysis {
  reply: string;
}

export class AgentServiceError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AgentServiceError';
    this.status = status;
    this.code = code;
  }
}

export type AgentEventEmitter = (event: SseEventType, data: unknown) => void | Promise<void>;

export interface RunAgentTurnOptions {
  apiKey: string;
  model?: string;
  message: string;
  conversationId: string | null;
  customKnowledge?: KnowledgeArticle[];
  referencePdfs?: WorkspacePdfReferencePayload[];
  mlApiBaseUrl?: string;
  fetchImpl?: typeof fetch;
  onEvent?: AgentEventEmitter;
}

export function buildHybridAnalysisBreakdown(params: {
  mlPrediction: MlPredictResponse | null;
  ruleEngineResult: HybridRuleEngineResult;
  ragEvidence: HybridRagEvidenceItem[];
}): HybridAnalysisBreakdown {
  const mlPred =
    params.mlPrediction ??
    buildUnavailableMlPrediction(
      '本輪分析尚未啟動或未呼叫本機 ML 危害分類服務，未產生任何虛構模型分數。',
    );

  const mlHazardSet = new Set<StandardHazardId>(mlPred.predictedHazardIds);
  const ruleHazardSet = new Set<StandardHazardId>(params.ruleEngineResult.candidateHazardIds);
  const scoreMap = new Map<StandardHazardId, number>();
  for (const item of mlPred.predictions) {
    scoreMap.set(item.hazardId, item.classificationScore);
  }

  const discrepancies: HybridDiscrepancyItem[] = [];
  if (mlPred.serviceAvailable && mlPred.readinessStatus !== 'not_trained') {
    for (const h of STANDARD_HAZARDS) {
      const inMl = mlHazardSet.has(h.id);
      const inRule = ruleHazardSet.has(h.id);
      if (inMl && !inRule) {
        const isCritical = CRITICAL_HAZARD_IDS.has(h.id);
        discrepancies.push({
          hazardId: h.id,
          hazardName: h.name,
          detectedBy: 'ml_only',
          isCriticalHazard: isCritical,
          mlScore: scoreMap.get(h.id) ?? null,
          reason: `ML 模型依文字特徵檢出「${h.name}」（分數 ${scoreMap.get(h.id) ?? 0}），但規則引擎尚未直接命中對應條件。`,
          actionRequired: isCritical
            ? '屬重大致死危害候選，不可直接忽略，請由人工依現場作業條件覆核確認。'
            : '請人工確認現場是否存在此項潛在危害。',
        });
      } else if (!inMl && inRule) {
        const isCritical = CRITICAL_HAZARD_IDS.has(h.id);
        discrepancies.push({
          hazardId: h.id,
          hazardName: h.name,
          detectedBy: 'rule_only',
          isCriticalHazard: isCritical,
          mlScore: scoreMap.get(h.id) ?? null,
          reason: `專家規則引擎依作業／設備條件檢出「${h.name}」，但 ML 模型分數未達閾值（${mlPred.threshold}）。`,
          actionRequired: isCritical
            ? '屬重大致死危害，系統採保守原則強制保留並標記待確認，不得因 ML 低分而略過。'
            : '建議依專家規則檢查項目進行現場確認。',
        });
      }
    }
  }

  discrepancies.sort((a, b) => Number(b.isCriticalHazard) - Number(a.isCriticalHazard));

  return {
    mlModelStatus: {
      serviceAvailable: mlPred.serviceAvailable,
      readinessStatus: mlPred.readinessStatus,
      modelVersion: mlPred.modelVersion,
      datasetVersion: mlPred.datasetVersion,
      uncertaintyStatus: mlPred.uncertaintyStatus,
      message:
        mlPred.warningMessage ||
        (mlPred.serviceAvailable && mlPred.modelVersion
          ? `已連線 ML 模型 ${mlPred.modelVersion}（資料集 ${mlPred.datasetVersion}）`
          : 'ML 危害分類模型目前不可用'),
    },
    mlClassificationResult: mlPred.predictions,
    mlScoreInterpretationNotice: mlPred.scoreInterpretationNotice || ML_SCORE_INTERPRETATION_NOTICE,
    ruleEngineResult: params.ruleEngineResult,
    ragEvidence: params.ragEvidence,
    discrepancies,
    humanReviewStatus: {
      status: 'pending_human_review',
      riskScoringMode: 'manual_confirmation_required',
      notice:
        '本分析結果尚未經合格職安人員人工確認；所有 5×5 風險矩陣分數仍須由人工核對現場條件後於「風險矩陣」頁面確認計算。',
    },
  };
}

function deduplicateSources(sources: ReferenceSourceItem[]): ReferenceSourceItem[] {
  const seen = new Set<string>();
  const unique: ReferenceSourceItem[] = [];
  for (const src of sources) {
    const key = `${src.title}::${src.officialUrl}::${src.updatedAt}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(src);
    }
  }
  return unique;
}

export function extractOutputText(payload: OpenAIResponsesPayload): string {
  if (typeof payload.output_text === 'string' && payload.output_text.trim().length > 0) {
    return payload.output_text;
  }
  for (const item of payload.output ?? []) {
    if (item.type === 'message' && Array.isArray(item.content)) {
      for (const part of item.content) {
        if (part.type === 'output_text' && typeof part.text === 'string' && part.text.trim().length > 0) {
          return part.text;
        }
      }
    }
  }
  return '';
}

function parseStructuredOutput(rawText: string): ParsedModelOutput {
  if (!rawText.trim()) {
    throw new AgentServiceError(502, 'OPENAI_EMPTY_RESPONSE', 'OpenAI API 未回傳有效文字內容');
  }

  try {
    const parsed = JSON.parse(rawText) as Partial<ParsedModelOutput>;
    return {
      reply: typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply : rawText,
      scenarioSummary: typeof parsed.scenarioSummary === 'string' ? parsed.scenarioSummary : '',
      identifiedHazards: Array.isArray(parsed.identifiedHazards) ? parsed.identifiedHazards : [],
      clarificationQuestions: Array.isArray(parsed.clarificationQuestions)
        ? parsed.clarificationQuestions
        : [],
      recommendedActions: Array.isArray(parsed.recommendedActions) ? parsed.recommendedActions : [],
      limitationsNotice:
        typeof parsed.limitationsNotice === 'string' && parsed.limitationsNotice.trim()
          ? parsed.limitationsNotice
          : '本結果僅為研究概念驗證（PoC）輔助分析，不得視為正式職業安全衛生評估報告或作業安全許可。',
      insufficientDataNotice:
        typeof parsed.insufficientDataNotice === 'string' ? parsed.insufficientDataNotice.trim() : '',
      preliminaryReportMarkdown:
        typeof parsed.preliminaryReportMarkdown === 'string'
          ? parsed.preliminaryReportMarkdown
          : '',
    };
  } catch {
    throw new AgentServiceError(502, 'OPENAI_INVALID_OUTPUT', '模型回傳格式不符合結構化 JSON 規範');
  }
}

export async function callResponsesApi(
  apiKey: string,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch,
  timeoutMs = OPENAI_REQUEST_TIMEOUT_MS,
): Promise<OpenAIResponsesPayload> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetchImpl(OPENAI_RESPONSES_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const data = (await response.json()) as OpenAIResponsesPayload;

    if (!response.ok) {
      const apiMsg = data?.error?.message ? `（${data.error.message}）` : '';
      throw new AgentServiceError(
        502,
        'OPENAI_API_ERROR',
        `呼叫 OpenAI Responses API 失敗：HTTP ${response.status}${apiMsg}`,
      );
    }

    return data;
  } catch (err) {
    if (err instanceof AgentServiceError) {
      throw err;
    }
    if ((err instanceof DOMException || err instanceof Error) && err.name === 'AbortError') {
      throw new AgentServiceError(504, 'OPENAI_TIMEOUT', 'OpenAI Responses API 連線逾時，請稍後再試');
    }
    throw new AgentServiceError(502, 'OPENAI_NETWORK_ERROR', '無法連線至 OpenAI Responses API');
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function runSingleAgentTurn(
  options: RunAgentTurnOptions,
): Promise<AgentChatResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const resolvedModel = options.model?.trim() || DEFAULT_OPENAI_MODEL;
  const emit = options.onEvent;

  const toolTraces: AgentToolTraceItem[] = [];
  const collectedSources: ReferenceSourceItem[] = [];
  let latestMlPrediction: MlPredictResponse | null = null;
  const ruleEngineAccum: HybridRuleEngineResult = {
    matchedRelationsCount: 0,
    matchedRulesCount: 0,
    candidateHazardIds: [],
    mandatoryChecks: [],
    matchedRuleTitles: [],
  };
  const ragEvidence: HybridRagEvidenceItem[] = [];
  const seenEvidence = new Set<string>();

  const pushRagEvidence = (item: HybridRagEvidenceItem) => {
    const key = `${item.sourceType}::${item.title}`;
    if (!seenEvidence.has(key)) {
      seenEvidence.add(key);
      ragEvidence.push(item);
    }
  };

  const referencePdfs = options.referencePdfs ?? [];
  const pdfContextPrefix =
    referencePdfs.length > 0
      ? `[系統提示：使用者本次掛載了 ${referencePdfs.length} 份本機參考 PDF（${referencePdfs
          .map((pdf) => `${pdf.fileName}，共 ${pdf.pageCount} 頁`)
          .join('；')}），分析時請視需要呼叫 search_reference_pdfs 檢索內容並標註檔名與頁碼。]\n\n`
      : '';

  let previousResponseId = options.conversationId ?? undefined;
  let nextInput: unknown = `${pdfContextPrefix}${options.message}`;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const statusPayload: SseAgentStatusData = {
      stage: round === 0 ? 'analyzing' : 'synthesizing',
      message:
        round === 0
          ? '正在解析作業情境並規劃安全知識檢索...'
          : '正在根據檢索結果整理危害辨識與分析...',
      round: round + 1,
    };
    await emit?.('agent.status', statusPayload);

    const requestBody: Record<string, unknown> = {
      model: resolvedModel,
      instructions: SAFEAGENT_SYSTEM_INSTRUCTIONS,
      input: nextInput,
      tools: DAY3_AGENT_TOOLS,
      text: {
        format: {
          type: 'json_schema',
          name: 'safeagent_analysis_response',
          strict: true,
          schema: SAFEAGENT_OUTPUT_JSON_SCHEMA,
        },
      },
    };

    if (previousResponseId) {
      requestBody.previous_response_id = previousResponseId;
    }

    const response = await callResponsesApi(options.apiKey, requestBody, fetchImpl);
    previousResponseId = response.id;

    const functionCalls = (response.output ?? []).filter(
      (item) => item.type === 'function_call' && typeof item.name === 'string',
    );

    if (functionCalls.length === 0) {
      const rawText = extractOutputText(response);
      const parsed = parseStructuredOutput(rawText);

      const hybridBreakdown = buildHybridAnalysisBreakdown({
        mlPrediction: latestMlPrediction,
        ruleEngineResult: {
          matchedRelationsCount: ruleEngineAccum.matchedRelationsCount,
          matchedRulesCount: ruleEngineAccum.matchedRulesCount,
          candidateHazardIds: Array.from(new Set(ruleEngineAccum.candidateHazardIds)),
          mandatoryChecks: Array.from(new Set(ruleEngineAccum.mandatoryChecks)),
          matchedRuleTitles: Array.from(new Set(ruleEngineAccum.matchedRuleTitles)),
        },
        ragEvidence,
      });

      const finalResponse: AgentChatResponse = {
        conversationId: response.id,
        reply: parsed.reply,
        model: response.model || resolvedModel,
        analysis: {
          scenarioSummary: parsed.scenarioSummary,
          identifiedHazards: parsed.identifiedHazards,
          clarificationQuestions: parsed.clarificationQuestions,
          recommendedActions: parsed.recommendedActions,
          limitationsNotice: parsed.limitationsNotice,
          insufficientDataNotice: parsed.insufficientDataNotice,
          preliminaryReportMarkdown: parsed.preliminaryReportMarkdown,
        },
        toolTraces,
        referenceSources: deduplicateSources(collectedSources),
        hybridBreakdown,
      };

      if (emit) {
        const chunkSize = 48;
        for (let i = 0; i < finalResponse.reply.length; i += chunkSize) {
          const deltaPayload: SseMessageDeltaData = {
            text: finalResponse.reply.slice(i, i + chunkSize),
          };
          await emit('message.delta', deltaPayload);
        }
        const completedPayload: SseMessageCompletedData = {
          response: finalResponse,
        };
        await emit('message.completed', completedPayload);
      }

      return finalResponse;
    }

    if (round === MAX_TOOL_ROUNDS) {
      throw new AgentServiceError(
        502,
        'AGENT_MAX_ROUNDS_EXCEEDED',
        'Agent 工具呼叫次數超過上限，已中止本輪分析',
      );
    }

    const toolStatus: SseAgentStatusData = {
      stage: 'calling_tools',
      message: `正在執行 ${functionCalls.length} 項安全知識與風險工具...`,
      round: round + 1,
    };
    await emit?.('agent.status', toolStatus);

    const toolOutputs = [];
    for (let idx = 0; idx < functionCalls.length; idx++) {
      const call = functionCalls[idx];
      const callId = call.call_id || call.id || `call_${round}_${idx}`;
      const toolName = (call.name ?? 'search_safety_knowledge') as AgentToolName;
      const rawArgs = call.arguments ?? '{}';

      const startedPayload: SseToolStartedData = {
        id: callId,
        toolName,
        inputSummary: formatToolInputSummary(rawArgs),
      };
      await emit?.('tool.started', startedPayload);

      const result = await executeSafetyToolAsync(
        toolName,
        rawArgs,
        callId,
        options.customKnowledge ?? [],
        referencePdfs,
        { mlApiBaseUrl: options.mlApiBaseUrl, fetchImpl },
      );
      toolTraces.push(result.traceItem);
      collectedSources.push(...result.sources);

      // Capture structured provenance for Hybrid AI breakdown
      try {
        const parsedOut = JSON.parse(result.outputJson) as Record<string, unknown>;
        if (toolName === 'predict_hazards_ml') {
          latestMlPrediction = parsedOut as unknown as MlPredictResponse;
        } else if (toolName === 'identify_hazards') {
          const rels = Array.isArray(parsedOut.hazardRelations)
            ? (parsedOut.hazardRelations as Array<{ hazardIds?: StandardHazardId[] }>)
            : [];
          const rules = Array.isArray(parsedOut.safetyRules)
            ? (parsedOut.safetyRules as Array<{
                title?: string;
                hazardIds?: StandardHazardId[];
                mandatoryChecks?: string[];
              }>)
            : [];
          ruleEngineAccum.matchedRelationsCount += rels.length;
          ruleEngineAccum.matchedRulesCount += rules.length;
          for (const rel of rels) {
            for (const hid of rel.hazardIds ?? []) {
              ruleEngineAccum.candidateHazardIds.push(hid);
            }
          }
          for (const rule of rules) {
            if (rule.title) ruleEngineAccum.matchedRuleTitles.push(rule.title);
            for (const hid of rule.hazardIds ?? []) {
              ruleEngineAccum.candidateHazardIds.push(hid);
            }
            for (const check of rule.mandatoryChecks ?? []) {
              ruleEngineAccum.mandatoryChecks.push(check);
            }
          }
        } else if (toolName === 'lookup_law_article' && parsedOut.status === 'FOUND' && parsedOut.article) {
          const art = parsedOut.article as {
            lawName: string;
            articleNo: string;
            versionId: string;
            effectiveStatus: string;
            sourceUrl: string;
            amendedDate: string;
          };
          pushRagEvidence({
            sourceType: 'official_law_article',
            title: `${art.lawName} ${art.articleNo}（${art.versionId}）`,
            detail: `官方 XML 條文精確命中，生效狀態：${art.effectiveStatus}`,
            officialUrl: art.sourceUrl,
            updatedAt: art.amendedDate,
          });
        } else if (toolName === 'search_safety_knowledge') {
          for (const src of result.sources) {
            pushRagEvidence({
              sourceType: src.title.includes('全國法規資料庫') ? 'official_law_article' : 'knowledge_article',
              title: src.title,
              detail: src.citationSummary,
              officialUrl: src.officialUrl,
              updatedAt: src.updatedAt,
            });
          }
        } else if (toolName === 'search_accident_cases') {
          for (const src of result.sources) {
            pushRagEvidence({
              sourceType: 'accident_case',
              title: src.title,
              detail: src.citationSummary,
              officialUrl: src.officialUrl,
              updatedAt: src.updatedAt,
            });
          }
        } else if (toolName === 'search_reference_pdfs') {
          for (const src of result.sources) {
            pushRagEvidence({
              sourceType: 'reference_pdf',
              title: src.title,
              detail: src.citationSummary,
              officialUrl: src.officialUrl,
              updatedAt: src.updatedAt,
            });
          }
        }
      } catch {
        // Ignore JSON parsing errors on unexpected tool output formats.
      }

      const completedToolPayload: SseToolCompletedData = {
        trace: result.traceItem,
      };
      await emit?.('tool.completed', completedToolPayload);

      toolOutputs.push({
        type: 'function_call_output',
        call_id: callId,
        output: result.outputJson,
      });
    }
    nextInput = toolOutputs;
  }

  throw new AgentServiceError(
    502,
    'AGENT_MAX_ROUNDS_EXCEEDED',
    'Agent 工具呼叫次數超過上限，已中止本輪分析',
  );
}
