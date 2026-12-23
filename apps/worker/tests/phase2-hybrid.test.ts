import type {
  MlDatasetStatsResponse,
  MlModelStatusResponse,
  MlPredictResponse,
  ResearchComparisonReport,
} from '@safeagent/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildHybridAnalysisBreakdown } from '../src/agent/responses-client';
import { createApp } from '../src/index';
import { computeResearchMethodMetrics } from '../src/services/evaluation.service';
import { executeSafetyToolAsync } from '../src/tools/safety-tools';

const defaultEnv = {
  APP_VERSION: '0.1.0',
  AGENT_ENABLED: 'false',
  ALLOWED_ORIGINS: 'http://localhost:5173',
  OPENAI_API_KEY: 'sk-test-secret-phase2',
};

describe('SafeAgent 2.0 Phase 2 — ML API, Hybrid Discrepancy Guard & Research Comparison', () => {
  const app = createApp();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('GET /api/ml/status and POST /api/ml/hazard/predict report unavailable honestly without fabricating scores', async () => {
    const statusRes = await app.request('/api/ml/status', { method: 'GET' }, defaultEnv);
    expect(statusRes.status).toBe(200);
    const status = (await statusRes.json()) as MlModelStatusResponse;
    expect(status.serviceAvailable).toBe(false);
    expect(status.readinessStatus).toBe('unavailable');
    expect(status.modelLoaded).toBe(false);

    const predRes = await app.request(
      '/api/ml/hazard/predict',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenarioText: '勞工於高度 4 公尺屋頂更換排氣風車皮帶' }),
      },
      defaultEnv,
    );
    expect(predRes.status).toBe(200);
    const pred = (await predRes.json()) as MlPredictResponse;
    expect(pred.serviceAvailable).toBe(false);
    expect(pred.predictions).toEqual([]);
    expect(pred.uncertaintyStatus).toBe('unavailable');
    expect(pred.scoreInterpretationNotice).toContain('不得直接解釋為職災發生機率');
  });

  it('GET /api/ml/dataset/stats returns verified JSONL repository statistics and leakage check', async () => {
    const statsRes = await app.request('/api/ml/dataset/stats', { method: 'GET' }, defaultEnv);
    expect(statsRes.status).toBe(200);
    const stats = (await statsRes.json()) as MlDatasetStatsResponse;
    expect(stats.approvedRecords).toBe(8);
    expect(stats.pendingRecords).toBe(1);
    expect(stats.byHazardApproved.length).toBe(10);
    expect(stats.dataLeakageCheckPassed).toBe(true);
    expect(stats.readinessStatus).toBe('dev_only_insufficient_data');
  });

  it('predict_hazards_ml tool proxies real ML service response and records model version in trace', async () => {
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
              classificationScore: 0.72,
              predicted: true,
              trainedSupportCount: 1,
              isCriticalHazard: true,
            },
          ],
          predictedHazardIds: ['HAZ-01'],
          scoreInterpretationNotice: '分類分數不得直接解釋為職災發生機率或正式風險矩陣分數。',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const toolRes = await executeSafetyToolAsync(
      'predict_hazards_ml',
      JSON.stringify({ scenarioText: '屋頂防颱加固未戴安全帶', workType: '高處與屋頂作業' }),
      'call_ml_1',
      [],
      [],
      { mlApiBaseUrl: 'http://127.0.0.1:8001', fetchImpl: mockFetch },
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(toolRes.traceItem.toolName).toBe('predict_hazards_ml');
    expect(toolRes.traceItem.outputSummary).toContain('hazard-ovr-lr-20261223-s42');
    expect(toolRes.traceItem.outputSummary).toContain('HAZ-01');
  });

  it('buildHybridAnalysisBreakdown flags ML vs Rule Engine discrepancies without dropping critical hazards', () => {
    const breakdown = buildHybridAnalysisBreakdown({
      mlPrediction: {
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
            classificationScore: 0.65,
            predicted: true,
            trainedSupportCount: 2,
            isCriticalHazard: true,
          },
          {
            hazardId: 'HAZ-03',
            hazardName: '感電',
            classificationScore: 0.18,
            predicted: false,
            trainedSupportCount: 1,
            isCriticalHazard: true,
          },
        ],
        predictedHazardIds: ['HAZ-01'],
        scoreInterpretationNotice: '分類分數非機率。',
      },
      ruleEngineResult: {
        matchedRelationsCount: 1,
        matchedRulesCount: 2,
        candidateHazardIds: ['HAZ-01', 'HAZ-03'],
        mandatoryChecks: ['確認停電檢電與上鎖掛牌'],
        matchedRuleTitles: ['電氣作業停電檢電與漏電防護必要檢查規則'],
      },
      ragEvidence: [],
    });

    expect(breakdown.discrepancies.length).toBe(1);
    expect(breakdown.discrepancies[0]?.hazardId).toBe('HAZ-03');
    expect(breakdown.discrepancies[0]?.detectedBy).toBe('rule_only');
    expect(breakdown.discrepancies[0]?.isCriticalHazard).toBe(true);
    expect(breakdown.humanReviewStatus.status).toBe('pending_human_review');
  });

  it('GET /api/evaluation/comparison returns real Baseline C report and honest not_run status for unexecuted LLM baselines', async () => {
    const res = await app.request('/api/evaluation/comparison', { method: 'GET' }, defaultEnv);
    expect(res.status).toBe(200);
    const data = (await res.json()) as ResearchComparisonReport;
    expect(data.methods.length).toBe(4);
    const mlMethod = data.methods.find((m) => m.methodKey === 'baseline_c_ml_classifier');
    const llmOnly = data.methods.find((m) => m.methodKey === 'baseline_a_llm_only');
    expect(mlMethod?.executionStatus).toBe('executed');
    expect(mlMethod?.perHazardMetrics.length).toBe(10);
    expect(llmOnly?.executionStatus).toBe('not_run');
    expect(llmOnly?.microF1).toBeNull();
  });

  it('computeResearchMethodMetrics accurately computes Precision, Recall, Micro/Macro F1, Critical Miss Rate and citation accuracy', () => {
    const result = computeResearchMethodMetrics({
      methodKey: 'proposed_hybrid_ai',
      methodName: 'Proposed Method：Hybrid AI',
      description: 'Test',
      includeRegulationAccuracy: true,
      entries: [
        {
          record: {
            id: 'r1',
            title: '屋頂墜落',
            workType: '高處與屋頂作業',
            scenarioText: '屋頂未設安全網且無安全帶。',
            hazardIds: ['HAZ-01', 'HAZ-02'],
            missingInfo: [],
            verifiedLawArticleIds: ['N0060001:2025-12-19:art-6'],
            dataSourceType: 'public_case',
            split: 'test',
            reviewStatus: 'approved',
            reviewerNote: '',
            source: { title: '職安署', officialUrl: 'https://www.osha.gov.tw/', version: '1.0.0' },
            createdAt: '2026-12-23T00:00:00Z',
            updatedAt: '2026-12-23T00:00:00Z',
          },
          predictedHazardIds: ['HAZ-01', 'HAZ-02'],
          citedText: '依據職業安全衛生法第6條雇主應有防墜設備。',
          durationMs: 320,
        },
      ],
    });

    expect(result.precision).toBe(1);
    expect(result.recall).toBe(1);
    expect(result.microF1).toBe(1);
    expect(result.criticalHazardMissRate).toBe(0);
    expect(result.regulationCitationAccuracy).toBe(1);
  });
});
