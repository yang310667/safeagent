import type {
  LearningPlanRequest,
  LearningPlanResponse,
  StudyGuideGenerateRequest,
  StudyGuideStructurePayload,
  StudyTutorRequest,
  StudyTutorResponse,
} from '@safeagent/shared';
import { apiClient, type ApiClient } from './api-client';

const LEARNING_PLAN_TIMEOUT_MS = 65000;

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

export async function requestStudyTutor(
  payload: StudyTutorRequest,
  client: ApiClient = apiClient,
  signal?: AbortSignal,
): Promise<StudyTutorResponse> {
  return client.request<StudyTutorResponse>('/api/learning/tutor', {
    method: 'POST',
    body: payload,
    timeoutMs: LEARNING_PLAN_TIMEOUT_MS,
    signal,
  });
}
