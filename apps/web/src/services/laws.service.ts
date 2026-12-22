import type {
  LawEffectiveStatus,
  OfficialLawArticle,
  OfficialLawArticlesResponse,
  OfficialLawsListResponse,
} from '@safeagent/shared';
import { apiClient, type ApiClient } from './api-client';

export async function fetchOfficialLaws(
  client: ApiClient = apiClient,
  signal?: AbortSignal,
): Promise<OfficialLawsListResponse> {
  return client.request<OfficialLawsListResponse>('/api/laws', {
    method: 'GET',
    timeoutMs: 8000,
    signal,
  });
}

export async function fetchOfficialLawArticles(
  pcode: string,
  params: {
    q?: string;
    chapter?: string;
    articleNo?: string;
    versionId?: string;
    effectiveStatus?: LawEffectiveStatus | '';
  } = {},
  client: ApiClient = apiClient,
  signal?: AbortSignal,
): Promise<OfficialLawArticlesResponse> {
  const qs = new URLSearchParams();
  if (params.q?.trim()) qs.set('q', params.q.trim());
  if (params.chapter?.trim()) qs.set('chapter', params.chapter.trim());
  if (params.articleNo?.trim()) qs.set('articleNo', params.articleNo.trim());
  if (params.versionId?.trim()) qs.set('versionId', params.versionId.trim());
  if (params.effectiveStatus) qs.set('effectiveStatus', params.effectiveStatus);

  const queryStr = qs.toString();
  const path = `/api/laws/${encodeURIComponent(pcode)}/articles${queryStr ? `?${queryStr}` : ''}`;
  return client.request<OfficialLawArticlesResponse>(path, {
    method: 'GET',
    timeoutMs: 8000,
    signal,
  });
}

export async function fetchOfficialLawArticle(
  pcode: string,
  articleNo: string,
  client: ApiClient = apiClient,
): Promise<OfficialLawArticle> {
  return client.request<OfficialLawArticle>(
    `/api/laws/${encodeURIComponent(pcode)}/articles/${encodeURIComponent(articleNo)}`,
    {
      method: 'GET',
      timeoutMs: 8000,
    },
  );
}
