import type {
  EvaluationCaseResult,
  EvaluationReportResponse,
  ResearchComparisonReport,
  ResearchMethodEvaluationResult,
  ResearchMethodKey,
} from '@safeagent/shared';
import { apiClient, type ApiClient } from './api-client';

const EVALUATION_RUN_TIMEOUT_MS = 60000;
const COMPARISON_RUN_TIMEOUT_MS = 120000;

export async function fetchEvaluationReport(
  client: ApiClient = apiClient,
  signal?: AbortSignal,
): Promise<EvaluationReportResponse> {
  return client.request<EvaluationReportResponse>('/api/evaluation', {
    method: 'GET',
    signal,
  });
}

export async function runEvaluationBenchmarkCase(
  caseId: string,
  client: ApiClient = apiClient,
  signal?: AbortSignal,
): Promise<EvaluationCaseResult> {
  return client.request<EvaluationCaseResult>('/api/evaluation/run', {
    method: 'POST',
    body: { caseId },
    timeoutMs: EVALUATION_RUN_TIMEOUT_MS,
    signal,
  });
}

export async function fetchResearchComparison(
  client: ApiClient = apiClient,
  signal?: AbortSignal,
): Promise<ResearchComparisonReport> {
  return client.request<ResearchComparisonReport>('/api/evaluation/comparison', {
    method: 'GET',
    signal,
  });
}

export async function runResearchComparisonMethod(
  methodKey: ResearchMethodKey,
  client: ApiClient = apiClient,
  signal?: AbortSignal,
): Promise<ResearchMethodEvaluationResult> {
  return client.request<ResearchMethodEvaluationResult>('/api/evaluation/comparison/run', {
    method: 'POST',
    body: { methodKey },
    timeoutMs: COMPARISON_RUN_TIMEOUT_MS,
    signal,
  });
}
