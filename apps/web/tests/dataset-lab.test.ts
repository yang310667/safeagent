import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serializeRecordsToJsonl, useDatasetStore } from '@/stores/dataset';
import DatasetLabView from '@/views/DatasetLabView.vue';
import KnowledgeView from '@/views/KnowledgeView.vue';

describe('SafeAgent 2.0 Phase 1 — Dataset Lab & Official Law Viewer', () => {
  beforeEach(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
    setActivePinia(createPinia());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('prevents unreviewed synthetic records from entering approved formal training export', () => {
    const store = useDatasetStore();
    store.setBaselineRecords([
      {
        id: 'ds-base-approved',
        title: '已核准公開案例',
        workType: '高處與屋頂作業',
        scenarioText: '勞工於高度 3 公尺屋頂作業未佩戴安全帶，具墜落風險。',
        hazardIds: ['HAZ-01'],
        missingInfo: ['風速條件'],
        verifiedLawArticleIds: ['N0060001:2025-12-19:art-6'],
        dataSourceType: 'public_case',
        split: 'training',
        reviewStatus: 'approved',
        reviewerNote: '已審核',
        source: { title: '職安署', officialUrl: 'https://www.osha.gov.tw/', version: '1.0.0' },
        createdAt: '2026-12-22T00:00:00Z',
        updatedAt: '2026-12-22T00:00:00Z',
      },
      {
        id: 'ds-base-pending-synth',
        title: '待審核合成情境',
        workType: '機械設備維修保養',
        scenarioText: '合成情境：產線輸送帶檢修未上鎖掛牌，有捲夾危害風險。',
        hazardIds: ['HAZ-04'],
        missingInfo: ['LOTO 狀態'],
        verifiedLawArticleIds: ['N0060001:2025-12-19:art-6'],
        dataSourceType: 'synthetic_ai',
        split: 'training',
        reviewStatus: 'pending',
        reviewerNote: '待審核',
        source: { title: 'AI 合成', officialUrl: '', version: '1.0.0' },
        createdAt: '2026-12-22T00:00:00Z',
        updatedAt: '2026-12-22T00:00:00Z',
      },
    ]);

    const formalBefore = store.getApprovedRecordsForExport('training');
    expect(formalBefore.map((r) => r.id)).toEqual(['ds-base-approved']);

    // Approve manually -> now eligible for export
    store.updateReviewStatus('ds-base-pending-synth', 'approved');
    const formalAfter = store.getApprovedRecordsForExport('training');
    expect(formalAfter.length).toBe(2);

    // JSONL round-trip
    const jsonl = serializeRecordsToJsonl(formalAfter);
    const importRes = store.importJsonl(jsonl);
    expect(importRes.errors).toEqual([]);
    expect(importRes.importedCount).toBe(2);
  });

  it('DatasetLabView loads records, enforces storage warning, adds new scenario, and updates review status', async () => {
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/datasets')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: 'ds-1',
                  title: '基準高處作業情境',
                  workType: '高處與屋頂作業',
                  scenarioText: '勞工於高度 4 公尺施工架作業未勾掛安全帶。',
                  hazardIds: ['HAZ-01', 'HAZ-02'],
                  missingInfo: ['施工架錨定狀態'],
                  verifiedLawArticleIds: ['N0060001:2025-12-19:art-6'],
                  dataSourceType: 'public_case',
                  split: 'training',
                  reviewStatus: 'pending',
                  reviewerNote: '',
                  source: { title: '職安署', officialUrl: 'https://www.osha.gov.tw/', version: '1.0.0' },
                  createdAt: '2026-12-22T00:00:00Z',
                  updatedAt: '2026-12-22T00:00:00Z',
                },
              ],
              stats: {
                total: 1,
                byHazard: [],
                byReviewStatus: { pending: 1, approved: 0, rejected: 0 },
                bySplit: { training: 1, validation: 0, test: 0 },
                bySourceType: { public_case: 1, synthetic_ai: 0 },
              },
              storageNotice: '本機瀏覽器暫存，請匯出 JSONL 保存。',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            law: {
              pcode: 'N0060001',
              lawName: '職業安全衛生法',
              lawCategory: '法律',
              latestVersionId: 'N0060001@2025-12-19',
              latestAmendedDate: '2025-12-19',
              effectiveStatus: 'effective',
              articleCount: 61,
              officialUrl: 'https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=N0060001',
              importedAt: '2026-12-22T15:40:00Z',
              reviewStatus: 'approved',
            },
            versions: [],
            items: [
              {
                id: 'N0060001:2025-12-19:art-6',
                pcode: 'N0060001',
                lawName: '職業安全衛生法',
                versionId: 'N0060001@2025-12-19',
                chapter: '第二章',
                articleNo: '第 6 條',
                articleNoNormalized: '6',
                content: '雇主應有符合規定之必要安全衛生設備及措施。',
                amendedDate: '2025-12-19',
                effectiveDate: '2026-07-01',
                effectiveStatus: 'effective',
                effectiveNote: '',
                sourceUrl: 'https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=N0060001&flno=6',
                importedAt: '2026-12-22T15:40:00Z',
                reviewStatus: 'approved',
                contentHash: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
              },
            ],
            total: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });
    vi.stubGlobal('fetch', mockFetch);

    const wrapper = mount(DatasetLabView);
    await flushPromises();

    expect(wrapper.get('[data-testid="dataset-storage-notice"]').text()).toContain('JSONL');
    expect(wrapper.get('[data-testid="dataset-records-list"]').text()).toContain('基準高處作業情境');

    // Approve existing pending record
    await wrapper.get('[data-testid="approve-record-ds-1"]').trigger('click');
    expect(wrapper.get('[data-testid="dataset-stats-panel"]').text()).toContain('1');

    // Add a new synthetic scenario -> must stay pending
    await wrapper.get('[data-testid="dataset-title-input"]').setValue('新增電氣配電盤巡檢測試');
    await wrapper.get('[data-testid="dataset-source-type-select"]').setValue('synthetic_ai');
    await wrapper
      .get('[data-testid="dataset-scenario-input"]')
      .setValue('作業人員於低壓配電盤執行測溫巡檢，未確認絕緣防護與斷電狀態。');
    await wrapper.get('[data-testid="hazard-chip-HAZ-03"]').trigger('click');
    await wrapper.get('[data-testid="dataset-create-form"]').trigger('submit');
    await flushPromises();

    expect(wrapper.get('[data-testid="dataset-form-success"]').text()).toContain('JSONL');
    expect(wrapper.get('[data-testid="dataset-records-list"]').text()).toContain('新增電氣配電盤巡檢測試');
  });

  it('KnowledgeView switches to Official XML Law Articles tab and displays verified article details', async () => {
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/laws/N0060001/articles')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              law: {
                pcode: 'N0060001',
                lawName: '職業安全衛生法',
                lawCategory: '法律',
                latestVersionId: 'N0060001@2025-12-19',
                latestAmendedDate: '2025-12-19',
                effectiveStatus: 'effective',
                articleCount: 61,
                officialUrl: 'https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=N0060001',
                importedAt: '2026-12-22T15:40:00Z',
                reviewStatus: 'approved',
              },
              versions: [
                {
                  versionId: 'N0060001@2025-12-19',
                  amendedDate: '2025-12-19',
                  effectiveDate: '2026-07-01',
                  effectiveStatus: 'effective',
                  effectiveNote: '',
                  isLatest: true,
                  articleCount: 61,
                  contentHash: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
                },
              ],
              items: [
                {
                  id: 'N0060001:2025-12-19:art-6',
                  pcode: 'N0060001',
                  lawName: '職業安全衛生法',
                  versionId: 'N0060001@2025-12-19',
                  chapter: '第 二 章 安全衛生設施',
                  articleNo: '第 6 條',
                  articleNoNormalized: '6',
                  content: '雇主對下列事項應有符合規定之必要安全衛生設備及措施。',
                  amendedDate: '2025-12-19',
                  effectiveDate: '2026-07-01',
                  effectiveStatus: 'effective',
                  effectiveNote: '',
                  sourceUrl: 'https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=N0060001&flno=6',
                  importedAt: '2026-12-22T15:40:00Z',
                  reviewStatus: 'approved',
                  contentHash: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
                },
              ],
              total: 1,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ items: [], total: 0, categories: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });
    vi.stubGlobal('fetch', mockFetch);

    const wrapper = mount(KnowledgeView);
    await flushPromises();
    await wrapper.get('[data-testid="tab-official-laws"]').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-testid="official-law-article-detail"]').text()).toContain('第 6 條');
    expect(wrapper.get('[data-testid="official-law-article-detail"]').text()).toContain('N0060001@2025-12-19');
  });
});
