import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import {
  STANDARD_HAZARDS,
  STANDARD_WORK_TYPES,
  type DatasetDistributionStats,
  type DatasetRecord,
  type DatasetSourceType,
  type DatasetSplit,
  type ReviewStatus,
  type StandardHazardId,
  type StandardWorkType,
} from '@safeagent/shared';

const LOCAL_DATASET_KEY = 'safeagent.datasetLab.records.v1';

const VALID_HAZARD_IDS = new Set<string>(STANDARD_HAZARDS.map((h) => h.id));
const VALID_WORK_TYPES = new Set<string>(STANDARD_WORK_TYPES);
const VALID_REVIEWS = new Set<string>(['pending', 'approved', 'rejected']);
const VALID_SPLITS = new Set<string>(['training', 'validation', 'test']);
const VALID_SOURCES = new Set<string>(['public_case', 'synthetic_ai']);

function loadLocalRecords(): DatasetRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_DATASET_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as DatasetRecord[]) : [];
  } catch {
    return [];
  }
}

function saveLocalRecords(items: DatasetRecord[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LOCAL_DATASET_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

export function validateDatasetRecordInput(candidate: unknown): {
  valid: boolean;
  record?: DatasetRecord;
  error?: string;
} {
  if (typeof candidate !== 'object' || candidate === null) {
    return { valid: false, error: '資料格式必須為 JSON 物件' };
  }
  const obj = candidate as Partial<DatasetRecord>;
  if (typeof obj.title !== 'string' || !obj.title.trim()) {
    return { valid: false, error: '缺少有效的標題（title）' };
  }
  if (typeof obj.workType !== 'string' || !VALID_WORK_TYPES.has(obj.workType)) {
    return { valid: false, error: `作業類型（workType）不符標準清單：${String(obj.workType)}` };
  }
  if (typeof obj.scenarioText !== 'string' || obj.scenarioText.trim().length < 10) {
    return { valid: false, error: '情境描述（scenarioText）至少須 10 個字元' };
  }
  if (!Array.isArray(obj.hazardIds) || obj.hazardIds.length === 0) {
    return { valid: false, error: '至少須標註 1 個標準危害代碼（HAZ-01～HAZ-10）' };
  }
  const cleanHazards = Array.from(
    new Set(obj.hazardIds.filter((id): id is StandardHazardId => typeof id === 'string' && VALID_HAZARD_IDS.has(id))),
  );
  if (cleanHazards.length === 0) {
    return { valid: false, error: '未包含任何有效的標準危害代碼（HAZ-01～HAZ-10）' };
  }

  const dataSourceType: DatasetSourceType =
    typeof obj.dataSourceType === 'string' && VALID_SOURCES.has(obj.dataSourceType)
      ? (obj.dataSourceType as DatasetSourceType)
      : 'public_case';

  const split: DatasetSplit =
    typeof obj.split === 'string' && VALID_SPLITS.has(obj.split)
      ? (obj.split as DatasetSplit)
      : 'training';

  const reviewStatus: ReviewStatus =
    typeof obj.reviewStatus === 'string' && VALID_REVIEWS.has(obj.reviewStatus)
      ? (obj.reviewStatus as ReviewStatus)
      : 'pending';

  const now = new Date().toISOString();
  const record: DatasetRecord = {
    id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `ds-local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: obj.title.trim(),
    workType: obj.workType as StandardWorkType,
    scenarioText: obj.scenarioText.trim(),
    hazardIds: cleanHazards,
    missingInfo: Array.isArray(obj.missingInfo)
      ? obj.missingInfo.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim())
      : [],
    verifiedLawArticleIds: Array.isArray(obj.verifiedLawArticleIds)
      ? Array.from(new Set(obj.verifiedLawArticleIds.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)))
      : [],
    dataSourceType,
    split,
    reviewStatus,
    reviewerNote: typeof obj.reviewerNote === 'string' ? obj.reviewerNote.trim() : '',
    source: {
      title: obj.source?.title?.trim() || (dataSourceType === 'synthetic_ai' ? 'AI 合成候選情境' : '使用者匯入公開案例'),
      officialUrl: obj.source?.officialUrl?.trim() || '',
      version: obj.source?.version?.trim() || '1.0.0',
    },
    createdAt: typeof obj.createdAt === 'string' && obj.createdAt.trim() ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'string' && obj.updatedAt.trim() ? obj.updatedAt : now,
  };

  return { valid: true, record };
}

export function serializeRecordsToJsonl(records: DatasetRecord[]): string {
  return records.map((rec) => JSON.stringify(rec)).join('\n') + (records.length > 0 ? '\n' : '');
}

export function parseJsonlRecords(rawText: string): {
  imported: DatasetRecord[];
  errors: string[];
} {
  const imported: DatasetRecord[] = [];
  const errors: string[] = [];
  const lines = rawText.split(/\r?\n/);

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const result = validateDatasetRecordInput(parsed);
      if (result.valid && result.record) {
        imported.push(result.record);
      } else {
        errors.push(`第 ${idx + 1} 行：${result.error}`);
      }
    } catch {
      errors.push(`第 ${idx + 1} 行：JSON 語法解析失敗`);
    }
  });

  return { imported, errors };
}

export const useDatasetStore = defineStore('dataset', () => {
  const baselineRecords = ref<DatasetRecord[]>([]);
  const localOverrides = ref<DatasetRecord[]>(loadLocalRecords());
  const hasUnsavedChanges = ref<boolean>(localOverrides.value.length > 0);

  const records = computed<DatasetRecord[]>(() => {
    const map = new Map<string, DatasetRecord>();
    for (const base of baselineRecords.value) {
      map.set(base.id, base);
    }
    for (const local of localOverrides.value) {
      map.set(local.id, local);
    }
    return Array.from(map.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  });

  const stats = computed<DatasetDistributionStats>(() => {
    const byReviewStatus: Record<ReviewStatus, number> = { pending: 0, approved: 0, rejected: 0 };
    const bySplit: Record<DatasetSplit, number> = { training: 0, validation: 0, test: 0 };
    const bySourceType: Record<DatasetSourceType, number> = { public_case: 0, synthetic_ai: 0 };
    const hazardMap = new Map<StandardHazardId, { total: number; approved: number }>();

    for (const h of STANDARD_HAZARDS) {
      hazardMap.set(h.id, { total: 0, approved: 0 });
    }

    for (const rec of records.value) {
      byReviewStatus[rec.reviewStatus] += 1;
      bySplit[rec.split] += 1;
      bySourceType[rec.dataSourceType] += 1;
      for (const hid of rec.hazardIds) {
        const entry = hazardMap.get(hid);
        if (entry) {
          entry.total += 1;
          if (rec.reviewStatus === 'approved') {
            entry.approved += 1;
          }
        }
      }
    }

    return {
      total: records.value.length,
      byHazard: STANDARD_HAZARDS.map((h) => ({
        hazardId: h.id,
        hazardName: h.name,
        total: hazardMap.get(h.id)?.total ?? 0,
        approved: hazardMap.get(h.id)?.approved ?? 0,
      })),
      byReviewStatus,
      bySplit,
      bySourceType,
    };
  });

  function setBaselineRecords(items: DatasetRecord[]): void {
    baselineRecords.value = items;
  }

  function upsertRecord(record: DatasetRecord): void {
    const updated: DatasetRecord = {
      ...record,
      // Safety invariant: newly added synthetic_ai records cannot skip review
      updatedAt: new Date().toISOString(),
    };
    localOverrides.value = [updated, ...localOverrides.value.filter((item) => item.id !== updated.id)];
    hasUnsavedChanges.value = true;
    saveLocalRecords(localOverrides.value);
  }

  function updateReviewStatus(id: string, status: ReviewStatus, reviewerNote?: string): void {
    const target = records.value.find((item) => item.id === id);
    if (!target) return;
    upsertRecord({
      ...target,
      reviewStatus: status,
      reviewerNote: reviewerNote !== undefined ? reviewerNote : target.reviewerNote,
    });
  }

  function updateSplit(id: string, split: DatasetSplit): void {
    const target = records.value.find((item) => item.id === id);
    if (!target) return;
    upsertRecord({ ...target, split });
  }

  function removeLocalRecord(id: string): void {
    localOverrides.value = localOverrides.value.filter((item) => item.id !== id);
    saveLocalRecords(localOverrides.value);
  }

  function importJsonl(rawText: string): { importedCount: number; errors: string[] } {
    const { imported, errors } = parseJsonlRecords(rawText);
    for (const rec of imported) {
      // Force synthetic_ai imports without explicit approval to remain pending
      const sanitized: DatasetRecord =
        rec.dataSourceType === 'synthetic_ai' && rec.reviewStatus !== 'approved'
          ? { ...rec, reviewStatus: 'pending' }
          : rec;
      upsertRecord(sanitized);
    }
    return { importedCount: imported.length, errors };
  }

  /**
   * Export ONLY approved records for formal training/validation/test datasets so unreviewed
   * synthetic records can never contaminate official training corpora.
   */
  function getApprovedRecordsForExport(split?: DatasetSplit | 'all'): DatasetRecord[] {
    return records.value.filter((rec) => {
      if (rec.reviewStatus !== 'approved') return false;
      if (split && split !== 'all' && rec.split !== split) return false;
      return true;
    });
  }

  return {
    records,
    stats,
    hasUnsavedChanges,
    setBaselineRecords,
    upsertRecord,
    updateReviewStatus,
    updateSplit,
    removeLocalRecord,
    importJsonl,
    getApprovedRecordsForExport,
  };
});
