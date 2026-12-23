import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppRouter } from '@/router';
import EvaluationView from '@/views/EvaluationView.vue';
import WorkspaceView from '@/views/WorkspaceView.vue';

describe('SafeAgent 2.0 Phase 2 — Hybrid Workspace Panels & Research Comparison UI', () => {
  beforeEach(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
    setActivePinia(createPinia());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('WorkspaceView renders Hybrid AI transparency panels and runs standalone ML classification', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          serviceAvailable: true,
          modelVersion: 'hazard-ovr-lr-20261223-s42',
          datasetVersion: 'ds-v1-test',
          readinessStatus: 'dev_only_insufficient_data',
          uncertaintyStatus: 'high_uncertainty_dev_model',
          threshold: 0.45,
          predictions: [
            {
              hazardId: 'HAZ-01',
              hazardName: '高處墜落',
              classificationScore: 0.68,
              predicted: true,
              trainedSupportCount: 2,
              isCriticalHazard: true,
            },
          ],
          predictedHazardIds: ['HAZ-01'],
          scoreInterpretationNotice: '分類分數不得直接解釋為職災發生機率或正式 5×5 風險矩陣分數。',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', mockFetch);

    const router = createAppRouter();
    const wrapper = mount(WorkspaceView, {
      global: { plugins: [router] },
    });

    expect(wrapper.find('[data-testid="hybrid-transparency-panel"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="workspace-ml-panel"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="workspace-rule-engine-panel"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="workspace-rag-evidence-panel"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="workspace-human-review-panel"]').exists()).toBe(true);

    await wrapper.get('[data-testid="workspace-input"]').setValue('勞工於屋頂檢修排氣風車未掛安全帶');
    await wrapper.get('[data-testid="run-ml-only-btn"]').trigger('click');
    await flushPromises();

    const mlPanelText = wrapper.get('[data-testid="workspace-ml-panel"]').text();
    expect(mlPanelText).toContain('hazard-ovr-lr-20261223-s42');
    expect(mlPanelText).toContain('HAZ-01 高處墜落');
    expect(mlPanelText).toContain('不得直接解釋為職災發生機率');

    await wrapper.get('[data-testid="human-review-checkbox"]').setValue(true);
    expect(wrapper.get('[data-testid="workspace-human-review-panel"]').text()).toContain('已人工確認初篩');
  });

  it('EvaluationView switches to Research Comparison tab and renders 4 methods with real vs not_run status', async () => {
    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/evaluation/comparison')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              reportVersion: '2.0-phase2',
              generatedAt: '2026-12-23T11:17:00Z',
              datasetVersion: 'ds-v1-test',
              evaluationSplit: 'test',
              evaluatedSampleCount: 2,
              readinessWarning: '開發測試階段，資料不足。',
              methods: [
                {
                  methodKey: 'baseline_a_llm_only',
                  methodName: 'Baseline A：純 LLM',
                  description: '純 LLM',
                  executionStatus: 'not_run',
                  executedAt: null,
                  sampleCount: 0,
                  precision: null,
                  recall: null,
                  microF1: null,
                  macroF1: null,
                  criticalHazardMissRate: null,
                  regulationCitationAccuracy: null,
                  avgExecutionTimeMs: null,
                  perHazardMetrics: [],
                  notes: ['尚未執行'],
                },
                {
                  methodKey: 'baseline_c_ml_classifier',
                  methodName: 'Baseline C：ML 危害分類模型',
                  description: 'TF-IDF + OVR LR',
                  executionStatus: 'executed',
                  executedAt: '2026-12-23T11:17:00Z',
                  sampleCount: 2,
                  precision: 0.25,
                  recall: 0.2,
                  microF1: 0.2222,
                  macroF1: 0.1333,
                  criticalHazardMissRate: 0.75,
                  regulationCitationAccuracy: null,
                  avgExecutionTimeMs: 2.5,
                  perHazardMetrics: [
                    {
                      hazardId: 'HAZ-01',
                      hazardName: '高處墜落',
                      support: 1,
                      precision: 0.5,
                      recall: 0.5,
                      f1: 0.5,
                    },
                  ],
                  notes: ['真實測試結果'],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            hasExecutedRun: false,
            executedAt: null,
            model: null,
            benchmarkCases: [],
            criteriaMetrics: [],
            caseResults: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });
    vi.stubGlobal('fetch', mockFetch);

    const wrapper = mount(EvaluationView);
    await flushPromises();
    await wrapper.get('[data-testid="tab-research-comparison"]').trigger('click');
    await flushPromises();

    const tableText = wrapper.get('[data-testid="research-comparison-table"]').text();
    expect(tableText).toContain('Baseline A：純 LLM');
    expect(tableText).toContain('尚未執行');
    expect(tableText).toContain('Baseline C：ML 危害分類模型');
    expect(tableText).toContain('22.2%');
    expect(tableText).toContain('75.0%');
    expect(wrapper.get('[data-testid="per-hazard-metrics-panel"]').text()).toContain('HAZ-01 高處墜落');
  });
});
