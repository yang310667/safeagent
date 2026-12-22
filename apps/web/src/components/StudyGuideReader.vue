<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type {
  StudyGuideDocument,
  StudyKnowledgeUnit,
  StudySimplificationLevel,
} from '@safeagent/shared';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  GitBranch,
  HelpCircle,
  Lightbulb,
  ShieldCheck,
  Table2,
} from 'lucide-vue-next';
import MermaidDiagram from '@/components/MermaidDiagram.vue';
import StatusBadge from '@/components/StatusBadge.vue';
import StudyTutorPanel from '@/components/StudyTutorPanel.vue';

const props = defineProps<{
  guide: StudyGuideDocument;
}>();

const emit = defineEmits<{
  back: [];
  downloadHtml: [guide: StudyGuideDocument];
}>();

const activeTab = ref<'units' | 'visual' | 'numbers' | 'quiz' | 'tutor'>('units');
const recallMaskActive = ref(false);
const revealedTokenKeys = ref<Record<string, boolean>>({});
const revealedFlashcardIds = ref<Record<string, boolean>>({});
const selectedCategoryFilter = ref<string>('ALL');
const activeSimplificationMode = ref<StudySimplificationLevel>('重點模式');
const simplificationModes: StudySimplificationLevel[] = [
  '極簡模式',
  '重點模式',
  '完整學習模式',
  '原文參考模式',
];

// Quiz interactive state
const selectedAnswers = ref<Record<string, number>>({});
const quizSubmitted = ref(false);
const wrongQuizIds = ref<string[]>([]);

watch(
  () => props.guide.id,
  () => {
    activeTab.value = props.guide.knowledgeUnits && props.guide.knowledgeUnits.length > 0 ? 'units' : 'visual';
    activeSimplificationMode.value = props.guide.preferences?.simplificationLevel ?? '重點模式';
    recallMaskActive.value = false;
    revealedTokenKeys.value = {};
    revealedFlashcardIds.value = {};
    selectedCategoryFilter.value = 'ALL';
    selectedAnswers.value = {};
    quizSubmitted.value = false;
    wrongQuizIds.value = [];
  },
  { immediate: true },
);

const TOKEN_SPLIT_REGEX =
  /(第\s*\d+(?:\s*之\s*\d+)?\s*條(?:\s*之\s*\d+)?|每\s*\d+\s*年|滿\s*\d+\s*年|保存\s*\d+\s*年|\d+(?:\.\d+)?\s*(?:公尺|公分|毫米|日|天|小時|分鐘|秒|歲|%|％|ppm|dB|分貝|伏特|V|度|℃|公斤|kg|人|萬元|元)|LOTO|SDS|FR|SR|PPE|上鎖掛牌|局限空間|局部排氣|防墜|漏電斷路器)/g;

const TOKEN_MATCH_REGEX =
  /^(?:第\s*\d+(?:\s*之\d+)?\s*條(?:\s*之\d+)?|每\s*\d+\s*年|滿\s*\d+\s*年|保存\s*\d+\s*年|\d+(?:\.\d+)?\s*(?:公尺|公分|毫米|日|天|小時|分鐘|秒|歲|%|％|ppm|dB|分貝|伏特|V|度|℃|公斤|kg|人|萬元|元)|LOTO|SDS|FR|SR|PPE|上鎖掛牌|局限空間|局部排氣|防墜|漏電斷路器)$/;

function splitSegments(text: string): Array<{ text: string; isKeyTerm: boolean }> {
  return text
    .split(TOKEN_SPLIT_REGEX)
    .filter((p) => p.length > 0)
    .map((p) => ({ text: p, isKeyTerm: TOKEN_MATCH_REGEX.test(p) }));
}

function toggleRevealToken(tokenKey: string): void {
  if (!recallMaskActive.value) return;
  revealedTokenKeys.value = {
    ...revealedTokenKeys.value,
    [tokenKey]: !revealedTokenKeys.value[tokenKey],
  };
}

function toggleRecallMask(): void {
  recallMaskActive.value = !recallMaskActive.value;
  revealedTokenKeys.value = {};
}

function toggleFlashcard(id: string): void {
  revealedFlashcardIds.value = {
    ...revealedFlashcardIds.value,
    [id]: !revealedFlashcardIds.value[id],
  };
}

const categoryLabels: Record<string, string> = {
  CORE_CONCEPT: '核心觀念',
  COMPARISON: '容易混淆比較',
  MEMORIZATION: '實質數字考點',
  PROCEDURE: '程序與判斷流程',
  RESPONSIBILITY: '角色權責義務',
  EXCEPTION: '適用條件與例外',
  APPLICATION: '實務情境案例',
  BACKGROUND: '背景沿革',
  METADATA: '來源資料',
};

const filteredUnits = computed<StudyKnowledgeUnit[]>(() => {
  const units = props.guide.knowledgeUnits ?? [];
  if (selectedCategoryFilter.value === 'ALL') return units;
  return units.filter((u) => u.category === selectedCategoryFilter.value);
});

const quizList = computed(() => props.guide.quizQuestions ?? []);

const quizScore = computed(() => {
  if (!quizSubmitted.value) return 0;
  return quizList.value.reduce((acc, q) => {
    return selectedAnswers.value[q.id] === q.correctIndex ? acc + 1 : acc;
  }, 0);
});

function selectAnswer(questionId: string, optionIdx: number): void {
  if (quizSubmitted.value) return;
  selectedAnswers.value = { ...selectedAnswers.value, [questionId]: optionIdx };
}

function submitQuiz(): void {
  quizSubmitted.value = true;
  const wrong: string[] = [];
  quizList.value.forEach((q) => {
    if (selectedAnswers.value[q.id] !== undefined && selectedAnswers.value[q.id] !== q.correctIndex) {
      wrong.push(q.id);
    }
  });
  wrongQuizIds.value = wrong;
}

function resetQuiz(): void {
  selectedAnswers.value = {};
  quizSubmitted.value = false;
  wrongQuizIds.value = [];
}
</script>

<template>
  <div class="space-y-4" data-testid="study-guide-reader">
    <!-- Top Bar -->
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
      <button
        type="button"
        class="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#1E293B] cursor-pointer"
        @click="emit('back')"
      >
        <ArrowLeft class="h-3.5 w-3.5" aria-hidden="true" />
        <span>返回主題庫與設定</span>
      </button>

      <div class="flex flex-wrap items-center gap-2">
        <select
          v-model="activeSimplificationMode"
          data-testid="reader-simplification-select"
          class="rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1E293B]"
          title="切換教材精簡程度（三層閱讀視圖）"
        >
          <option v-for="m in simplificationModes" :key="m" :value="m">{{ m }}</option>
        </select>

        <button
          type="button"
          data-testid="toggle-recall-mask-btn"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold border transition-colors cursor-pointer"
          :class="
            recallMaskActive
              ? 'bg-[#FEF3C7] border-[#F59E0B] text-[#92400E]'
              : 'bg-white border-[#CBD5E1] text-[#334155] hover:bg-slate-50'
          "
          @click="toggleRecallMask"
        >
          <EyeOff v-if="recallMaskActive" class="h-3.5 w-3.5" aria-hidden="true" />
          <Eye v-else class="h-3.5 w-3.5" aria-hidden="true" />
          <span>{{ recallMaskActive ? '關閉遮罩（恢復顯示）' : '考點遮罩背誦模式' }}</span>
        </button>

        <button
          type="button"
          data-testid="download-study-html-btn"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#0F766E] text-white text-xs font-semibold hover:bg-[#0D655E] transition-colors cursor-pointer"
          @click="emit('downloadHtml', guide)"
        >
          <Download class="h-3.5 w-3.5" aria-hidden="true" />
          <span>下載獨立離線 HTML 網站</span>
        </button>
      </div>
    </div>

    <!-- Header Card -->
    <div class="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2.5">
      <div class="flex flex-wrap items-center gap-2">
        <StatusBadge :label="guide.category" tone="primary" :show-dot="false" />
        <StatusBadge
          :label="guide.generationStage === 'prototypes' ? '試作 3 代表單元（待確認）' : '完整重構教材'"
          :tone="guide.generationStage === 'prototypes' ? 'warning' : 'success'"
          :show-dot="false"
        />
        <span class="text-[11px] font-mono text-[#64748B]">來源：{{ guide.sourceFileName }}</span>
        <span
          v-if="guide.qualityReport"
          class="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200"
        >
          <ShieldCheck class="h-3 w-3" aria-hidden="true" />
          <span>品質檢查 {{ guide.qualityReport.checks.filter((c) => c.passed).length }}/{{ guide.qualityReport.checks.length }}</span>
        </span>
      </div>

      <h4 class="text-base font-bold text-[#1E293B]">{{ guide.title }}</h4>
      <p class="text-xs text-[#475569] leading-relaxed">{{ guide.overview }}</p>

      <div
        v-if="guide.lawVersionNotice"
        class="rounded border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-[#92400E]"
      >
        <strong>法規適用提醒：</strong>{{ guide.lawVersionNotice }}
      </div>

      <div
        v-if="guide.unreadablePages && guide.unreadablePages.length > 0"
        class="rounded border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-[#DC2626] flex items-center gap-1.5"
      >
        <AlertTriangle class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>注意：原始 PDF 第 {{ guide.unreadablePages.join('、') }} 頁無法擷取文字層（疑似掃描頁），請人工複查原檔。</span>
      </div>
    </div>

    <!-- 5 Topic-Centered Tabs -->
    <div class="flex flex-wrap items-center gap-2 border-b border-[#E2E8F0] pb-3">
      <button
        type="button"
        class="px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer"
        :class="
          activeTab === 'units'
            ? 'bg-[#0F766E] text-white'
            : 'bg-[#F8FAFC] text-[#475569] border border-[#E2E8F0] hover:bg-slate-100'
        "
        @click="activeTab = 'units'"
      >
        1. 主題式知識單元 ({{ guide.knowledgeUnits?.length ?? guide.sections.length }})
      </button>

      <button
        type="button"
        class="px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer"
        :class="
          activeTab === 'visual'
            ? 'bg-[#0F766E] text-white'
            : 'bg-[#F8FAFC] text-[#475569] border border-[#E2E8F0] hover:bg-slate-100'
        "
        @click="activeTab = 'visual'"
      >
        2. 視覺圖解與對照表 ({{ (guide.diagrams?.length ?? 0) + (guide.comparisonTables?.length ?? 0) }})
      </button>

      <button
        type="button"
        class="px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer"
        :class="
          activeTab === 'numbers'
            ? 'bg-[#0F766E] text-white'
            : 'bg-[#F8FAFC] text-[#475569] border border-[#E2E8F0] hover:bg-slate-100'
        "
        @click="activeTab = 'numbers'"
      >
        3. 實質數字與閃卡 ({{ guide.mandatoryNumbers?.length ?? 0 }} / {{ guide.flashcards.length }})
      </button>

      <button
        type="button"
        class="px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer"
        :class="
          activeTab === 'quiz'
            ? 'bg-[#0F766E] text-white'
            : 'bg-[#F8FAFC] text-[#475569] border border-[#E2E8F0] hover:bg-slate-100'
        "
        @click="activeTab = 'quiz'"
      >
        4. 理解測驗與解析 ({{ quizList.length }})
      </button>

      <button
        type="button"
        class="px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer"
        :class="
          activeTab === 'tutor'
            ? 'bg-[#0F766E] text-white'
            : 'bg-[#F8FAFC] text-[#475569] border border-[#E2E8F0] hover:bg-slate-100'
        "
        @click="activeTab = 'tutor'"
      >
        5. AI 陪讀助教
      </button>
    </div>

    <!-- Tab 1: Knowledge Units (Theme-centered) + Collapsed Background/Metadata Appendix -->
    <div v-show="activeTab === 'units'" class="space-y-4">
      <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
        <button
          type="button"
          class="px-2.5 py-1 rounded border cursor-pointer"
          :class="selectedCategoryFilter === 'ALL' ? 'bg-[#0F766E] text-white border-[#0F766E]' : 'bg-white text-[#475569] border-[#E2E8F0]'"
          @click="selectedCategoryFilter = 'ALL'"
        >
          全部實質單元
        </button>
        <button
          v-for="cat in ['CORE_CONCEPT', 'COMPARISON', 'MEMORIZATION', 'PROCEDURE', 'RESPONSIBILITY', 'EXCEPTION', 'APPLICATION']"
          :key="cat"
          type="button"
          class="px-2.5 py-1 rounded border cursor-pointer"
          :class="selectedCategoryFilter === cat ? 'bg-[#0F766E] text-white border-[#0F766E]' : 'bg-white text-[#475569] border-[#E2E8F0]'"
          @click="selectedCategoryFilter = cat"
        >
          {{ categoryLabels[cat] }}
        </button>
      </div>

      <div
        v-for="unit in filteredUnits"
        :key="unit.id"
        data-testid="study-knowledge-unit-card"
        class="rounded-md border border-[#E2E8F0] bg-white p-4 space-y-3"
      >
        <div class="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-2">
          <div class="space-y-1">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="px-2 py-0.5 rounded bg-teal-50 text-[#0F766E] border border-teal-200 text-[10px] font-bold">
                {{ categoryLabels[unit.category] || unit.category }}
              </span>
              <span class="px-2 py-0.5 rounded bg-slate-100 text-[#475569] text-[10px] font-mono">
                {{ unit.visualType }}
              </span>
              <span class="text-[11px] font-mono text-[#64748B]">
                來源頁碼：第 {{ unit.sourcePages.join(', ') || '原檔' }} 頁
              </span>
            </div>
            <h5 class="text-sm font-bold text-[#1E293B]">{{ unit.title }}</h5>
          </div>
          <span class="text-xs font-bold text-[#D97706]">{{ '★'.repeat(unit.learningPriority) }}</span>
        </div>

        <!-- LAYER 1: Quick Grasp (Always visible cleanly) -->
        <div class="rounded bg-[#F0FDFA] border border-[#99F6E4] px-3 py-2 text-xs text-[#115E59]">
          <strong>一句話重點：</strong>
          <template v-for="(seg, sIdx) in splitSegments(unit.oneLineSummary || unit.coreConcept)" :key="sIdx">
            <mark
              v-if="seg.isKeyTerm"
              class="px-1 rounded font-semibold cursor-pointer"
              :class="recallMaskActive && !revealedTokenKeys[`${unit.id}-cc-${sIdx}`] ? 'bg-[#CBD5E1] text-transparent' : 'bg-[#FEF08A] text-[#1E293B]'"
              @click="toggleRevealToken(`${unit.id}-cc-${sIdx}`)"
            >{{ seg.text }}</mark>
            <span v-else>{{ seg.text }}</span>
          </template>
        </div>

        <p v-if="activeSimplificationMode !== '極簡模式'" class="text-xs text-[#334155] leading-relaxed">
          <strong>白話解釋：</strong>{{ unit.plainExplanation || unit.explanation }}
        </p>

        <ul
          v-if="activeSimplificationMode !== '極簡模式' && unit.keyTakeaways && unit.keyTakeaways.length > 0"
          class="list-disc pl-5 space-y-1 text-xs text-[#334155]"
        >
          <li v-for="(pt, pIdx) in unit.keyTakeaways" :key="pIdx">{{ pt }}</li>
        </ul>

        <div v-if="unit.mustMemorize && unit.mustMemorize.length > 0" class="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span class="font-semibold text-[#92400E]">必背門檻：</span>
          <span
            v-for="(num, nIdx) in unit.mustMemorize"
            :key="nIdx"
            class="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-[#92400E] font-semibold"
          >{{ num }}</span>
        </div>

        <!-- Embedded Visual Diagram or Table inside Unit -->
        <div v-if="unit.visualData?.mermaidCode" class="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3">
          <p v-if="unit.visualData.caption" class="text-[11px] text-[#64748B] mb-2">{{ unit.visualData.caption }}</p>
          <MermaidDiagram :code="unit.visualData.mermaidCode" />
        </div>

        <div v-if="unit.comparisonData || unit.visualData?.table" class="overflow-x-auto">
          <p class="text-[11px] font-semibold text-[#0F766E] mb-1">{{ (unit.comparisonData || unit.visualData?.table)?.title }}</p>
          <table class="w-full text-xs border-collapse">
            <thead>
              <tr class="bg-[#F0FDFA] text-[#0F766E]">
                <th v-for="(hdr, hIdx) in (unit.comparisonData || unit.visualData?.table)?.headers" :key="hIdx" class="text-left px-3 py-1.5 border border-[#E2E8F0]">{{ hdr }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, rIdx) in (unit.comparisonData || unit.visualData?.table)?.rows" :key="rIdx" class="odd:bg-white even:bg-[#F8FAFC]">
                <td v-for="(cell, cIdx) in row" :key="cIdx" class="px-3 py-1.5 border border-[#E2E8F0] text-[#334155]">{{ cell }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="unit.visualData?.contrastPairs?.length" class="space-y-1.5 text-xs">
          <div
            v-for="(pair, pIdx) in unit.visualData.contrastPairs"
            :key="pIdx"
            class="grid grid-cols-2 gap-2"
          >
            <div class="rounded border border-red-200 bg-red-50 px-3 py-2 text-[#991B1B]">{{ pair.myth }}</div>
            <div class="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-[#166534]">{{ pair.fact }}</div>
          </div>
        </div>

        <!-- Unified Common Mistake Visual Tag -->
        <div
          v-if="unit.commonMistakes.length > 0 && activeSimplificationMode !== '極簡模式'"
          data-testid="study-common-mistake-badge"
          class="rounded border border-[#F59E0B] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]"
        >
          <strong>易錯觀念提醒：</strong>{{ unit.commonMistakes.join('；') }}
        </div>

        <!-- LAYER 2: Deep Dive (Expandable, open automatically in 完整學習模式 / 原文參考模式) -->
        <details
          v-if="unit.conditions.length > 0 || unit.exceptions.length > 0 || unit.examples.length > 0 || unit.detailedExplanation"
          :open="activeSimplificationMode === '完整學習模式' || activeSimplificationMode === '原文參考模式'"
          class="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-2"
        >
          <summary class="cursor-pointer font-semibold text-[#1E293B]">
            第二層：深入理解（適用條件・例外但書・實務案例）
          </summary>
          <div class="grid grid-cols-2 gap-3 pt-2">
            <div v-if="unit.conditions.length > 0" class="rounded border border-[#E2E8F0] bg-white p-2.5 space-y-1">
              <div class="font-semibold text-[#1E293B]">適用條件</div>
              <ul class="list-disc pl-4 space-y-0.5 text-[#475569]">
                <li v-for="(c, cIdx) in unit.conditions" :key="cIdx">{{ c }}</li>
              </ul>
            </div>
            <div v-if="unit.exceptions.length > 0" class="rounded border border-amber-200 bg-amber-50/50 p-2.5 space-y-1">
              <div class="font-semibold text-[#92400E]">例外與但書規定</div>
              <ul class="list-disc pl-4 space-y-0.5 text-[#78350F]">
                <li v-for="(ex, eIdx) in unit.exceptions" :key="eIdx">{{ ex }}</li>
              </ul>
            </div>
          </div>
          <p v-if="unit.examples.length > 0" class="text-[#334155]">
            <strong>實務案例：</strong>{{ unit.examples.join('；') }}
          </p>
          <p v-if="unit.detailedExplanation" class="text-[#475569]">
            {{ unit.detailedExplanation }}
          </p>
        </details>

        <!-- LAYER 3: Collapsed Original Reference -->
        <details
          :open="activeSimplificationMode === '原文參考模式'"
          data-testid="study-layer3-original"
          class="rounded border border-dashed border-[#CBD5E1] bg-slate-50/70 px-3 py-2 text-[11px] text-[#64748B]"
        >
          <summary class="cursor-pointer font-medium text-[#475569]">
            第三層：原始條文與 PDF 頁碼來源參考（預設收合・第 {{ unit.sourcePages.join(', ') || '原檔' }} 頁）
          </summary>
          <p class="mt-1.5 whitespace-pre-line leading-relaxed text-[#475569]">
            {{ unit.originalText || unit.sourceReferences.join('；') }}
          </p>
        </details>
      </div>

      <!-- Chapter 30s Quick Review Area (Section 9) -->
      <div
        v-if="guide.chapterQuickReview"
        data-testid="study-quick-review-card"
        class="rounded-md border border-[#0F766E]/40 bg-[#F0FDFA] p-4 space-y-2.5 text-xs"
      >
        <h5 class="text-sm font-bold text-[#0F766E]">本章考前 30 秒快速複習區</h5>
        <p class="font-semibold text-[#1E293B]">一句話總結：{{ guide.chapterQuickReview.chapterSummaryOneLine }}</p>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <div class="font-semibold text-[#115E59] mb-1">必須理解的核心觀念</div>
            <ul class="list-disc pl-4 space-y-0.5 text-[#334155]">
              <li v-for="(c, idx) in guide.chapterQuickReview.mustUnderstandConcepts" :key="idx">{{ c }}</li>
            </ul>
          </div>
          <div>
            <div class="font-semibold text-[#92400E] mb-1">30 秒速記衝刺要點</div>
            <ul class="list-disc pl-4 space-y-0.5 text-[#78350F]">
              <li v-for="(c, idx) in guide.chapterQuickReview.thirtySecondCramNotes" :key="idx">{{ c }}</li>
            </ul>
          </div>
        </div>
      </div>

      <!-- Collapsed by Default: Background & Metadata Appendix -->
      <details
        v-if="guide.backgroundAndMetadata && guide.backgroundAndMetadata.length > 0"
        data-testid="study-background-appendix"
        class="rounded-md border border-[#CBD5E1] bg-[#F8FAFC] p-3 text-xs"
      >
        <summary class="cursor-pointer font-semibold text-[#475569] flex items-center justify-between">
          <span>
            附錄：法規制定年份、修法沿革與來源中繼資訊（預設收合・{{ guide.backgroundAndMetadata.length }} 筆・不列入必背考點）
          </span>
          <ChevronDown class="h-4 w-4 text-[#64748B]" aria-hidden="true" />
        </summary>
        <ul class="mt-2.5 space-y-1.5 border-t border-[#E2E8F0] pt-2 text-[#475569]">
          <li v-for="bg in guide.backgroundAndMetadata" :key="bg.id">
            <span class="px-1.5 py-0.5 rounded bg-slate-200 text-[10px] font-mono mr-1.5">{{ bg.classification }}</span>
            <strong>{{ bg.title }}</strong>：{{ bg.content }}
            <span class="text-[#64748B]">（第 {{ bg.sourcePages.join(', ') }} 頁）</span>
          </li>
        </ul>
      </details>
    </div>

    <!-- Tab 2: Visual Diagrams + Comparison Tables + Compatibility Sections -->
    <div v-show="activeTab === 'visual'" class="space-y-4">
      <div
        v-if="guide.diagrams && guide.diagrams.length > 0"
        data-testid="study-diagrams-section"
        class="space-y-3"
      >
        <h5 class="text-xs font-semibold uppercase tracking-wider text-[#0F766E] flex items-center gap-1.5">
          <GitBranch class="h-3.5 w-3.5" aria-hidden="true" />
          <span>視覺化邏輯與流程架構圖</span>
        </h5>
        <div class="grid grid-cols-1 gap-3">
          <div v-for="diag in guide.diagrams" :key="diag.id" class="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2">
            <div class="text-xs font-semibold text-[#1E293B]">{{ diag.title }}</div>
            <p v-if="diag.caption" class="text-[11px] text-[#64748B]">{{ diag.caption }}</p>
            <div class="rounded bg-white border border-[#E2E8F0] p-3">
              <MermaidDiagram :code="diag.mermaidCode" />
            </div>
          </div>
        </div>
      </div>

      <div
        v-if="guide.comparisonTables && guide.comparisonTables.length > 0"
        data-testid="study-tables-section"
        class="space-y-3"
      >
        <h5 class="text-xs font-semibold uppercase tracking-wider text-[#0F766E] flex items-center gap-1.5">
          <Table2 class="h-3.5 w-3.5" aria-hidden="true" />
          <span>條件／概念並排比較對照表</span>
        </h5>
        <div v-for="tbl in guide.comparisonTables" :key="tbl.id" class="rounded-md border border-[#E2E8F0] bg-white p-4 space-y-2.5">
          <div class="text-xs font-semibold text-[#1E293B]">{{ tbl.title }}</div>
          <div class="overflow-x-auto">
            <table class="w-full text-xs border-collapse">
              <thead>
                <tr class="bg-[#F0FDFA] text-[#0F766E]">
                  <th v-for="(hdr, hIdx) in tbl.headers" :key="hIdx" class="text-left px-3 py-2 border border-[#E2E8F0]">{{ hdr }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, rIdx) in tbl.rows" :key="rIdx" class="odd:bg-white even:bg-[#F8FAFC]">
                  <td v-for="(cell, cIdx) in row" :key="cIdx" class="px-3 py-2 border border-[#E2E8F0]">{{ cell }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-if="tbl.takeaway" class="text-xs text-[#115E59] bg-[#F0FDFA] border border-[#99F6E4] rounded px-3 py-1.5">
            <strong>比較關鍵：</strong>{{ tbl.takeaway }}
          </p>
        </div>
      </div>

      <div v-if="guide.sections.length > 0" class="space-y-2">
        <div
          v-for="sec in guide.sections"
          :key="sec.id"
          data-testid="study-guide-section-item"
          class="rounded-md border border-[#E2E8F0] bg-white p-3 text-xs space-y-1.5"
        >
          <div class="font-semibold text-[#1E293B]">{{ sec.title }}</div>
          <div class="text-[#475569]">{{ sec.summary }}</div>
        </div>
      </div>
    </div>

    <!-- Tab 3: Substantive Mandatory Numbers (Historical Dates Excluded!) + Flashcards -->
    <div v-show="activeTab === 'numbers'" class="space-y-4">
      <div class="rounded-md border border-[#E2E8F0] bg-white p-4 space-y-3">
        <div class="flex items-center justify-between">
          <h5 class="text-xs font-semibold text-[#1E293B]">實質法定數字・門檻・時數總表（已排除制定與修法年份）</h5>
          <span class="text-[11px] text-[#64748B]">每項皆標註適用前提與來源頁碼</span>
        </div>
        <table class="w-full text-xs border-collapse">
          <thead>
            <tr class="bg-[#FFFBEB] text-[#92400E]">
              <th class="text-left px-3 py-2 border border-[#E2E8F0]">門檻／數值</th>
              <th class="text-left px-3 py-2 border border-[#E2E8F0]">適用情境</th>
              <th class="text-left px-3 py-2 border border-[#E2E8F0]">法條／條件與例外</th>
              <th class="text-left px-3 py-2 border border-[#E2E8F0]">頁碼</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="!guide.mandatoryNumbers || guide.mandatoryNumbers.length === 0">
              <td colspan="4" class="px-3 py-4 text-center text-[#64748B] border border-[#E2E8F0]">
                本批教材未擷取到需強制背誦的實質數字門檻（已自動排除歷史年份）。
              </td>
            </tr>
            <tr v-for="(num, idx) in guide.mandatoryNumbers" :key="idx" class="odd:bg-white even:bg-[#F8FAFC]">
              <td class="px-3 py-2 border border-[#E2E8F0] font-bold text-[#0F766E]">{{ num.numberValue }} {{ num.unit }}</td>
              <td class="px-3 py-2 border border-[#E2E8F0] text-[#334155]">{{ num.context }}</td>
              <td class="px-3 py-2 border border-[#E2E8F0] text-[#475569]">
                {{ num.regulationOrCondition }}
                <span v-if="num.exceptionNote" class="text-[#92400E]">（例外：{{ num.exceptionNote }}）</span>
              </td>
              <td class="px-3 py-2 border border-[#E2E8F0] font-mono text-[#64748B]">{{ num.pdfPage }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="guide.flashcards.length > 0" class="space-y-3">
        <h5 class="text-xs font-semibold text-[#1E293B] flex items-center gap-1.5">
          <HelpCircle class="h-3.5 w-3.5 text-[#0F766E]" aria-hidden="true" />
          <span>主動回憶閃卡（Active Recall）</span>
        </h5>
        <div class="grid grid-cols-2 gap-3">
          <div
            v-for="(fc, idx) in guide.flashcards"
            :key="fc.id"
            data-testid="study-flashcard-item"
            class="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2 text-xs"
          >
            <div class="font-semibold text-[#1E293B]">Q{{ idx + 1 }}. {{ fc.question }}</div>
            <div v-if="fc.hint" class="text-[11px] text-[#64748B] flex items-center gap-1">
              <Lightbulb class="h-3 w-3 text-[#D97706]" aria-hidden="true" /><span>{{ fc.hint }}</span>
            </div>
            <button
              type="button"
              class="px-2.5 py-1 rounded border border-[#0F766E] text-[#0F766E] bg-white font-semibold hover:bg-teal-50 cursor-pointer"
              @click="toggleFlashcard(fc.id)"
            >
              {{ revealedFlashcardIds[fc.id] ? '隱藏答案' : '顯示答案' }}
            </button>
            <div v-if="revealedFlashcardIds[fc.id]" class="rounded bg-white border border-[#E2E8F0] p-2.5 text-[#334155]">
              {{ fc.answer }}
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Tab 4: Interactive Quiz -->
    <div v-show="activeTab === 'quiz'" class="space-y-4">
      <div class="flex items-center justify-between rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs">
        <span>共 {{ quizList.length }} 題理解與條件判斷測驗</span>
        <div class="flex items-center gap-2">
          <span v-if="quizSubmitted" class="font-bold text-[#0F766E]">得分：{{ quizScore }} / {{ quizList.length }}</span>
          <button
            type="button"
            class="px-3 py-1 rounded border border-[#CBD5E1] bg-white text-[#334155] cursor-pointer"
            @click="resetQuiz"
          >
            重新作答
          </button>
          <button
            type="button"
            data-testid="vue-quiz-submit-btn"
            class="px-3 py-1 rounded bg-[#0F766E] text-white font-semibold cursor-pointer"
            @click="submitQuiz"
          >
            交卷並查看解析
          </button>
        </div>
      </div>

      <div
        v-for="(qz, qIdx) in quizList"
        :key="qz.id"
        data-testid="study-quiz-question"
        class="rounded-md border border-[#E2E8F0] bg-white p-4 space-y-2.5 text-xs"
      >
        <div class="flex items-center justify-between text-[11px] text-[#64748B]">
          <span>題目 {{ qIdx + 1 }}・{{ qz.category }}・難度：{{ qz.difficulty }}</span>
          <span class="font-mono">{{ qz.pdfPage }}</span>
        </div>
        <p class="font-semibold text-[#1E293B] text-sm">{{ qz.question }}</p>
        <div class="space-y-1.5">
          <button
            v-for="(opt, oIdx) in qz.options"
            :key="oIdx"
            type="button"
            class="w-full text-left px-3 py-2 rounded border transition-colors cursor-pointer"
            :class="[
              !quizSubmitted && selectedAnswers[qz.id] === oIdx ? 'border-[#0F766E] bg-teal-50 font-semibold' : 'border-[#E2E8F0] bg-[#F8FAFC]',
              quizSubmitted && oIdx === qz.correctIndex ? 'border-emerald-500 bg-emerald-50 text-emerald-900 font-bold' : '',
              quizSubmitted && selectedAnswers[qz.id] === oIdx && oIdx !== qz.correctIndex ? 'border-red-400 bg-red-50 text-red-900' : '',
            ]"
            @click="selectAnswer(qz.id, oIdx)"
          >
            {{ opt }}
          </button>
        </div>
        <div v-if="quizSubmitted" class="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-1">
          <div class="flex items-center gap-1.5 font-semibold" :class="selectedAnswers[qz.id] === qz.correctIndex ? 'text-[#15803D]' : 'text-[#DC2626]'">
            <CheckCircle2 class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{{ selectedAnswers[qz.id] === qz.correctIndex ? '答對！' : '答錯，請對照正解邏輯：' }}</span>
          </div>
          <p class="text-[#334155]">{{ qz.explanation }}</p>
          <p v-if="qz.wrongOptionNotes" class="text-[#64748B]">易錯分析：{{ qz.wrongOptionNotes }}</p>
        </div>
      </div>
    </div>

    <!-- Tab 5: Tutor Agent -->
    <div v-show="activeTab === 'tutor'">
      <StudyTutorPanel :guide="guide" />
    </div>
  </div>
</template>
