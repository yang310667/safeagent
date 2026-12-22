import type {
  DatasetListResponse,
  DatasetSuggestRequest,
  DatasetSuggestResponse,
} from '@safeagent/shared';
import { apiClient, type ApiClient } from './api-client';

export async function fetchDatasets(
  client: ApiClient = apiClient,
  signal?: AbortSignal,
): Promise<DatasetListResponse> {
  return client.request<DatasetListResponse>('/api/datasets', {
    method: 'GET',
    timeoutMs: 8000,
    signal,
  });
}

export async function requestDatasetSuggestion(
  payload: DatasetSuggestRequest,
  client: ApiClient = apiClient,
): Promise<DatasetSuggestResponse> {
  return client.request<DatasetSuggestResponse>('/api/datasets/suggest', {
    method: 'POST',
    body: payload,
    timeoutMs: 30000,
  });
}
