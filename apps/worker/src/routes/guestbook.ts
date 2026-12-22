import { Hono } from 'hono';
import {
  GUESTBOOK_CATEGORIES,
  type ApiErrorResponse,
  type GuestbookCategory,
  type GuestbookCreateRequest,
  type GuestbookCreateResponse,
  type GuestbookDeleteResponse,
  type GuestbookListResponse,
  type GuestbookMessage,
} from '@safeagent/shared';
import type { WorkerEnv } from '../types/env';

export const guestbookRoutes = new Hono<WorkerEnv>();

const MAX_LIST_LIMIT = 100;
const MIN_CONTENT_LEN = 3;
const MAX_CONTENT_LEN = 500;
const MAX_AUTHOR_LEN = 30;
const MAX_AFFILIATION_LEN = 40;
const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;

interface GuestbookRow {
  id: string;
  author_name: string;
  affiliation: string;
  category: string;
  content: string;
  created_at: string;
}

function isValidCategory(value: unknown): value is GuestbookCategory {
  return typeof value === 'string' && (GUESTBOOK_CATEGORIES as readonly string[]).includes(value);
}

function mapRowToMessage(row: GuestbookRow): GuestbookMessage {
  return {
    id: row.id,
    authorName: row.author_name,
    affiliation: row.affiliation ?? '',
    category: isValidCategory(row.category) ? row.category : '一般留言',
    content: row.content,
    createdAt: row.created_at,
  };
}

function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

guestbookRoutes.get('/guestbook', async (c) => {
  const requestId = c.get('requestId');
  const db = c.env?.GUESTBOOK_DB;
  const adminDeleteEnabled = Boolean(c.env?.GUESTBOOK_ADMIN_KEY?.trim());

  if (!db) {
    const payload: GuestbookListResponse = {
      items: [],
      total: 0,
      storageMode: 'unconfigured',
      adminDeleteEnabled,
    };
    return c.json(payload, 200);
  }

  const categoryFilter = c.req.query('category')?.trim();
  const useCategoryFilter = Boolean(categoryFilter && isValidCategory(categoryFilter));

  try {
    const stmt = useCategoryFilter
      ? db
          .prepare(
            'SELECT id, author_name, affiliation, category, content, created_at FROM guestbook_messages WHERE category = ? ORDER BY created_at DESC LIMIT ?',
          )
          .bind(categoryFilter, MAX_LIST_LIMIT)
      : db
          .prepare(
            'SELECT id, author_name, affiliation, category, content, created_at FROM guestbook_messages ORDER BY created_at DESC LIMIT ?',
          )
          .bind(MAX_LIST_LIMIT);

    const result = await stmt.all<GuestbookRow>();
    const items = (result.results ?? []).map(mapRowToMessage);

    const payload: GuestbookListResponse = {
      items,
      total: items.length,
      storageMode: 'd1',
      adminDeleteEnabled,
    };
    return c.json(payload, 200);
  } catch (err) {
    console.error('[Guestbook List Error]', err instanceof Error ? err.message : 'Unknown error');
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'GUESTBOOK_STORAGE_ERROR',
        message: '讀取公開留言板資料時發生錯誤，請確認 D1 資料表已完成初始化',
      },
      requestId,
    };
    return c.json(errPayload, 500);
  }
});

guestbookRoutes.post('/guestbook', async (c) => {
  const requestId = c.get('requestId');
  const db = c.env?.GUESTBOOK_DB;

  if (!db) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'GUESTBOOK_NOT_CONFIGURED',
        message: '後端尚未綁定 Cloudflare D1（GUESTBOOK_DB），暫時無法儲存公開留言',
      },
      requestId,
    };
    return c.json(errPayload, 503);
  }

  let body: Partial<GuestbookCreateRequest>;
  try {
    body = await c.req.json<Partial<GuestbookCreateRequest>>();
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

  // Honeypot anti-bot check
  if (typeof body.website === 'string' && body.website.trim().length > 0) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'SPAM_REJECTED',
        message: '請求未通過基本防濫用驗證',
      },
      requestId,
    };
    return c.json(errPayload, 400);
  }

  const authorName = typeof body.authorName === 'string' ? body.authorName.trim() : '';
  const affiliation = typeof body.affiliation === 'string' ? body.affiliation.trim() : '';
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  const category: GuestbookCategory = isValidCategory(body.category) ? body.category : '一般留言';

  if (authorName.length < 1 || authorName.length > MAX_AUTHOR_LEN) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'INVALID_REQUEST',
        message: `暱稱長度須為 1 至 ${MAX_AUTHOR_LEN} 字元`,
      },
      requestId,
    };
    return c.json(errPayload, 400);
  }

  if (affiliation.length > MAX_AFFILIATION_LEN) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'INVALID_REQUEST',
        message: `單位或身分不可超過 ${MAX_AFFILIATION_LEN} 字元`,
      },
      requestId,
    };
    return c.json(errPayload, 400);
  }

  if (content.length < MIN_CONTENT_LEN || content.length > MAX_CONTENT_LEN) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'INVALID_REQUEST',
        message: `留言內容長度須為 ${MIN_CONTENT_LEN} 至 ${MAX_CONTENT_LEN} 字元`,
      },
      requestId,
    };
    return c.json(errPayload, 400);
  }

  try {
    const duplicateSince = new Date(Date.now() - DUPLICATE_WINDOW_MS).toISOString();
    const existing = await db
      .prepare(
        'SELECT id FROM guestbook_messages WHERE author_name = ? AND content = ? AND created_at >= ? LIMIT 1',
      )
      .bind(authorName, content, duplicateSince)
      .first<{ id: string }>();

    if (existing) {
      const errPayload: ApiErrorResponse = {
        error: {
          code: 'DUPLICATE_MESSAGE',
          message: '您剛剛已送出相同內容的留言，請勿重複提交',
        },
        requestId,
      };
      return c.json(errPayload, 429);
    }

    const id = `gb-${crypto.randomUUID()}`;
    const createdAt = new Date().toISOString();

    await db
      .prepare(
        'INSERT INTO guestbook_messages (id, author_name, affiliation, category, content, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .bind(id, authorName, affiliation, category, content, createdAt)
      .run();

    const response: GuestbookCreateResponse = {
      item: {
        id,
        authorName,
        affiliation,
        category,
        content,
        createdAt,
      },
    };
    return c.json(response, 201);
  } catch (err) {
    console.error('[Guestbook Create Error]', err instanceof Error ? err.message : 'Unknown error');
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'GUESTBOOK_STORAGE_ERROR',
        message: '寫入公開留言板時發生錯誤，請稍後再試',
      },
      requestId,
    };
    return c.json(errPayload, 500);
  }
});

guestbookRoutes.delete('/guestbook/:id', async (c) => {
  const requestId = c.get('requestId');
  const db = c.env?.GUESTBOOK_DB;

  if (!db) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'GUESTBOOK_NOT_CONFIGURED',
        message: '後端尚未綁定 Cloudflare D1（GUESTBOOK_DB）',
      },
      requestId,
    };
    return c.json(errPayload, 503);
  }

  const expectedAdminKey = c.env?.GUESTBOOK_ADMIN_KEY?.trim();
  if (!expectedAdminKey) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'ADMIN_DELETE_DISABLED',
        message: '後端尚未設定管理員刪除金鑰（GUESTBOOK_ADMIN_KEY），刪除功能已停用',
      },
      requestId,
    };
    return c.json(errPayload, 503);
  }

  const providedKey = c.req.header('X-Admin-Key')?.trim() ?? '';
  if (!providedKey || !constantTimeEqual(providedKey, expectedAdminKey)) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'FORBIDDEN',
        message: '管理員金鑰驗證失敗，無權限刪除此留言',
      },
      requestId,
    };
    return c.json(errPayload, 403);
  }

  const id = c.req.param('id')?.trim();
  if (!id) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'INVALID_REQUEST',
        message: '缺少有效的留言編號',
      },
      requestId,
    };
    return c.json(errPayload, 400);
  }

  try {
    const result = await db
      .prepare('DELETE FROM guestbook_messages WHERE id = ?')
      .bind(id)
      .run();

    const changes = result.meta?.changes ?? 0;
    if (changes === 0) {
      const errPayload: ApiErrorResponse = {
        error: {
          code: 'GUESTBOOK_NOT_FOUND',
          message: '找不到指定的留言紀錄',
        },
        requestId,
      };
      return c.json(errPayload, 404);
    }

    const payload: GuestbookDeleteResponse = { deletedId: id };
    return c.json(payload, 200);
  } catch (err) {
    console.error('[Guestbook Delete Error]', err instanceof Error ? err.message : 'Unknown error');
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'GUESTBOOK_STORAGE_ERROR',
        message: '刪除留言時發生錯誤',
      },
      requestId,
    };
    return c.json(errPayload, 500);
  }
});
