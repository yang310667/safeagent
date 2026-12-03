import type {
  LearningPlanRequest,
  LearningPlanResponse,
  StudyGuideGenerateRequest,
  StudyGuideStructurePayload,
} from '@safeagent/shared';
import { apiClient, type ApiClient } from './api-client';

const LEARNING_PLAN_TIMEOUT_MS = 45000;

export interface AiStudyGuideApiResponse extends StudyGuideStructurePayload {
  model: string;
}

export async function requestLearningPlan(
  payload: LearningPlanRequest,
  client: ApiClient = apiClient,
  signal?: AbortSignal,
): Promise<LearningPlanResponse> {
  return client.request<LearningPlanResponse>('/api/learning/plan', {
    method: 'POST',
    body: payload,
    timeoutMs: LEARNING_PLAN_TIMEOUT_MS,
    signal,
  });
}

export async function requestAiStudyGuide(
  payload: StudyGuideGenerateRequest,
  client: ApiClient = apiClient,
  signal?: AbortSignal,
): Promise<AiStudyGuideApiResponse> {
  return client.request<AiStudyGuideApiResponse>('/api/learning/study-guide', {
    method: 'POST',
    body: payload,
    timeoutMs: LEARNING_PLAN_TIMEOUT_MS,
    signal,
  });
}
