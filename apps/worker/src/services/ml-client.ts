import {
  STANDARD_HAZARDS,
  type MlDatasetStatsResponse,
  type MlModelStatusResponse,
  type MlPredictResponse,
  type StandardHazardId,
} from '@safeagent/shared';
import { defaultKnowledgeRepositories } from '../repositories/json-knowledge.repository';

export const ML_SCORE_INTERPRETATION_NOTICE =
  '分類分數（0～1）僅反映作業描述文字特徵與訓練樣本的分類器傾向強度，絕不得直接解釋為職災發生機率或正式 5×5 風險矩陣分數。';

export const CRITICAL_HAZARD_IDS = new Set<StandardHazardId>([
  'HAZ-01',
  'HAZ-03',
  'HAZ-04',
  'HAZ-05',
  'HAZ-06',
  'HAZ-07',
  'HAZ-08',
]);

const ML_REQUEST_TIMEOUT_MS = 5000;

function normalizeBaseUrl(raw?: string): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  return trimmed.replace(/\/+$/, '');
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  timeoutMs = ML_REQUEST_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`ML API HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timeoutId);
  }
}

export function buildUnavailableMlStatus(reason: string): MlModelStatusResponse {
  return {
    serviceAvailable: false,
    modelLoaded: false,
    readinessStatus: 'unavailable',
    modelVersion: null,
    datasetVersion: null,
    trainedAt: null,
    randomSeed: null,
    approvedSamplesCount: 0,
    activeLabelCount: 0,
    totalLabelCount: STANDARD_HAZARDS.length,
    threshold: 0.45,
    warningMessage: reason,
  };
}

export function buildUnavailableMlPrediction(reason: string): MlPredictResponse {
  return {
    serviceAvailable: false,
    modelVersion: null,
    datasetVersion: null,
    readinessStatus: 'unavailable',
    uncertaintyStatus: 'unavailable',
    threshold: 0.45,
    predictions: [],
    predictedHazardIds: [],
    scoreInterpretationNotice: ML_SCORE_INTERPRETATION_NOTICE,
    warningMessage: reason,
  };
}

export async function fetchMlModelStatus(
  mlApiBaseUrl?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MlModelStatusResponse> {
  const base = normalizeBaseUrl(mlApiBaseUrl);
  if (!base) {
    return buildUnavailableMlStatus(
      '尚未設定 ML_API_BASE_URL（例如本機 http://127.0.0.1:8001），ML 危害分類服務目前不可用，系統不會以虛構分數替代。',
    );
  }
  try {
    return await fetchJsonWithTimeout<MlModelStatusResponse>(
      `${base}/api/ml/status`,
      { method: 'GET' },
      fetchImpl,
    );
  } catch {
    return buildUnavailableMlStatus(
      `無法連線至 ML 模型服務（${base}），請確認本機 FastAPI 服務已啟動（uvicorn api:app --app-dir ml --port 8001）。`,
    );
  }
}

export async function fetchMlDatasetStats(
  mlApiBaseUrl?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MlDatasetStatsResponse> {
  const base = normalizeBaseUrl(mlApiBaseUrl);
  if (base) {
    try {
      return await fetchJsonWithTimeout<MlDatasetStatsResponse>(
        `${base}/api/ml/dataset/stats`,
        { method: 'GET' },
        fetchImpl,
      );
    } catch {
      // Fall back to verified Phase 1 repository stats so dataset statistics remain truthful even when FastAPI is offline.
    }
  }

  const allRecords = await defaultKnowledgeRepositories.datasets.listRecords();
  const stats = await defaultKnowledgeRepositories.datasets.getDistributionStats(allRecords);
  const approvedRecords = allRecords.filter((r) => r.reviewStatus === 'approved');
  const uniqueGroups = new Set(approvedRecords.map((r) => r.caseGroupId || r.id)).size;

  const trainGroups = new Set(approvedRecords.filter((r) => r.split === 'training').map((r) => r.caseGroupId || r.id));
  const valGroups = new Set(approvedRecords.filter((r) => r.split === 'validation').map((r) => r.caseGroupId || r.id));
  const testGroups = new Set(approvedRecords.filter((r) => r.split === 'test').map((r) => r.caseGroupId || r.id));

  let leakageOk = true;
  for (const g of trainGroups) {
    if (valGroups.has(g) || testGroups.has(g)) leakageOk = false;
  }
  for (const g of valGroups) {
    if (testGroups.has(g)) leakageOk = false;
  }

  const approvedCount = stats.byReviewStatus.approved;
  const scarce = stats.byHazard.filter((h) => h.approved < 5);
  const readinessStatus =
    approvedCount === 0
      ? 'not_trained'
      : approvedCount < 50 || scarce.length > 0
        ? 'dev_only_insufficient_data'
        : 'ready';

  return {
    datasetVersion: `repo-jsonl-${allRecords.length}rec`,
    totalRecords: stats.total,
    approvedRecords: approvedCount,
    pendingRecords: stats.byReviewStatus.pending,
    rejectedRecords: stats.byReviewStatus.rejected,
    bySourceType: stats.bySourceType,
    bySplit: stats.bySplit,
    byHazardApproved: stats.byHazard.map((h) => ({
      hazardId: h.hazardId,
      hazardName: h.hazardName,
      count: h.approved,
    })),
    uniqueCaseGroups: uniqueGroups,
    dataLeakageCheckPassed: leakageOk,
    readinessStatus,
    readinessNote:
      readinessStatus === 'ready'
        ? `已達基礎樣本量門檻（${approvedCount} 筆已審核資料）。`
        : `目前僅有 ${approvedCount} 筆已審核資料（建議正式門檻 >= 50 筆且每類 >= 5 筆），僅供開發測試流程驗證，不得宣稱模型已具備專業辨識能力。`,
  };
}

export async function requestMlHazardPrediction(
  params: {
    scenarioText: string;
    workType?: string;
    threshold?: number;
  },
  mlApiBaseUrl?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<MlPredictResponse> {
  const base = normalizeBaseUrl(mlApiBaseUrl);
  if (!base) {
    return buildUnavailableMlPrediction(
      '尚未設定 ML_API_BASE_URL，ML 危害分類模型目前不可用（未產生任何虛構分數）。',
    );
  }
  try {
    return await fetchJsonWithTimeout<MlPredictResponse>(
      `${base}/api/ml/hazard/predict`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenarioText: params.scenarioText,
          workType: params.workType ?? '',
          ...(typeof params.threshold === 'number' ? { threshold: params.threshold } : {}),
        }),
      },
      fetchImpl,
    );
  } catch {
    return buildUnavailableMlPrediction(
      `ML 模型服務（${base}）目前無法連線或回應逾時，未產生任何虛構模型分數。`,
    );
  }
}
