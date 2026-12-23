<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type {
  EvaluationCaseResult,
  EvaluationReportResponse,
  ResearchComparisonReport,
  ResearchMethodKey,
} from '@safeagent/shared';
import {
  AlertOctagon,
  BarChart3,
  Calculator,
  CheckCircle2,
  Clock,
  FileSearch,
  FlaskConical,
  HelpCircle,
  Link2,
  Loader2,
  Play,
  RefreshCw,
} from 'lucide-vue-next';
import StatusBadge, { type BadgeTone } from '@/components/StatusBadge.vue';
import { ApiClientError } from '@/services/api-client';
import {
  fetchEvaluationReport,
  fetchResearchComparison,
  runEvaluationBenchmarkCase,
  runResearchComparisonMethod,
} from '@/services/evaluation.service';
import { useSystemStore } from '@/stores/system';

const systemStore = useSystemStore();

const activeEvalTab = ref<'criteria' | 'cases' | 'comparison'>('criteria');
const report = ref<EvaluationReportResponse | null>(null);
const comparisonReport = ref<ResearchComparisonReport | null>(null);
const isLoadingComparison = ref(false);
const comparisonError = ref<string | null>(null);
const runningMethodKey = ref<ResearchMethodKey | null>(null);
const selectedMethodKey = ref<ResearchMethodKey>('baseline_c_ml_classifier');
const isLoading = ref(false);
const runningCaseId = ref<string | null>(null);
const errorMessage = ref<string | null>(null);
const runErrorMessage = ref<string | null>(null);
let activeController: AbortController | null = null;

const criterionIcons = {
  hazardCompleteness: CheckCircle2,
  regulationAccuracy: FileSearch,
  sourceTraceability: Link2,
  riskCalculationAccuracy: Calculator,
  clarificationCapability: HelpCircle,
  hallucinationControl: AlertOctagon,
};

const isAgentEnabled = computed(() => Boolean(systemStore.config?.agentEnabled));

function getMetricTone(passRate: number, totalCount: number): BadgeTone {
  if (totalCount === 0) return 'neutral';
  if (passRate >= 80) return 'success';
  if (passRate >= 60) return 'warning';
  return 'danger';
}

function getPassedChecksCount(res: EvaluationCaseResult): number {
  return Object.values(res.checks).filter(Boolean).length;
}

async function loadEvaluation(): Promise<void> {
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;

  isLoading.value = true;
  errorMessage.value = null;

  try {
    report.value = await fetchEvaluationReport(undefined, controller.signal);
  } catch (err) {
    if (err instanceof ApiClientError && err.code === 'REQUEST_ABORTED') {
      return;
    }
    errorMessage.value =
      err instanceof ApiClientError
        ? `${err.message}（請確認後端 Worker API 是否已啟動）`
        : '載入評估與測試資料失敗';
  } finally {
    if (activeController === controller) {
      isLoading.value = false;
      activeController = null;
    }
  }
}

async function handleRunSingleCase(caseId: string): Promise<void> {
  if (!isAgentEnabled.value || runningCaseId.value) return;
  runningCaseId.value = caseId;
  runErrorMessage.value = null;

  try {
    const newResult = await runEvaluationBenchmarkCase(caseId);
    if (report.value) {
      const existing = report.value.caseResults.filter((item) => item.caseId !== caseId);
      const updatedResults = [...existing, newResult];
      const total = updatedResults.length;
      const updatedMetrics = report.value.criteriaMetrics.map((metric) => {
        const passed = updatedResults.filter((item) => item.checks[metric.key]).length;
        const passRate = total > 0 ? Math.round((passed / total) * 100) : 0;
        return {
          ...metric,
          passedCount: passed,
          totalCount: total,
          passRate,
          summary: `實測 ${passed}/${total} 筆通過（${passRate}%）`,
        };
      });
      report.value = {
        ...report.value,
        hasExecutedRun: true,
        executedAt: newResult.executedAt,
        model: newResult.model,
        criteriaMetrics: updatedMetrics,
        caseResults: updatedResults,
      };
    }
  } catch (err) {
    runErrorMessage.value =
      err instanceof ApiClientError ? err.message : '執行即時基準案例失敗';
  } finally {
    runningCaseId.value = null;
  }
}

const selectedMethodDetail = computed(() =>
  comparisonReport.value?.methods.find((m) => m.methodKey === selectedMethodKey.value) ?? null,
);

function formatMetricPct(value: number | null): string {
  if (value === null || value === undefined) return '—';
  return `${(value * 100).toFixed(1)}%`;
}

async function loadComparisonReport(): Promise<void> {
  isLoadingComparison.value = true;
  comparisonError.value = null;
  try {
    comparisonReport.value = await fetchResearchComparison();
  } catch (err) {
    comparisonError.value =
      err instanceof ApiClientError ? err.message : '無法載入研究比較評估報告';
  } finally {
    isLoadingComparison.value = false;
  }
}

function handleSwitchToComparisonTab(): void {
  activeEvalTab.value = 'comparison';
  if (!comparisonReport.value && !isLoadingComparison.value) {
    void loadComparisonReport();
  }
}

async function handleRunComparisonMethod(methodKey: ResearchMethodKey): Promise<void> {
  if (runningMethodKey.value) return;
  runningMethodKey.value = methodKey;
  comparisonError.value = null;
  try {
    const result = await runResearchComparisonMethod(methodKey);
    if (comparisonReport.value) {
      comparisonReport.value = {
        ...comparisonReport.value,
        generatedAt: result.executedAt,
        methods: comparisonReport.value.methods.map((m) =>
          m.methodKey === methodKey ? result : m,
        ),
      };
      selectedMethodKey.value = methodKey;
    }
  } catch (err) {
    comparisonError.value =
      err instanceof ApiClientError ? err.message : '執行即時研究比較失敗';
  } finally {
    runningMethodKey.value = null;
  }
}

onMounted(() => {
  void loadEvaluation();
});

onBeforeUnmount(() => {
  activeController?.abort();
});
</script>

<template>
  <div class="max-w-7xl mx-auto space-y-6">
    <!-- Header Banner -->
    <section class="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
      <div class="flex items-start justify-between gap-6">
        <div class="space-y-1">
          <div class="flex items-center gap-2.5">
            <h2 class="text-lg font-semibold text-[#1E293B]">Agent 評估與測試</h2>
            <StatusBadge
              :label="
                report?.hasExecutedRun
                  ? `已完成基準實測（${report.caseResults.length} 筆案例）`
                  : '基準測試集就緒'
              "
              :tone="report?.hasExecutedRun ? 'success' : 'warning'"
              :show-dot="false"
            />
          </div>
          <p class="text-xs text-[#64748B]">
            檢視六大評測指標與基準案例實測結果（皆源自真實檢核紀錄）。
          </p>
        </div>

        <div v-if="report?.hasExecutedRun" class="text-right text-xs text-[#475569] shrink-0 space-y-0.5">
          <div>
            實測模型：<span class="font-mono font-semibold text-[#0F766E]">{{ report.model }}</span>
          </div>
          <div class="text-[11px] text-[#64748B]">執行時間：{{ report.executedAt }}</div>
        </div>
      </div>

      <div v-if="report" class="flex flex-wrap gap-2 border-t border-[#E2E8F0] pt-3">
        <button
          type="button"
          class="px-4 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors"
          :class="
            activeEvalTab === 'criteria'
              ? 'bg-[#0F766E] text-white'
              : 'bg-[#F8FAFC] text-[#475569] border border-[#E2E8F0] hover:bg-slate-100'
          "
          @click="activeEvalTab = 'criteria'"
        >
          1. 六大評估指標總覽
        </button>
        <button
          type="button"
          class="px-4 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors"
          :class="
            activeEvalTab === 'cases'
              ? 'bg-[#0F766E] text-white'
              : 'bg-[#F8FAFC] text-[#475569] border border-[#E2E8F0] hover:bg-slate-100'
          "
          @click="activeEvalTab = 'cases'"
        >
          2. 基準案例實測明細（{{ report.benchmarkCases.length }} 題）
        </button>
        <button
          type="button"
          data-testid="tab-research-comparison"
          class="px-4 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors"
          :class="
            activeEvalTab === 'comparison'
              ? 'bg-[#0F766E] text-white'
              : 'bg-[#F8FAFC] text-[#475569] border border-[#E2E8F0] hover:bg-slate-100'
          "
          @click="handleSwitchToComparisonTab"
        >
          3. 研究比較（Baselines vs Hybrid AI）
        </button>
      </div>
    </section>

    <!-- Error / Offline State -->
    <section
      v-if="errorMessage"
      data-testid="evaluation-error-state"
      class="bg-white border border-red-200 rounded-lg p-8 text-center space-y-3"
    >
      <div class="text-sm font-semibold text-[#DC2626]">{{ errorMessage }}</div>
      <p class="text-xs text-[#64748B]">
        為避免顯示虛構量化分數，評估結果均自後端讀取真實測試紀錄。啟動後端 API 後即可檢視。
      </p>
      <button
        type="button"
        class="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#0F766E] text-white text-xs font-medium hover:bg-[#0D655E] cursor-pointer"
        @click="loadEvaluation"
      >
        <RefreshCw class="h-3.5 w-3.5" aria-hidden="true" />
        <span>重新載入</span>
      </button>
    </section>

    <section
      v-else-if="isLoading"
      class="bg-white border border-[#E2E8F0] rounded-lg p-10 text-center text-sm text-[#64748B]"
    >
      正在載入評估框架與基準測試結果...
    </section>

    <template v-else-if="report">
      <!-- 6 Evaluation Criteria Metrics -->
      <section
        v-show="activeEvalTab === 'criteria'"
        class="grid grid-cols-3 gap-4"
        data-testid="evaluation-criteria-grid"
      >
        <div
          v-for="metric in report.criteriaMetrics"
          :key="metric.key"
          class="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3"
        >
          <div class="flex items-center justify-between">
            <div class="h-8 w-8 rounded-md bg-teal-50 text-[#0F766E] border border-teal-100 flex items-center justify-center">
              <component :is="criterionIcons[metric.key]" class="h-4 w-4" aria-hidden="true" />
            </div>
            <StatusBadge
              :label="metric.totalCount > 0 ? `${metric.passRate}% (${metric.passedCount}/${metric.totalCount})` : '尚未實測'"
              :tone="getMetricTone(metric.passRate, metric.totalCount)"
              :show-dot="false"
            />
          </div>
          <h3 class="text-sm font-semibold text-[#1E293B]">{{ metric.title }}</h3>
          <div class="pt-2 border-t border-[#F1F5F9] text-xs text-[#475569]">
            {{ metric.summary }}
          </div>
        </div>
      </section>

      <!-- Benchmark Case Breakdown -->
      <section
        v-show="activeEvalTab === 'cases'"
        class="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-4"
      >
        <div class="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
          <div>
            <h3 class="text-sm font-semibold text-[#1E293B]">
              基準測試案例集與實測明細（共 {{ report.benchmarkCases.length }} 題）
            </h3>
            <p class="text-xs text-[#64748B] mt-0.5">
              涵蓋屋頂風車維修、施工架高處作業、輸送帶捲夾、低壓配電盤與化學品管線拆裝五大情境。
            </p>
          </div>
          <span v-if="!isAgentEnabled" class="text-[11px] text-[#64748B]">
            （Live Agent 未啟用時僅檢視已保存紀錄）
          </span>
        </div>

        <p v-if="runErrorMessage" class="text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded px-3 py-2">
          {{ runErrorMessage }}
        </p>

        <div class="space-y-3" data-testid="evaluation-case-list">
          <div
            v-for="bench in report.benchmarkCases"
            :key="bench.id"
            class="border border-[#E2E8F0] rounded-md p-4 bg-[#F8FAFC]/60 space-y-2.5"
          >
            <div class="flex items-start justify-between gap-4">
              <div class="space-y-1">
                <div class="flex items-center gap-2">
                  <span class="text-sm font-semibold text-[#1E293B]">{{ bench.title }}</span>
                  <span class="text-[11px] font-mono text-[#64748B]">{{ bench.id }}</span>
                </div>
                <p class="text-xs text-[#475569]">測試輸入：{{ bench.prompt }}</p>
              </div>

              <button
                type="button"
                :disabled="!isAgentEnabled || runningCaseId !== null"
                class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium shrink-0 transition-colors"
                :class="
                  isAgentEnabled && runningCaseId === null
                    ? 'bg-[#0F766E] text-white hover:bg-[#0D655E] cursor-pointer'
                    : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                "
                @click="handleRunSingleCase(bench.id)"
              >
                <Loader2 v-if="runningCaseId === bench.id" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <Play v-else class="h-3.5 w-3.5" aria-hidden="true" />
                <span>{{ runningCaseId === bench.id ? '實測中...' : '即時重測此題' }}</span>
              </button>
            </div>

            <!-- Matched recorded result -->
            <template
              v-for="res in report.caseResults.filter((r) => r.caseId === bench.id)"
              :key="res.caseId"
            >
              <div class="bg-white border border-[#E2E8F0] rounded p-3 space-y-2 text-xs">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <StatusBadge
                      :label="`通過 ${getPassedChecksCount(res)}/6 項`"
                      :tone="getPassedChecksCount(res) === 6 ? 'success' : 'warning'"
                      :show-dot="false"
                    />
                    <span class="text-[11px] text-[#64748B] flex items-center gap-1">
                      <Clock class="h-3 w-3" aria-hidden="true" />
                      <span>{{ res.durationMs }} ms</span>
                    </span>
                    <span class="text-[11px] text-[#64748B]">
                      呼叫工具：{{ res.toolNamesUsed.join('、') || '無' }}
                    </span>
                    <span class="text-[11px] text-[#64748B]">
                      引用來源：{{ res.referenceSourceCount }} 筆
                    </span>
                  </div>
                </div>

                <p class="text-[#334155] leading-relaxed">回覆摘要：{{ res.replyExcerpt }}...</p>

                <div class="flex flex-wrap gap-2 text-[11px]">
                  <span
                    v-for="(passed, key) in res.checks"
                    :key="key"
                    class="px-2 py-0.5 rounded border"
                    :class="
                      passed
                        ? 'bg-emerald-50 border-emerald-200 text-[#16A34A]'
                        : 'bg-red-50 border-red-200 text-[#DC2626]'
                    "
                  >
                    {{ key }}: {{ passed ? 'PASS' : 'FAIL' }}
                  </span>
                </div>

                <div class="text-[11px] text-[#64748B]">
                  檢核備註：{{ res.notes.join('；') }}
                </div>
              </div>
            </template>
          </div>
        </div>
      </section>

      <!-- Tab 3: Phase 2 Research Comparison (Baseline A / B / C vs Proposed Hybrid AI) -->
      <section
        v-show="activeEvalTab === 'comparison'"
        data-testid="research-comparison-panel"
        class="space-y-4"
      >
        <div class="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
          <div class="flex flex-wrap items-start justify-between gap-4">
            <div class="space-y-1">
              <h3 class="text-sm font-semibold text-[#1E293B] flex items-center gap-2">
                <BarChart3 class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
                <span>研究比較評估（Baseline A／B／C vs Proposed Hybrid AI）</span>
              </h3>
              <p class="text-xs text-[#64748B]">
                僅顯示真實執行取得之測試數據；未執行之方法明確標示為「尚未執行（not_run）」，絕不填寫虛構準確率。
              </p>
            </div>
            <button
              type="button"
              class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#E2E8F0] text-xs font-medium text-[#475569] hover:bg-slate-50 cursor-pointer"
              @click="loadComparisonReport"
            >
              <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': isLoadingComparison }" aria-hidden="true" />
              <span>重新載入報告</span>
            </button>
          </div>

          <div
            v-if="comparisonReport?.readinessWarning"
            class="text-xs text-[#92400E] bg-amber-50 border border-amber-200 rounded px-3.5 py-2.5 leading-relaxed"
          >
            <strong>資料量與實驗限制說明：</strong>{{ comparisonReport.readinessWarning }}
          </div>

          <div
            v-if="comparisonError"
            class="text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded px-3.5 py-2.5"
          >
            {{ comparisonError }}
          </div>

          <div v-if="isLoadingComparison" class="py-8 text-center text-xs text-[#64748B]">
            正在讀取研究比較實驗報告...
          </div>

          <div v-else-if="comparisonReport" class="overflow-x-auto">
            <table class="w-full text-left border-collapse text-xs" data-testid="research-comparison-table">
              <thead>
                <tr class="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                  <th class="py-2.5 px-3 font-semibold">方法</th>
                  <th class="py-2.5 px-2.5 font-semibold">狀態</th>
                  <th class="py-2.5 px-2.5 font-semibold">Precision</th>
                  <th class="py-2.5 px-2.5 font-semibold">Recall</th>
                  <th class="py-2.5 px-2.5 font-semibold">Micro-F1</th>
                  <th class="py-2.5 px-2.5 font-semibold">Macro-F1</th>
                  <th class="py-2.5 px-2.5 font-semibold">重大危害遺漏率</th>
                  <th class="py-2.5 px-2.5 font-semibold">法規引用正確率</th>
                  <th class="py-2.5 px-2.5 font-semibold">平均耗時</th>
                  <th class="py-2.5 px-3 font-semibold text-right">即時實測</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-[#E2E8F0]">
                <tr
                  v-for="method in comparisonReport.methods"
                  :key="method.methodKey"
                  class="hover:bg-slate-50/70 cursor-pointer"
                  :class="selectedMethodKey === method.methodKey ? 'bg-teal-50/40' : ''"
                  @click="selectedMethodKey = method.methodKey"
                >
                  <td class="py-3 px-3">
                    <div class="font-semibold text-[#1E293B]">{{ method.methodName }}</div>
                    <div class="text-[11px] text-[#64748B] mt-0.5">{{ method.description }}</div>
                  </td>
                  <td class="py-3 px-2.5">
                    <span
                      class="px-2 py-0.5 rounded text-[10px] font-semibold"
                      :class="
                        method.executionStatus === 'executed'
                          ? 'bg-green-100 text-[#15803D]'
                          : 'bg-slate-100 text-[#64748B]'
                      "
                    >
                      {{ method.executionStatus === 'executed' ? `已實測 (n=${method.sampleCount})` : '尚未執行' }}
                    </span>
                  </td>
                  <td class="py-3 px-2.5 font-mono">{{ formatMetricPct(method.precision) }}</td>
                  <td class="py-3 px-2.5 font-mono">{{ formatMetricPct(method.recall) }}</td>
                  <td class="py-3 px-2.5 font-mono font-semibold text-[#0F766E]">{{ formatMetricPct(method.microF1) }}</td>
                  <td class="py-3 px-2.5 font-mono">{{ formatMetricPct(method.macroF1) }}</td>
                  <td class="py-3 px-2.5 font-mono text-[#DC2626]">{{ formatMetricPct(method.criticalHazardMissRate) }}</td>
                  <td class="py-3 px-2.5 font-mono">{{ formatMetricPct(method.regulationCitationAccuracy) }}</td>
                  <td class="py-3 px-2.5 font-mono">
                    {{ method.avgExecutionTimeMs !== null ? `${method.avgExecutionTimeMs} ms` : '—' }}
                  </td>
                  <td class="py-3 px-3 text-right">
                    <button
                      type="button"
                      :disabled="Boolean(runningMethodKey)"
                      :data-testid="`run-comparison-${method.methodKey}`"
                      class="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium bg-[#0F766E] text-white hover:bg-[#0D655E] disabled:bg-slate-200 disabled:text-slate-500 cursor-pointer"
                      @click.stop="handleRunComparisonMethod(method.methodKey)"
                    >
                      <Loader2 v-if="runningMethodKey === method.methodKey" class="h-3 w-3 animate-spin" aria-hidden="true" />
                      <Play v-else class="h-3 w-3" aria-hidden="true" />
                      <span>實測</span>
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- Per-Hazard Breakdown for Selected Method -->
        <div
          v-if="selectedMethodDetail"
          data-testid="per-hazard-metrics-panel"
          class="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3"
        >
          <div class="flex items-center justify-between">
            <h4 class="text-xs font-semibold text-[#1E293B]">
              各危害類別辨識表現明細：{{ selectedMethodDetail.methodName }}
            </h4>
            <span class="text-[11px] text-[#64748B]">
              資料集版本：{{ comparisonReport?.datasetVersion }}（{{ comparisonReport?.evaluationSplit }} split）
            </span>
          </div>

          <div v-if="selectedMethodDetail.perHazardMetrics.length > 0" class="grid grid-cols-2 gap-3 text-xs">
            <div
              v-for="row in selectedMethodDetail.perHazardMetrics"
              :key="row.hazardId"
              class="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 flex items-center justify-between gap-2"
            >
              <div>
                <div class="font-semibold text-[#1E293B]">{{ row.hazardId }} {{ row.hazardName }}</div>
                <div class="text-[11px] text-[#64748B]">測試正樣本數（support）：{{ row.support }}</div>
              </div>
              <div class="text-right font-mono text-[11px] text-[#334155]">
                <div>P: {{ formatMetricPct(row.precision) }} · R: {{ formatMetricPct(row.recall) }}</div>
                <div class="font-semibold text-[#0F766E]">F1: {{ formatMetricPct(row.f1) }}</div>
              </div>
            </div>
          </div>

          <div
            v-else
            class="text-xs text-[#64748B] border border-dashed border-[#CBD5E1] rounded p-6 text-center"
          >
            此方法尚未執行實測，點擊上方「實測」按鈕後將顯示各 10 大危害類別的真實 Precision / Recall / F1。
          </div>

          <ul v-if="selectedMethodDetail.notes.length > 0" class="text-[11px] text-[#64748B] space-y-0.5 pt-1">
            <li v-for="note in selectedMethodDetail.notes" :key="note">· {{ note }}</li>
          </ul>
        </div>
      </section>
    </template>

    <!-- Notice -->
    <section class="bg-white border border-[#E2E8F0] rounded-lg p-6 flex items-center gap-3 text-xs text-[#64748B]">
      <FlaskConical class="h-4 w-4 text-[#0F766E] shrink-0" aria-hidden="true" />
      <span>
        誠實原則聲明：本頁呈現之通過率與耗時均源自實際對基準案例集執行程式化檢核與模型呼叫之觀察紀錄，不包含任何虛構數據。
      </span>
    </section>
  </div>
</template>
