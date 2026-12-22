import type {
  GuestbookCategory,
  GuestbookCreateRequest,
  GuestbookCreateResponse,
  GuestbookDeleteResponse,
  GuestbookListResponse,
} from '@safeagent/shared';
import { apiClient, type ApiClient } from './api-client';

export async function fetchGuestbookMessages(
  category?: GuestbookCategory | '全部',
  client: ApiClient = apiClient,
  signal?: AbortSignal,
): Promise<GuestbookListResponse> {
  const params = new URLSearchParams();
  if (category && category !== '全部') {
    params.set('category', category);
  }
  const qs = params.toString();
  const path = qs ? `/api/guestbook?${qs}` : '/api/guestbook';
  return client.request<GuestbookListResponse>(path, {
    method: 'GET',
    timeoutMs: 8000,
    signal,
  });
}

export async function createGuestbookMessage(
  payload: GuestbookCreateRequest,
  client: ApiClient = apiClient,
): Promise<GuestbookCreateResponse> {
  return client.request<GuestbookCreateResponse>('/api/guestbook', {
    method: 'POST',
    body: payload,
    timeoutMs: 8000,
  });
}

export async function deleteGuestbookMessage(
  id: string,
  adminKey: string,
  client: ApiClient = apiClient,
): Promise<GuestbookDeleteResponse> {
  return client.request<GuestbookDeleteResponse>(`/api/guestbook/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: {
      'X-Admin-Key': adminKey,
    },
    timeoutMs: 8000,
  });
}
