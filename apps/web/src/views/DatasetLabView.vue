<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  STANDARD_HAZARDS,
  STANDARD_WORK_TYPES,
  type DatasetRecord,
  type DatasetSourceType,
  type DatasetSplit,
  type OfficialLawArticle,
  type ReviewStatus,
  type StandardHazardId,
  type StandardWorkType,
} from '@safeagent/shared';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Database,
  Download,
  FileUp,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-vue-next';
import StatusBadge from '@/components/StatusBadge.vue';
import { ApiClientError } from '@/services/api-client';
import { fetchDatasets, requestDatasetSuggestion } from '@/services/datasets.service';
import { fetchOfficialLawArticles } from '@/services/laws.service';
import { serializeRecordsToJsonl, useDatasetStore } from '@/stores/dataset';
import { useSystemStore } from '@/stores/system';

const datasetStore = useDatasetStore();
const systemStore = useSystemStore();

const workTypes = [...STANDARD_WORK_TYPES];
const standardHazards = [...STANDARD_HAZARDS];

const isLoading = ref(false);
const loadError = ref<string | null>(null);
const storageNotice = ref(
  'Phase 1 採用 JSON / JSONL 管理，目前頁面上的新增、編輯與審核狀態僅暫存於本機瀏覽器（尚未寫入雲端資料庫）。請務必定期匯出 JSONL 保存！',
);

const verifiedArticles = ref<OfficialLawArticle[]>([]);
let activeController: AbortController | null = null;

// Filters
const filterStatus = ref<ReviewStatus | 'all'>('all');
const filterSplit = ref<DatasetSplit | 'all'>('all');
const filterSource = ref<DatasetSourceType | 'all'>('all');
const filterHazard = ref<StandardHazardId | 'all'>('all');

// New scenario form
const formTitle = ref('');
const formWorkType = ref<StandardWorkType>('高處與屋頂作業');
const formScenarioText = ref('');
const formHazardIds = ref<StandardHazardId[]>([]);
const formMissingInfoText = ref('');
const formVerifiedArticleIds = ref<string[]>([]);
const formSourceType = ref<DatasetSourceType>('public_case');
const formSplit = ref<DatasetSplit>('training');
const formReviewStatus = ref<ReviewStatus>('pending');
const formSourceTitle = ref('');
const formSourceUrl = ref('');
const formError = ref<string | null>(null);
const formSuccess = ref<string | null>(null);

// AI candidate suggestion
const aiTopicHint = ref('');
const isSuggesting = ref(false);
const aiSuggestNotice = ref<string | null>(null);
const aiSuggestError = ref<string | null>(null);

// JSONL import
const jsonlInputRef = ref<HTMLInputElement | null>(null);
const importMessage = ref<string | null>(null);
const importErrors = ref<string[]>([]);

const isAgentEnabled = computed(() => Boolean(systemStore.config?.agentEnabled));

const filteredRecords = computed<DatasetRecord[]>(() =>
  datasetStore.records.filter((rec) => {
    if (filterStatus.value !== 'all' && rec.reviewStatus !== filterStatus.value) return false;
    if (filterSplit.value !== 'all' && rec.split !== filterSplit.value) return false;
    if (filterSource.value !== 'all' && rec.dataSourceType !== filterSource.value) return false;
    if (filterHazard.value !== 'all' && !rec.hazardIds.includes(filterHazard.value)) return false;
    return true;
  }),
);

const maxHazardCount = computed(() =>
  Math.max(1, ...datasetStore.stats.byHazard.map((item) => item.total)),
);

const coreLawArticles = computed(() => {
  const priorityNos = new Set(['6', '7', '10', '11', '15', '15-1', '16', '18', '19', '23', '24', '26', '27', '32', '37']);
  return verifiedArticles.value.filter((art) => priorityNos.has(art.articleNoNormalized));
});

function getHazardLabel(id: StandardHazardId): string {
  const found = standardHazards.find((h) => h.id === id);
  return found ? `${found.id} ${found.name}` : id;
}

function toggleFormHazard(id: StandardHazardId): void {
  if (formHazardIds.value.includes(id)) {
    formHazardIds.value = formHazardIds.value.filter((item) => item !== id);
  } else {
    formHazardIds.value = [...formHazardIds.value, id];
  }
}

function toggleFormLawArticle(articleId: string): void {
  if (formVerifiedArticleIds.value.includes(articleId)) {
    formVerifiedArticleIds.value = formVerifiedArticleIds.value.filter((id) => id !== articleId);
  } else {
    formVerifiedArticleIds.value = [...formVerifiedArticleIds.value, articleId];
  }
}

async function loadInitialData(): Promise<void> {
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  isLoading.value = true;
  loadError.value = null;

  try {
    const [dsRes, lawRes] = await Promise.all([
      fetchDatasets(undefined, controller.signal),
      fetchOfficialLawArticles('N0060001', {}, undefined, controller.signal),
    ]);
    datasetStore.setBaselineRecords(dsRes.items);
    if (dsRes.storageNotice) {
      storageNotice.value = dsRes.storageNotice;
    }
    verifiedArticles.value = lawRes.items;
  } catch (err) {
    if (err instanceof ApiClientError && err.code === 'REQUEST_ABORTED') return;
    loadError.value = err instanceof ApiClientError ? err.message : '載入資料集或官方法規清單失敗';
  } finally {
    if (activeController === controller) {
      isLoading.value = false;
      activeController = null;
    }
  }
}

function handleAddRecord(): void {
  formError.value = null;
  formSuccess.value = null;

  if (!formTitle.value.trim()) {
    formError.value = '請輸入情境標題';
    return;
  }
  if (formScenarioText.value.trim().length < 10) {
    formError.value = '作業情境描述至少須 10 個字元';
    return;
  }
  if (formHazardIds.value.length === 0) {
    formError.value = '請至少勾選 1 個標準危害標籤（HAZ-01～HAZ-10）';
    return;
  }

  const missingInfo = formMissingInfoText.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  // Enforce: AI synthetic records always start as pending unless manually reviewed later
  const resolvedReviewStatus: ReviewStatus =
    formSourceType.value === 'synthetic_ai' ? 'pending' : formReviewStatus.value;

  const now = new Date().toISOString();
  datasetStore.upsertRecord({
    id: `ds-${formSourceType.value === 'synthetic_ai' ? 'synth' : 'public'}-${Date.now()}`,
    title: formTitle.value.trim(),
    workType: formWorkType.value,
    scenarioText: formScenarioText.value.trim(),
    hazardIds: [...formHazardIds.value],
    missingInfo,
    verifiedLawArticleIds: [...formVerifiedArticleIds.value],
    dataSourceType: formSourceType.value,
    split: formSplit.value,
    reviewStatus: resolvedReviewStatus,
    reviewerNote:
      formSourceType.value === 'synthetic_ai'
        ? 'AI 合成案例預設為 pending，須人工確認後才可核准。'
        : '透過 Dataset Lab 手動建立。',
    source: {
      title:
        formSourceTitle.value.trim() ||
        (formSourceType.value === 'synthetic_ai' ? 'AI 合成候選情境' : '公開職安案例／實務紀錄'),
      officialUrl: formSourceUrl.value.trim(),
      version: '1.0.0',
    },
    createdAt: now,
    updatedAt: now,
  });

  formTitle.value = '';
  formScenarioText.value = '';
  formHazardIds.value = [];
  formMissingInfoText.value = '';
  formVerifiedArticleIds.value = [];
  formSuccess.value = '已新增至本機 Dataset Lab（請記得匯出 JSONL 以永久保存）。';
}

async function handleGenerateAiCandidate(): Promise<void> {
  if (!isAgentEnabled.value || isSuggesting.value) return;
  isSuggesting.value = true;
  aiSuggestNotice.value = null;
  aiSuggestError.value = null;

  try {
    const res = await requestDatasetSuggestion({
      workType: formWorkType.value,
      topicHint: aiTopicHint.value.trim() || undefined,
      focusHazardIds: formHazardIds.value.length > 0 ? formHazardIds.value : undefined,
    });
    // Server already enforces synthetic_ai + pending; double-enforce on client as well.
    datasetStore.upsertRecord({
      ...res.candidate,
      dataSourceType: 'synthetic_ai',
      reviewStatus: 'pending',
    });
    aiSuggestNotice.value = `已生成候選情境「${res.candidate.title}」（強制為 pending，待人工審核）。`;
    aiTopicHint.value = '';
  } catch (err) {
    aiSuggestError.value = err instanceof ApiClientError ? err.message : '生成 AI 候選情境失敗';
  } finally {
    isSuggesting.value = false;
  }
}

async function handleImportJsonl(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  importMessage.value = null;
  importErrors.value = [];
  try {
    const text = await file.text();
    const res = datasetStore.importJsonl(text);
    importMessage.value = `成功匯入 ${res.importedCount} 筆通過驗證的情境資料。`;
    importErrors.value = res.errors;
  } catch {
    importErrors.value = ['無法讀取匯入檔案'];
  } finally {
    input.value = '';
  }
}

function downloadJsonl(records: DatasetRecord[], filename: string): void {
  const content = serializeRecordsToJsonl(records);
  const blob = new Blob([content], { type: 'application/x-ndjson;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function handleExportApproved(split: DatasetSplit | 'all' = 'all'): void {
  const approved = datasetStore.getApprovedRecordsForExport(split);
  const suffix = split === 'all' ? 'approved-all' : `approved-${split}`;
  downloadJsonl(approved, `safeagent-dataset-${suffix}.jsonl`);
}

function handleExportFullBackup(): void {
  downloadJsonl(datasetStore.records, `safeagent-dataset-full-backup-${Date.now()}.jsonl`);
}

onMounted(() => {
  void loadInitialData();
});

onBeforeUnmount(() => {
  activeController?.abort();
});
</script>

<template>
  <div class="max-w-7xl mx-auto space-y-5">
    <!-- Top Header & Honest Persistence Warning -->
    <section class="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="space-y-1">
          <div class="flex flex-wrap items-center gap-2.5">
            <div class="h-8 w-8 rounded-md bg-teal-50 border border-teal-200 flex items-center justify-center text-[#0F766E]">
              <Database class="h-4 w-4" aria-hidden="true" />
            </div>
            <h2 class="text-base font-semibold text-[#1E293B]">Dataset Lab — 職安 AI 訓練與評估資料集管理</h2>
            <StatusBadge label="Phase 1 · JSONL 模式" tone="primary" :show-dot="false" />
          </div>
          <p class="text-xs text-[#475569]">
            統一使用 10 大標準化危害代碼（HAZ-01～HAZ-10）與已驗證《職業安全衛生法》官方條文進行多標籤標註、審核隔離與 training / validation / test 切分管理。
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <input
            ref="jsonlInputRef"
            type="file"
            accept=".jsonl,.ndjson,.txt"
            class="hidden"
            data-testid="dataset-jsonl-input"
            @change="handleImportJsonl"
          />
          <button
            type="button"
            data-testid="import-jsonl-btn"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#CBD5E1] bg-white hover:bg-slate-50 text-xs font-medium text-[#334155] cursor-pointer"
            @click="jsonlInputRef?.click()"
          >
            <FileUp class="h-3.5 w-3.5" aria-hidden="true" />
            <span>匯入 JSONL</span>
          </button>
          <button
            type="button"
            data-testid="export-approved-jsonl-btn"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0F766E] hover:bg-[#0D655E] text-white text-xs font-medium cursor-pointer"
            @click="handleExportApproved('all')"
          >
            <Download class="h-3.5 w-3.5" aria-hidden="true" />
            <span>匯出正式訓練集（僅 Approved：{{ datasetStore.stats.byReviewStatus.approved }} 筆）</span>
          </button>
          <button
            type="button"
            data-testid="export-backup-jsonl-btn"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#0F766E] text-[#0F766E] bg-teal-50/50 hover:bg-teal-50 text-xs font-medium cursor-pointer"
            @click="handleExportFullBackup"
          >
            <Download class="h-3.5 w-3.5" aria-hidden="true" />
            <span>匯出完整備份</span>
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#E2E8F0] bg-white hover:bg-slate-50 text-xs text-[#475569] cursor-pointer"
            @click="loadInitialData"
          >
            <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': isLoading }" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        data-testid="dataset-storage-notice"
        class="flex items-start gap-2.5 text-xs text-[#92400E] bg-amber-50 border border-amber-200 rounded-md px-3.5 py-2.5"
      >
        <AlertTriangle class="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
        <p class="leading-relaxed">{{ storageNotice }}</p>
      </div>

      <p v-if="importMessage" class="text-xs text-[#0F766E] bg-teal-50 border border-teal-200 rounded px-3 py-2">
        {{ importMessage }}
      </p>
      <div v-if="importErrors.length > 0" class="text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded px-3 py-2 space-y-1">
        <div class="font-semibold">匯入驗證警示：</div>
        <div v-for="err in importErrors.slice(0, 5)" :key="err">· {{ err }}</div>
      </div>
    </section>

    <!-- Distribution & Split Metrics -->
    <section class="grid grid-cols-12 gap-4" data-testid="dataset-stats-panel">
      <div class="col-span-4 bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
        <h3 class="text-xs font-semibold text-[#1E293B] flex items-center gap-1.5">
          <ShieldCheck class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
          <span>審核與資料集切分概況</span>
        </h3>
        <div class="grid grid-cols-3 gap-2 text-center">
          <div class="rounded bg-green-50 border border-green-200 p-2">
            <div class="text-lg font-bold text-[#16A34A]">{{ datasetStore.stats.byReviewStatus.approved }}</div>
            <div class="text-[11px] text-[#475569]">Approved</div>
          </div>
          <div class="rounded bg-amber-50 border border-amber-200 p-2">
            <div class="text-lg font-bold text-[#D97706]">{{ datasetStore.stats.byReviewStatus.pending }}</div>
            <div class="text-[11px] text-[#475569]">Pending</div>
          </div>
          <div class="rounded bg-red-50 border border-red-200 p-2">
            <div class="text-lg font-bold text-[#DC2626]">{{ datasetStore.stats.byReviewStatus.rejected }}</div>
            <div class="text-[11px] text-[#475569]">Rejected</div>
          </div>
        </div>

        <div class="grid grid-cols-3 gap-2 text-center text-[11px] pt-1">
          <div class="rounded bg-[#F8FAFC] border border-[#E2E8F0] py-1.5">
            <div class="font-semibold text-[#1E293B]">{{ datasetStore.stats.bySplit.training }}</div>
            <div class="text-[#64748B]">Training</div>
          </div>
          <div class="rounded bg-[#F8FAFC] border border-[#E2E8F0] py-1.5">
            <div class="font-semibold text-[#1E293B]">{{ datasetStore.stats.bySplit.validation }}</div>
            <div class="text-[#64748B]">Validation</div>
          </div>
          <div class="rounded bg-[#F8FAFC] border border-[#E2E8F0] py-1.5">
            <div class="font-semibold text-[#1E293B]">{{ datasetStore.stats.bySplit.test }}</div>
            <div class="text-[#64748B]">Test</div>
          </div>
        </div>

        <div class="flex items-center justify-between text-[11px] text-[#475569] border-t border-[#E2E8F0] pt-2">
          <span>真實公開案例：<strong>{{ datasetStore.stats.bySourceType.public_case }}</strong> 筆</span>
          <span>AI 合成案例：<strong>{{ datasetStore.stats.bySourceType.synthetic_ai }}</strong> 筆</span>
        </div>
      </div>

      <!-- 10 Standard Hazards Distribution -->
      <div class="col-span-8 bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-2.5">
        <div class="flex items-center justify-between">
          <h3 class="text-xs font-semibold text-[#1E293B] flex items-center gap-1.5">
            <BarChart3 class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
            <span>10 大標準危害類別資料分布（總計／已核准）</span>
          </h3>
          <span class="text-[11px] text-[#64748B]">總情境數：{{ datasetStore.stats.total }} 筆</span>
        </div>

        <div class="grid grid-cols-2 gap-x-5 gap-y-2">
          <div v-for="row in datasetStore.stats.byHazard" :key="row.hazardId" class="space-y-1">
            <div class="flex items-center justify-between text-[11px]">
              <span class="text-[#334155] font-medium">{{ row.hazardId }} {{ row.hazardName }}</span>
              <span class="font-mono text-[#64748B]">{{ row.total }}（核准 {{ row.approved }}）</span>
            </div>
            <div class="h-2 rounded-full bg-slate-100 overflow-hidden">
              <div
                class="h-full bg-[#0F766E] rounded-full transition-all"
                :style="{ width: `${Math.round((row.total / maxHazardCount) * 100)}%` }"
              />
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Main 2-Column Workspace: Create/AI Suggest + Records Review List -->
    <div class="grid grid-cols-[410px_minmax(0,1fr)] gap-5 items-start">
      <!-- Left: Add Scenario Form & AI Candidate Generator -->
      <section class="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
        <div class="flex items-center justify-between">
          <h3 class="text-sm font-semibold text-[#1E293B] flex items-center gap-1.5">
            <Plus class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
            <span>新增作業情境與多標籤標註</span>
          </h3>
        </div>

        <!-- LLM Candidate Helper -->
        <div class="rounded-md border border-teal-200 bg-teal-50/50 p-3 space-y-2">
          <div class="text-xs font-semibold text-[#0F766E] flex items-center gap-1.5">
            <Sparkles class="h-3.5 w-3.5" aria-hidden="true" />
            <span>LLM 輔助生成候選情境（強制標記為 Pending）</span>
          </div>
          <div class="flex gap-2">
            <input
              v-model="aiTopicHint"
              type="text"
              placeholder="選填主題提示，如：太陽能板屋頂清洗"
              class="flex-1 rounded border border-teal-200 bg-white px-2.5 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
            />
            <button
              type="button"
              :disabled="!isAgentEnabled || isSuggesting"
              data-testid="ai-suggest-dataset-btn"
              class="inline-flex items-center gap-1 px-3 py-1.5 rounded text-xs font-medium shrink-0"
              :class="
                isAgentEnabled && !isSuggesting
                  ? 'bg-[#0F766E] text-white hover:bg-[#0D655E] cursor-pointer'
                  : 'bg-slate-200 text-slate-500 cursor-not-allowed'
              "
              @click="handleGenerateAiCandidate"
            >
              <Loader2 v-if="isSuggesting" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <Sparkles v-else class="h-3.5 w-3.5" aria-hidden="true" />
              <span>生成候選</span>
            </button>
          </div>
          <p v-if="aiSuggestNotice" class="text-[11px] text-[#0F766E]">{{ aiSuggestNotice }}</p>
          <p v-if="aiSuggestError" class="text-[11px] text-[#DC2626]">{{ aiSuggestError }}</p>
        </div>

        <form class="space-y-3" data-testid="dataset-create-form" @submit.prevent="handleAddRecord">
          <div class="space-y-1">
            <label for="ds-title" class="block text-xs font-medium text-[#334155]">情境標題 *</label>
            <input
              id="ds-title"
              v-model="formTitle"
              type="text"
              required
              data-testid="dataset-title-input"
              placeholder="例如：廠房屋頂空調冷卻水塔檢修"
              class="w-full rounded-md border border-[#CBD5E1] px-3 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
            />
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <div class="space-y-1">
              <label for="ds-worktype" class="block text-xs font-medium text-[#334155]">作業類型 *</label>
              <select
                id="ds-worktype"
                v-model="formWorkType"
                data-testid="dataset-worktype-select"
                class="w-full rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
              >
                <option v-for="wt in workTypes" :key="wt" :value="wt">{{ wt }}</option>
              </select>
            </div>
            <div class="space-y-1">
              <label for="ds-split" class="block text-xs font-medium text-[#334155]">資料集切分</label>
              <select
                id="ds-split"
                v-model="formSplit"
                data-testid="dataset-split-select"
                class="w-full rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
              >
                <option value="training">training</option>
                <option value="validation">validation</option>
                <option value="test">test</option>
              </select>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <div class="space-y-1">
              <label for="ds-source-type" class="block text-xs font-medium text-[#334155]">案例來源分類</label>
              <select
                id="ds-source-type"
                v-model="formSourceType"
                data-testid="dataset-source-type-select"
                class="w-full rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
              >
                <option value="public_case">真實公開案例（public_case）</option>
                <option value="synthetic_ai">AI 合成案例（synthetic_ai）</option>
              </select>
            </div>
            <div class="space-y-1">
              <label for="ds-review" class="block text-xs font-medium text-[#334155]">初始審核狀態</label>
              <select
                id="ds-review"
                v-model="formReviewStatus"
                :disabled="formSourceType === 'synthetic_ai'"
                class="w-full rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100"
              >
                <option value="pending">pending（待審核）</option>
                <option value="approved">approved（已核准）</option>
                <option value="rejected">rejected（駁回）</option>
              </select>
            </div>
          </div>

          <div class="space-y-1">
            <label for="ds-scenario" class="block text-xs font-medium text-[#334155]">作業情境描述 *</label>
            <textarea
              id="ds-scenario"
              v-model="formScenarioText"
              rows="3"
              required
              data-testid="dataset-scenario-input"
              placeholder="詳述作業環境、設備、高度、能源或化學品條件（至少 10 字）..."
              class="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-xs focus:border-[#0F766E] focus:outline-none"
            />
          </div>

          <!-- Multi-label Standard Hazards -->
          <div class="space-y-1.5">
            <div class="text-xs font-medium text-[#334155]">多標籤危害標註（標準 10 類）*</div>
            <div class="flex flex-wrap gap-1.5">
              <button
                v-for="haz in standardHazards"
                :key="haz.id"
                type="button"
                :data-testid="`hazard-chip-${haz.id}`"
                class="px-2 py-1 rounded text-[11px] border transition-colors cursor-pointer"
                :class="
                  formHazardIds.includes(haz.id)
                    ? 'bg-[#0F766E] text-white border-[#0F766E]'
                    : 'bg-white text-[#475569] border-[#CBD5E1] hover:bg-slate-50'
                "
                @click="toggleFormHazard(haz.id)"
              >
                {{ haz.id }} {{ haz.name }}
              </button>
            </div>
          </div>

          <div class="space-y-1">
            <label for="ds-missing" class="block text-xs font-medium text-[#334155]">
              現場缺少的資訊（每行一項）
            </label>
            <textarea
              id="ds-missing"
              v-model="formMissingInfoText"
              rows="2"
              data-testid="dataset-missing-input"
              placeholder="例如：&#10;作業高度是否達 2 公尺&#10;主電源是否完成上鎖掛牌"
              class="w-full rounded-md border border-[#CBD5E1] px-3 py-1.5 text-xs focus:border-[#0F766E] focus:outline-none"
            />
          </div>

          <!-- Verified Law Articles Picker -->
          <div v-if="coreLawArticles.length > 0" class="space-y-1.5">
            <div class="text-xs font-medium text-[#334155]">關聯已驗證《職業安全衛生法》條文（選填）</div>
            <div class="flex flex-wrap gap-1.5 max-h-[92px] overflow-y-auto p-2 rounded border border-[#E2E8F0] bg-[#F8FAFC]">
              <button
                v-for="art in coreLawArticles"
                :key="art.id"
                type="button"
                class="px-2 py-0.5 rounded text-[11px] border cursor-pointer"
                :class="
                  formVerifiedArticleIds.includes(art.id)
                    ? 'bg-teal-600 text-white border-teal-600'
                    : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-slate-100'
                "
                @click="toggleFormLawArticle(art.id)"
              >
                {{ art.articleNo }}
              </button>
            </div>
          </div>

          <p v-if="formError" class="text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
            {{ formError }}
          </p>
          <p v-if="formSuccess" data-testid="dataset-form-success" class="text-xs text-[#16A34A] bg-green-50 border border-green-200 rounded px-2.5 py-1.5">
            {{ formSuccess }}
          </p>

          <button
            type="submit"
            data-testid="dataset-submit-btn"
            class="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-[#0F766E] hover:bg-[#0D655E] text-white text-xs font-medium cursor-pointer"
          >
            <Plus class="h-3.5 w-3.5" aria-hidden="true" />
            <span>加入 Dataset Lab 清單</span>
          </button>
        </form>
      </section>

      <!-- Right: Records Table & Review Controls -->
      <section class="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
          <h3 class="text-sm font-semibold text-[#1E293B]">
            情境標註與審核清單（{{ filteredRecords.length }} / {{ datasetStore.records.length }} 筆）
          </h3>

          <div class="flex flex-wrap items-center gap-2 text-xs">
            <select
              v-model="filterStatus"
              data-testid="filter-review-status"
              class="rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs"
            >
              <option value="all">全部審核狀態</option>
              <option value="approved">approved</option>
              <option value="pending">pending</option>
              <option value="rejected">rejected</option>
            </select>
            <select v-model="filterSplit" class="rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs">
              <option value="all">全部 Split</option>
              <option value="training">training</option>
              <option value="validation">validation</option>
              <option value="test">test</option>
            </select>
            <select v-model="filterSource" class="rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs">
              <option value="all">全部來源</option>
              <option value="public_case">真實公開案例</option>
              <option value="synthetic_ai">AI 合成案例</option>
            </select>
            <select v-model="filterHazard" class="rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs">
              <option value="all">全部危害</option>
              <option v-for="h in standardHazards" :key="h.id" :value="h.id">{{ h.id }} {{ h.name }}</option>
            </select>
          </div>
        </div>

        <div v-if="loadError" class="text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded p-3">
          {{ loadError }}
        </div>

        <ul v-if="filteredRecords.length > 0" class="space-y-3" data-testid="dataset-records-list">
          <li
            v-for="rec in filteredRecords"
            :key="rec.id"
            class="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]/60 p-4 space-y-2.5 text-xs"
          >
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="space-y-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="font-semibold text-sm text-[#1E293B]">{{ rec.title }}</span>
                  <span
                    class="px-2 py-0.5 rounded text-[10px] font-semibold"
                    :class="
                      rec.reviewStatus === 'approved'
                        ? 'bg-green-100 text-[#15803D]'
                        : rec.reviewStatus === 'pending'
                          ? 'bg-amber-100 text-[#B45309]'
                          : 'bg-red-100 text-[#B91C1C]'
                    "
                  >
                    {{ rec.reviewStatus }}
                  </span>
                  <span
                    class="px-2 py-0.5 rounded text-[10px] font-medium"
                    :class="
                      rec.dataSourceType === 'public_case'
                        ? 'bg-blue-50 text-blue-700 border border-blue-200'
                        : 'bg-purple-50 text-purple-700 border border-purple-200'
                    "
                  >
                    {{ rec.dataSourceType === 'public_case' ? '真實公開案例' : 'AI 合成案例' }}
                  </span>
                  <span class="px-2 py-0.5 rounded bg-slate-200/80 text-[#334155] text-[10px] font-mono">
                    {{ rec.split }}
                  </span>
                </div>
                <div class="text-[11px] text-[#64748B]">
                  作業類型：{{ rec.workType }} · ID：<code class="font-mono">{{ rec.id }}</code>
                </div>
              </div>

              <!-- Review Actions -->
              <div class="flex items-center gap-1.5 shrink-0">
                <select
                  :value="rec.split"
                  class="rounded border border-[#CBD5E1] bg-white px-1.5 py-1 text-[11px]"
                  @change="datasetStore.updateSplit(rec.id, ($event.target as HTMLSelectElement).value as DatasetSplit)"
                >
                  <option value="training">training</option>
                  <option value="validation">validation</option>
                  <option value="test">test</option>
                </select>
                <button
                  type="button"
                  :data-testid="`approve-record-${rec.id}`"
                  class="inline-flex items-center gap-1 px-2 py-1 rounded border border-green-300 bg-green-50 text-[#15803D] hover:bg-green-100 text-[11px] font-medium cursor-pointer"
                  @click="datasetStore.updateReviewStatus(rec.id, 'approved')"
                >
                  <CheckCircle2 class="h-3 w-3" aria-hidden="true" />
                  <span>核准</span>
                </button>
                <button
                  type="button"
                  :data-testid="`reject-record-${rec.id}`"
                  class="inline-flex items-center gap-1 px-2 py-1 rounded border border-red-200 bg-red-50 text-[#DC2626] hover:bg-red-100 text-[11px] font-medium cursor-pointer"
                  @click="datasetStore.updateReviewStatus(rec.id, 'rejected')"
                >
                  <XCircle class="h-3 w-3" aria-hidden="true" />
                  <span>駁回</span>
                </button>
              </div>
            </div>

            <p class="text-[#334155] leading-relaxed">{{ rec.scenarioText }}</p>

            <div class="flex flex-wrap gap-1.5">
              <span
                v-for="hid in rec.hazardIds"
                :key="hid"
                class="px-2 py-0.5 rounded bg-teal-50 border border-teal-200 text-[#0F766E] text-[11px] font-medium"
              >
                {{ getHazardLabel(hid) }}
              </span>
            </div>

            <div v-if="rec.missingInfo.length > 0" class="text-[11px] text-[#475569]">
              <span class="font-semibold text-[#334155]">缺少現場資訊：</span>
              {{ rec.missingInfo.join('；') }}
            </div>

            <div v-if="rec.verifiedLawArticleIds.length > 0" class="text-[11px] text-[#0F766E]">
              <span class="font-semibold">關聯已驗證條文：</span>
              <code class="font-mono">{{ rec.verifiedLawArticleIds.join(', ') }}</code>
            </div>

            <div v-if="rec.reviewerNote" class="text-[11px] text-[#64748B] border-t border-[#E2E8F0] pt-1.5">
              審核備註：{{ rec.reviewerNote }}
            </div>
          </li>
        </ul>

        <div
          v-else
          class="py-10 border border-dashed border-[#CBD5E1] rounded-md text-center text-xs text-[#64748B]"
        >
          查無符合篩選條件的情境資料。
        </div>
      </section>
    </div>
  </div>
</template>
