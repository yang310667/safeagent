import type {
  MlDatasetStatsResponse,
  MlModelStatusResponse,
  MlPredictResponse,
} from '@safeagent/shared';
import { apiClient, type ApiClient } from './api-client';

export async function fetchMlStatus(
  client: ApiClient = apiClient,
  signal?: AbortSignal,
): Promise<MlModelStatusResponse> {
  return client.request<MlModelStatusResponse>('/api/ml/status', {
    method: 'GET',
    timeoutMs: 6000,
    signal,
  });
}

export async function fetchMlDatasetStats(
  client: ApiClient = apiClient,
  signal?: AbortSignal,
): Promise<MlDatasetStatsResponse> {
  return client.request<MlDatasetStatsResponse>('/api/ml/dataset/stats', {
    method: 'GET',
    timeoutMs: 6000,
    signal,
  });
}

export async function predictHazardsViaMl(
  payload: { scenarioText: string; workType?: string; threshold?: number },
  client: ApiClient = apiClient,
): Promise<MlPredictResponse> {
  return client.request<MlPredictResponse>('/api/ml/hazard/predict', {
    method: 'POST',
    body: payload,
    timeoutMs: 8000,
  });
}
