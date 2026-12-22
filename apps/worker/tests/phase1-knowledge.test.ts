import fs from 'node:fs';
import path from 'node:path';
import type {
  DatasetListResponse,
  DatasetSuggestResponse,
  OfficialLawArticle,
  OfficialLawArticlesResponse,
  OfficialLawsListResponse,
} from '@safeagent/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/index';
import { defaultKnowledgeRepositories } from '../src/repositories/json-knowledge.repository';
import { executeSafetyToolAsync } from '../src/tools/safety-tools';

const defaultEnv = {
  APP_VERSION: '0.1.0',
  AGENT_ENABLED: 'false',
  ALLOWED_ORIGINS: 'http://localhost:5173',
  OPENAI_API_KEY: 'sk-test-secret-phase1',
};

describe('SafeAgent 2.0 Phase 1 — Official Laws, Rules, Repository & Dataset API', () => {
  const app = createApp();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('imports and serves verified N0060001 Occupational Safety and Health Act articles via /api/laws', async () => {
    const listRes = await app.request('/api/laws', { method: 'GET' }, defaultEnv);
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as OfficialLawsListResponse;
    expect(listData.total).toBeGreaterThanOrEqual(1);
    const osh = listData.items.find((item) => item.pcode === 'N0060001');
    expect(osh).toBeTruthy();
    expect(osh?.articleCount).toBeGreaterThanOrEqual(55);

    const artRes = await app.request('/api/laws/N0060001/articles/6', { method: 'GET' }, defaultEnv);
    expect(artRes.status).toBe(200);
    const art6 = (await artRes.json()) as OfficialLawArticle;
    expect(art6.pcode).toBe('N0060001');
    expect(art6.articleNoNormalized).toBe('6');
    expect(art6.content).toContain('雇主');
    expect(art6.sourceUrl).toMatch(/^https:\/\/law\.moj\.gov\.tw/);

    const subArtRes = await app.request('/api/laws/N0060001/articles/15-1', { method: 'GET' }, defaultEnv);
    expect(subArtRes.status).toBe(200);
    const art15_1 = (await subArtRes.json()) as OfficialLawArticle;
    expect(art15_1.articleNoNormalized).toBe('15-1');

    const filterRes = await app.request('/api/laws/N0060001/articles?q=承攬', { method: 'GET' }, defaultEnv);
    expect(filterRes.status).toBe(200);
    const filterData = (await filterRes.json()) as OfficialLawArticlesResponse;
    expect(filterData.items.some((a) => a.articleNoNormalized === '26')).toBe(true);

    const missingRes = await app.request('/api/laws/N0060001/articles/999', { method: 'GET' }, defaultEnv);
    expect(missingRes.status).toBe(404);
  });

  it('lookup_law_article tool performs exact lookup and reports NOT_FOUND honestly when missing', async () => {
    const hit = await executeSafetyToolAsync(
      'lookup_law_article',
      JSON.stringify({ pcode: 'N0060001', articleNo: '第26條' }),
      'call_law_26',
    );
    const hitJson = JSON.parse(hit.outputJson) as { status: string; article: OfficialLawArticle };
    expect(hitJson.status).toBe('FOUND');
    expect(hitJson.article.articleNoNormalized).toBe('26');
    expect(hit.sources[0]?.officialUrl).toContain('law.moj.gov.tw');

    const miss = await executeSafetyToolAsync(
      'lookup_law_article',
      JSON.stringify({ pcode: 'N0060001', articleNo: '第999條' }),
      'call_law_999',
    );
    const missJson = JSON.parse(miss.outputJson) as { status: string; message: string };
    expect(missJson.status).toBe('NOT_FOUND');
    expect(missJson.message).toContain('資料不足');
  });

  it('identify_hazards tool retrieves structured workType relations and mandatory safety rules', async () => {
    const res = await executeSafetyToolAsync(
      'identify_hazards',
      JSON.stringify({
        query: '屋頂',
        workType: '高處與屋頂作業',
        hazardId: 'HAZ-01',
      }),
      'call_haz_v2',
    );
    const parsed = JSON.parse(res.outputJson) as {
      hazardRelations: Array<{ workType: string; hazardIds: string[] }>;
      safetyRules: Array<{ mandatoryChecks: string[] }>;
    };
    expect(parsed.hazardRelations.length).toBeGreaterThan(0);
    expect(parsed.hazardRelations[0]?.hazardIds).toContain('HAZ-01');
    expect(parsed.safetyRules.length).toBeGreaterThan(0);
    expect(parsed.safetyRules[0]?.mandatoryChecks.length).toBeGreaterThan(0);
  });

  it('GET /api/datasets returns distribution stats and matches scenarios.jsonl line-for-line', async () => {
    const res = await app.request('/api/datasets', { method: 'GET' }, defaultEnv);
    expect(res.status).toBe(200);
    const data = (await res.json()) as DatasetListResponse;
    expect(data.items.length).toBeGreaterThanOrEqual(8);
    expect(data.stats.byHazard.length).toBe(10);
    expect(data.storageNotice).toContain('JSONL');

    // Ensure scenarios.jsonl and repository seed remain strictly synchronized
    const jsonlPath = path.resolve(process.cwd(), '../../knowledge/datasets/scenarios.jsonl');
    const jsonlLines = fs
      .readFileSync(jsonlPath, 'utf-8')
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);
    expect(jsonlLines.length).toBe(data.items.length);

    const repoRecords = await defaultKnowledgeRepositories.datasets.listRecords();
    expect(repoRecords.length).toBe(jsonlLines.length);
  });

  it('POST /api/datasets/suggest always marks LLM candidates as synthetic_ai + pending and filters unverified articles', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'resp_ds_suggest_1',
          model: 'gpt-4.1-mini',
          output_text: JSON.stringify({
            title: '冷卻水塔高處管線維修候選情境',
            scenarioText: '維修人員於距離地面 4 公尺之冷卻水塔平台拆換閥門，平台護欄部分拆除且未配置安全母索。',
            hazardIds: ['HAZ-01', 'HAZ-02'],
            missingInfo: ['是否佩戴 CNS 安全帶', '下方是否設有警戒區'],
            candidateArticleNos: ['6', '26', '9999'],
            rationale: '測試合成情境生成與條號驗證。',
          }),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', mockFetch);

    const res = await app.request(
      '/api/datasets/suggest',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workType: '高處與屋頂作業',
          topicHint: '冷卻水塔',
        }),
      },
      { ...defaultEnv, AGENT_ENABLED: 'true' },
    );

    expect(res.status).toBe(200);
    const data = (await res.json()) as DatasetSuggestResponse;
    expect(data.candidate.dataSourceType).toBe('synthetic_ai');
    expect(data.candidate.reviewStatus).toBe('pending');
    expect(data.candidate.verifiedLawArticleIds).toContain('N0060001:2025-12-19:art-6');
    expect(data.candidate.verifiedLawArticleIds).toContain('N0060001:2025-12-19:art-26');
    // Non-existent article 9999 must be filtered out
    expect(data.candidate.verifiedLawArticleIds.some((id) => id.includes('9999'))).toBe(false);
  });
});
