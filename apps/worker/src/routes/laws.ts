import { Hono } from 'hono';
import type {
  ApiErrorResponse,
  LawEffectiveStatus,
  OfficialLawArticlesResponse,
  OfficialLawsListResponse,
} from '@safeagent/shared';
import { defaultKnowledgeRepositories } from '../repositories/json-knowledge.repository';
import type { WorkerEnv } from '../types/env';

export const lawRoutes = new Hono<WorkerEnv>();

const VALID_EFFECTIVE_STATUSES = new Set<LawEffectiveStatus>([
  'effective',
  'not_yet_effective',
  'unknown',
]);

lawRoutes.get('/laws', async (c) => {
  const items = await defaultKnowledgeRepositories.laws.listLaws();
  const payload: OfficialLawsListResponse = {
    items,
    total: items.length,
  };
  return c.json(payload, 200);
});

lawRoutes.get('/laws/:pcode/articles', async (c) => {
  const requestId = c.get('requestId');
  const pcode = c.req.param('pcode').trim().toUpperCase();
  const doc = await defaultKnowledgeRepositories.laws.getLawDocument(pcode);

  if (!doc) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'LAW_NOT_FOUND',
        message: `查無已匯入之官方法規代碼：${pcode}`,
      },
      requestId,
    };
    return c.json(errPayload, 404);
  }

  const q = c.req.query('q');
  const chapter = c.req.query('chapter');
  const articleNo = c.req.query('articleNo');
  const versionId = c.req.query('versionId');
  const rawEff = c.req.query('effectiveStatus') as LawEffectiveStatus | undefined;
  const effectiveStatus = rawEff && VALID_EFFECTIVE_STATUSES.has(rawEff) ? rawEff : undefined;

  const items = await defaultKnowledgeRepositories.laws.searchArticles({
    pcode,
    query: q,
    chapter,
    articleNo,
    versionId,
    effectiveStatus,
    limit: 200,
  });

  const summary = (await defaultKnowledgeRepositories.laws.listLaws()).find((l) => l.pcode === pcode)!;
  const payload: OfficialLawArticlesResponse = {
    law: summary,
    versions: doc.versions,
    items,
    total: items.length,
  };
  return c.json(payload, 200);
});

lawRoutes.get('/laws/:pcode/articles/:articleNo', async (c) => {
  const requestId = c.get('requestId');
  const pcode = c.req.param('pcode').trim().toUpperCase();
  const articleNo = c.req.param('articleNo').trim();
  const versionId = c.req.query('versionId');

  const article = await defaultKnowledgeRepositories.laws.lookupArticle({
    pcode,
    articleNo,
    versionId,
  });

  if (!article) {
    const errPayload: ApiErrorResponse = {
      error: {
        code: 'LAW_ARTICLE_NOT_FOUND',
        message: `查無 ${pcode} 之第 ${articleNo} 條官方條文，請確認條號是否正確`,
      },
      requestId,
    };
    return c.json(errPayload, 404);
  }

  return c.json(article, 200);
});

lawRoutes.get('/v2/hazard-relations', async (c) => {
  const workType = c.req.query('workType');
  const hazardId = c.req.query('hazardId');
  const query = c.req.query('q');

  const items = await defaultKnowledgeRepositories.hazardRelations.listRelations({
    workType,
    hazardId,
    query,
  });
  return c.json({ items, total: items.length }, 200);
});

lawRoutes.get('/v2/safety-rules', async (c) => {
  const workType = c.req.query('workType');
  const hazardId = c.req.query('hazardId');
  const query = c.req.query('q');

  const items = await defaultKnowledgeRepositories.safetyRules.listRules({
    workType,
    hazardId,
    query,
  });
  return c.json({ items, total: items.length }, 200);
});
