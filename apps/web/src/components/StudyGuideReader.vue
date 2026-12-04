<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { StudyGuideDocument, StudyQuizQuestion } from '@safeagent/shared';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  GitBranch,
  HelpCircle,
  Lightbulb,
  RotateCcw,
  Star,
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
  download: [guide: StudyGuideDocument];
  openTab: [guide: StudyGuideDocument];
}>();

const activeReaderTab = ref<'visual' | 'modules' | 'numbers_cards' | 'quiz' | 'tutor'>('visual');
const recallMaskActive = ref(false);
const revealedTokenKeys = ref<Record<string, boolean>>({});
const expandedSectionIds = ref<Record<string, boolean>>({});
const revealedFlashcardIds = ref<Record<string, boolean>>({});

// In-app interactive quiz state
const quizMode = ref<'all' | 'wrong'>('all');
const selectedAnswers = ref<Record<string, number>>({});
const quizSubmitted = ref(false);
const wrongQuestionIds = ref<string[]>([]);

watch(
  () => props.guide,
  (guide) => {
    activeReaderTab.value = 'visual';
    const expanded: Record<string, boolean> = {};
    guide.sections.forEach((sec) => {
      expanded[sec.id] = true;
    });
    expandedSectionIds.value = expanded;
    revealedFlashcardIds.value = {};
    revealedTokenKeys.value = {};
    selectedAnswers.value = {};
    quizSubmitted.value = false;
    wrongQuestionIds.value = [];
  },
  { immediate: true },
);

const TOKEN_SPLIT_REGEX =
  /(第\s*\d+(?:\s*之\s*\d+)?\s*條(?:\s*之\s*\d+)?|(?<![\d.])\d+\s*(?:小時|年)|\d+(?:\.\d+)?\s*(?:公尺|公分|毫米|日|天|分鐘|秒|歲|%|％|ppm|dB|分貝|伏特|V|度|公斤|kg|分)|LOTO|SDS|FR|SR|PPE|上鎖掛牌|局限空間|局部排氣|防墜|漏電斷路器)/g;

const TOKEN_MATCH_REGEX =
  /^(?:第\s*\d+(?:\s*之\s*\d+)?\s*條(?:\s*之\s*\d+)?|\d+\s*(?:小時|年)|\d+(?:\.\d+)?\s*(?:公尺|公分|毫米|日|天|分鐘|秒|歲|%|％|ppm|dB|分貝|伏特|V|度|公斤|kg|分)|LOTO|SDS|FR|SR|PPE|上鎖掛牌|局限空間|局部排氣|防墜|漏電斷路器)$/;

interface TextSegment {
  text: string;
  isKeyTerm: boolean;
}

function splitSegments(text: string): TextSegment[] {
  return text
    .split(TOKEN_SPLIT_REGEX)
    .filter((part) => part.length > 0)
    .map((part) => ({
      text: part,
      isKeyTerm: TOKEN_MATCH_REGEX.test(part),
    }));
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

function toggleSection(id: string): void {
  expandedSectionIds.value = {
    ...expandedSectionIds.value,
    [id]: !expandedSectionIds.value[id],
  };
}

function toggleFlashcard(id: string): void {
  revealedFlashcardIds.value = {
    ...revealedFlashcardIds.value,
    [id]: !revealedFlashcardIds.value[id],
  };
}

const displayedQuizQuestions = computed<StudyQuizQuestion[]>(() => {
  const all = props.guide.quizQuestions ?? [];
  if (quizMode.value === 'wrong') {
    return all.filter((q) => wrongQuestionIds.value.includes(q.id));
  }
  return all;
});

const quizScore = computed(() => {
  const list = displayedQuizQuestions.value;
  if (!quizSubmitted.value || list.length === 0) return 0;
  return list.filter((q) => selectedAnswers.value[q.id] === q.correctIndex).length;
});

function selectQuizOption(questionId: string, optionIndex: number): void {
  if (quizSubmitted.value) return;
  selectedAnswers.value = { ...selectedAnswers.value, [questionId]: optionIndex };
}

function submitQuiz(): void {
  quizSubmitted.value = true;
  const wrongSet = new Set(wrongQuestionIds.value);
  for (const q of displayedQuizQuestions.value) {
    const chosen = selectedAnswers.value[q.id];
    if (chosen !== undefined && chosen !== q.correctIndex) {
      wrongSet.add(q.id);
    }
  }
  wrongQuestionIds.value = Array.from(wrongSet);
}

function resetQuiz(): void {
  selectedAnswers.value = {};
  quizSubmitted.value = false;
}
</script>

<template>
  <div
    data-testid="study-guide-reader"
    class="rounded-lg border border-[#CBD5E1] bg-[#FBFDFC] p-5 space-y-5"
  >
    <!-- Reader Toolbar -->
    <div class="flex items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
      <div class="space-y-1.5">
        <button
          type="button"
          class="inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] hover:underline cursor-pointer"
          @click="emit('back')"
        >
          <ArrowLeft class="h-3.5 w-3.5" aria-hidden="true" />
          <span>返回教材主題列表</span>
        </button>

        <div class="flex items-center gap-2 flex-wrap">
          <h4 class="text-lg font-bold text-[#1E293B]">{{ guide.title }}</h4>
          <StatusBadge :label="guide.category" tone="primary" :show-dot="false" />
          <span class="px-2 py-0.5 rounded bg-slate-100 text-[#475569] text-[11px] font-medium">
            {{ guide.sourceFileName }}
          </span>
        </div>
        <p class="text-xs text-[#475569] leading-relaxed">{{ guide.overview }}</p>

        <p
          v-if="guide.lawVersionNotice"
          class="text-[11px] text-[#92400E] bg-amber-50 border border-amber-200 rounded px-2.5 py-1 inline-block"
        >
          {{ guide.lawVersionNotice }}
        </p>

        <p
          v-if="guide.unreadablePages && guide.unreadablePages.length > 0"
          class="text-[11px] text-[#DC2626] bg-red-50 border border-red-200 rounded px-2.5 py-1 flex items-center gap-1.5"
        >
          <AlertTriangle class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>PDF 第 {{ guide.unreadablePages.join('、') }} 頁疑似為掃描影像或無可擷取文字層，未納入整理。</span>
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          data-testid="toggle-recall-mask-btn"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium cursor-pointer transition-colors"
          :class="
            recallMaskActive
              ? 'bg-[#D97706] text-white'
              : 'border border-[#0F766E] text-[#0F766E] bg-white hover:bg-teal-50'
          "
          @click="toggleRecallMask"
        >
          <EyeOff v-if="recallMaskActive" class="h-3.5 w-3.5" aria-hidden="true" />
          <Eye v-else class="h-3.5 w-3.5" aria-hidden="true" />
          <span>{{ recallMaskActive ? '關閉遮罩（顯示考點）' : '考點遮罩背誦模式' }}</span>
        </button>
        <button
          type="button"
          data-testid="download-study-html-btn"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#0F766E] text-white text-xs font-medium hover:bg-[#0D655E] cursor-pointer"
          @click="emit('download', guide)"
        >
          <Download class="h-3.5 w-3.5" aria-hidden="true" />
          <span>下載離線互動網站 (.html)</span>
        </button>
        <button
          type="button"
          class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#E2E8F0] bg-white text-xs text-[#334155] hover:bg-slate-50 cursor-pointer"
          @click="emit('openTab', guide)"
        >
          <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
          <span>新分頁開啟</span>
        </button>
      </div>
    </div>

    <!-- Topic Switcher Tabs -->
    <div class="flex flex-wrap gap-2 border-b border-[#E2E8F0] pb-3">
      <button
        type="button"
        class="px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors"
        :class="
          activeReaderTab === 'visual'
            ? 'bg-[#0F766E] text-white'
            : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-slate-50'
        "
        @click="activeReaderTab = 'visual'"
      >
        1. 圖示與對照表（{{ guide.diagrams?.length ?? 0 }} 圖 / {{ guide.comparisonTables?.length ?? 0 }} 表）
      </button>
      <button
        type="button"
        class="px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors"
        :class="
          activeReaderTab === 'modules'
            ? 'bg-[#0F766E] text-white'
            : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-slate-50'
        "
        @click="activeReaderTab = 'modules'"
      >
        2. 考照／概念重點（{{ (guide.examModules?.length || guide.sections.length) }}）
      </button>
      <button
        type="button"
        class="px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors"
        :class="
          activeReaderTab === 'numbers_cards'
            ? 'bg-[#0F766E] text-white'
            : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-slate-50'
        "
        @click="activeReaderTab = 'numbers_cards'"
      >
        3. 數字必背與閃卡（{{ guide.mandatoryNumbers?.length ?? 0 }} 數 / {{ guide.flashcards.length }} 卡）
      </button>
      <button
        type="button"
        class="px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors"
        :class="
          activeReaderTab === 'quiz'
            ? 'bg-[#0F766E] text-white'
            : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-slate-50'
        "
        @click="activeReaderTab = 'quiz'"
      >
        4. 模擬測驗與錯題本（{{ guide.quizQuestions?.length ?? 0 }}）
      </button>
      <button
        type="button"
        class="px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors"
        :class="
          activeReaderTab === 'tutor'
            ? 'bg-[#0F766E] text-white'
            : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-slate-50'
        "
        @click="activeReaderTab = 'tutor'"
      >
        5. AI 陪讀圖表助教
      </button>
    </div>

    <!-- Tab 1: Visual Diagrams & Comparison Tables -->
    <div v-show="activeReaderTab === 'visual'" class="space-y-4">
      <div
        v-if="guide.diagrams && guide.diagrams.length > 0"
        data-testid="study-diagrams-section"
        class="space-y-3"
      >
        <div class="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
          <GitBranch class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
          <span>圖示記憶區（流程圖／判定樹／概念架構）</span>
        </div>
        <MermaidDiagram
          v-for="diag in guide.diagrams"
          :key="diag.id"
          :code="diag.mermaidCode"
          :title="diag.title"
          :caption="diag.caption"
        />
      </div>

      <div
        v-if="guide.comparisonTables && guide.comparisonTables.length > 0"
        data-testid="study-tables-section"
        class="space-y-3"
      >
        <div class="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
          <Table2 class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
          <span>表格分析（條件對照・法規差異整理）</span>
        </div>
        <div
          v-for="tbl in guide.comparisonTables"
          :key="tbl.id"
          class="rounded-md border border-[#E2E8F0] bg-white p-4 space-y-2.5"
        >
          <h5 class="text-xs font-semibold text-[#1E293B]">{{ tbl.title }}</h5>
          <div class="overflow-x-auto">
            <table class="w-full border-collapse text-xs">
              <thead>
                <tr class="bg-teal-50 text-[#0F766E] text-left">
                  <th
                    v-for="header in tbl.headers"
                    :key="header"
                    class="border border-[#E2E8F0] px-3 py-2 font-semibold"
                  >
                    {{ header }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, rIdx) in tbl.rows" :key="rIdx" class="even:bg-[#F8FAFC]">
                  <td
                    v-for="(cell, cIdx) in row"
                    :key="cIdx"
                    class="border border-[#E2E8F0] px-3 py-2 text-[#334155]"
                  >
                    {{ cell }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div
            v-if="tbl.takeaway"
            class="rounded bg-teal-50/70 border border-teal-200 px-3 py-2 text-[11px] text-[#115E59]"
          >
            <strong>比較關鍵：</strong>{{ tbl.takeaway }}
          </div>
        </div>
      </div>

      <div
        v-if="guide.mnemonics.length > 0"
        class="rounded-md border border-purple-200 bg-purple-50/60 p-4 space-y-2"
      >
        <div class="flex items-center gap-1.5 text-xs font-semibold text-purple-900">
          <Lightbulb class="h-4 w-4 text-purple-600" aria-hidden="true" />
          <span>Agent 自編口訣與速記提示</span>
        </div>
        <ul class="space-y-1 text-xs text-purple-950 list-disc pl-5">
          <li v-for="mnemonic in guide.mnemonics" :key="mnemonic">{{ mnemonic }}</li>
        </ul>
      </div>
    </div>

    <!-- Tab 2: Exam Modules & Conceptual Units -->
    <div v-show="activeReaderTab === 'modules'" class="space-y-3">
      <!-- Structured Exam Prep Modules if generated -->
      <div v-if="guide.examModules && guide.examModules.length > 0" class="space-y-3">
        <div class="text-[11px] text-[#64748B]">
          星號標示為「Agent 建議學習優先度（1～3 星）」，非官方實際出題頻率。
        </div>
        <article
          v-for="mod in guide.examModules"
          :key="mod.id"
          class="rounded-md border border-[#E2E8F0] bg-white p-4 space-y-2.5 text-xs"
        >
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-2">
              <span class="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold text-[11px]">
                {{ mod.moduleCode }} {{ mod.moduleName }}
              </span>
              <h5 class="text-sm font-semibold text-[#1E293B]">{{ mod.title }}</h5>
            </div>
            <div class="flex items-center gap-2 text-[11px]">
              <span class="inline-flex items-center gap-0.5 text-amber-600 font-semibold">
                <Star class="h-3 w-3 fill-amber-500" aria-hidden="true" />
                <span>建議優先度 {{ mod.priorityStars }}★</span>
              </span>
              <span class="px-2 py-0.5 rounded bg-slate-100 text-[#475569]">{{ mod.pdfPage }}</span>
              <span class="px-2 py-0.5 rounded bg-purple-50 text-purple-700">{{ mod.sourceTag }}</span>
            </div>
          </div>

          <p class="text-[#334155] leading-relaxed">{{ mod.summary }}</p>

          <ul class="space-y-1 text-[#1E293B] list-disc pl-5">
            <li v-for="(kp, kIdx) in mod.keyPoints" :key="kIdx">{{ kp }}</li>
          </ul>

          <div
            v-if="mod.conditionOrException"
            class="rounded bg-orange-50/70 border border-orange-200 px-3 py-2 text-[#9A3412]"
          >
            <strong>適用條件與例外：</strong>{{ mod.conditionOrException }}
          </div>
          <div
            v-if="mod.commonConfusion"
            class="rounded bg-red-50/70 border border-red-200 px-3 py-2 text-[#991B1B]"
          >
            <strong>易混淆提醒：</strong>{{ mod.commonConfusion }}
          </div>
          <div
            v-if="mod.memoryHook"
            class="rounded bg-purple-50/70 border border-purple-200 px-3 py-2 text-[#5B21B6]"
          >
            <strong>記憶方法：</strong>{{ mod.memoryHook }}
          </div>
        </article>
      </div>

      <!-- Fallback/Additional Collapsible Sections -->
      <div class="space-y-2.5">
        <div
          v-for="(sec, idx) in guide.sections"
          :key="sec.id"
          data-testid="study-guide-section-item"
          class="rounded-md border border-[#E2E8F0] bg-white overflow-hidden"
        >
          <button
            type="button"
            class="w-full flex items-center justify-between gap-3 px-4 py-3 text-left bg-[#F8FAFC] hover:bg-slate-100/80 cursor-pointer"
            @click="toggleSection(sec.id)"
          >
            <div class="flex items-center gap-2.5">
              <span class="inline-flex items-center justify-center h-5 w-5 rounded-full bg-[#0F766E] text-white text-[11px] font-bold">
                {{ idx + 1 }}
              </span>
              <span class="text-sm font-semibold text-[#1E293B]">{{ sec.title }}</span>
            </div>
            <ChevronDown
              v-if="expandedSectionIds[sec.id]"
              class="h-4 w-4 text-[#64748B]"
              aria-hidden="true"
            />
            <ChevronRight v-else class="h-4 w-4 text-[#64748B]" aria-hidden="true" />
          </button>

          <div v-if="expandedSectionIds[sec.id]" class="p-4 space-y-3 text-xs border-t border-[#E2E8F0]">
            <p class="text-[#475569] leading-relaxed">{{ sec.summary }}</p>
            <ul class="space-y-2 text-[#1E293B] leading-relaxed list-disc pl-5">
              <li v-for="(pt, ptIdx) in sec.bulletPoints" :key="ptIdx">
                <template v-for="(seg, sIdx) in splitSegments(pt)" :key="sIdx">
                  <button
                    v-if="seg.isKeyTerm"
                    type="button"
                    class="inline px-1.5 py-0.5 mx-0.5 rounded font-semibold transition-colors"
                    :class="
                      recallMaskActive && !revealedTokenKeys[`${sec.id}-${ptIdx}-${sIdx}`]
                        ? 'bg-slate-300 text-transparent select-none cursor-pointer'
                        : 'bg-amber-200/80 text-[#1E293B]'
                    "
                    @click="toggleRevealToken(`${sec.id}-${ptIdx}-${sIdx}`)"
                  >
                    {{ seg.text }}
                  </button>
                  <span v-else>{{ seg.text }}</span>
                </template>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>

    <!-- Tab 3: Mandatory Numbers & Flashcards -->
    <div v-show="activeReaderTab === 'numbers_cards'" class="space-y-5">
      <div
        v-if="guide.mandatoryNumbers && guide.mandatoryNumbers.length > 0"
        class="rounded-md border border-[#E2E8F0] bg-white p-4 space-y-3"
      >
        <h5 class="text-xs font-semibold text-[#C2410C]">03 數字必背表（附單位、適用情境與頁碼）</h5>
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-xs">
            <thead>
              <tr class="bg-orange-50 text-[#9A3412] text-left">
                <th class="border border-[#E2E8F0] px-3 py-2 font-semibold">數值與單位</th>
                <th class="border border-[#E2E8F0] px-3 py-2 font-semibold">適用情境</th>
                <th class="border border-[#E2E8F0] px-3 py-2 font-semibold">法規與條件說明</th>
                <th class="border border-[#E2E8F0] px-3 py-2 font-semibold">PDF 頁碼</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, idx) in guide.mandatoryNumbers" :key="idx" class="even:bg-[#F8FAFC]">
                <td class="border border-[#E2E8F0] px-3 py-2 font-bold text-[#0F766E]">
                  {{ row.numberValue }} {{ row.unit }}
                </td>
                <td class="border border-[#E2E8F0] px-3 py-2 text-[#1E293B]">{{ row.context }}</td>
                <td class="border border-[#E2E8F0] px-3 py-2 text-[#334155]">{{ row.regulationOrCondition }}</td>
                <td class="border border-[#E2E8F0] px-3 py-2 text-[#64748B]">{{ row.pdfPage }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div v-if="guide.flashcards.length > 0" class="space-y-3">
        <div class="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
          <HelpCircle class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
          <span>翻面記憶閃卡（共 {{ guide.flashcards.length }} 題）</span>
        </div>

        <div class="grid grid-cols-2 gap-3">
          <article
            v-for="(fc, fIdx) in guide.flashcards"
            :key="fc.id"
            data-testid="study-flashcard-item"
            class="rounded-md border border-[#E2E8F0] bg-white p-4 space-y-2.5 text-xs"
          >
            <div class="font-semibold text-[#1E293B] leading-relaxed">
              Q{{ fIdx + 1 }}. {{ fc.question }}
            </div>
            <div v-if="fc.hint" class="text-[11px] text-[#64748B]">提示：{{ fc.hint }}</div>
            <div>
              <button
                type="button"
                class="px-2.5 py-1 rounded border border-[#0F766E] text-[#0F766E] text-[11px] font-medium hover:bg-teal-50 cursor-pointer"
                @click="toggleFlashcard(fc.id)"
              >
                {{ revealedFlashcardIds[fc.id] ? '隱藏答案' : '顯示答案' }}
              </button>
            </div>
            <div
              v-if="revealedFlashcardIds[fc.id]"
              class="rounded bg-[#F8FAFC] border border-[#E2E8F0] p-3 text-[#334155] leading-relaxed"
            >
              {{ fc.answer }}
            </div>
          </article>
        </div>
      </div>
    </div>

    <!-- Tab 4: Interactive Practice Quiz & Wrong Book -->
    <div v-show="activeReaderTab === 'quiz'" class="space-y-4">
      <div class="flex items-center justify-between gap-4 bg-white border border-[#E2E8F0] rounded-md p-3.5 text-xs">
        <span class="text-[#92400E] font-medium">
          本區測驗為 Agent 依據教材自動生成之模擬練習題（非官方歷屆考題）。
        </span>
        <div class="flex items-center gap-2">
          <button
            type="button"
            class="px-2.5 py-1 rounded border cursor-pointer"
            :class="quizMode === 'all' ? 'bg-[#0F766E] text-white border-[#0F766E]' : 'border-[#E2E8F0] text-[#475569]'"
            @click="quizMode = 'all'; resetQuiz()"
          >
            全部題目（{{ guide.quizQuestions?.length ?? 0 }}）
          </button>
          <button
            type="button"
            class="px-2.5 py-1 rounded border cursor-pointer"
            :class="quizMode === 'wrong' ? 'bg-[#DC2626] text-white border-[#DC2626]' : 'border-[#E2E8F0] text-[#475569]'"
            @click="quizMode = 'wrong'; resetQuiz()"
          >
            錯題本（{{ wrongQuestionIds.length }}）
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E2E8F0] text-[#334155] hover:bg-slate-50 cursor-pointer"
            @click="resetQuiz"
          >
            <RotateCcw class="h-3 w-3" aria-hidden="true" />
            <span>重新測驗</span>
          </button>
        </div>
      </div>

      <div
        v-if="displayedQuizQuestions.length === 0"
        class="rounded-md border border-dashed border-[#CBD5E1] bg-white p-8 text-center text-xs text-[#64748B]"
      >
        {{ quizMode === 'wrong' ? '目前沒有錯題紀錄，做得很好！' : '此教材尚未產出模擬測驗題。' }}
      </div>

      <template v-else>
        <article
          v-for="(q, qIdx) in displayedQuizQuestions"
          :key="q.id"
          class="rounded-md border border-[#E2E8F0] bg-white p-4 space-y-2.5 text-xs"
        >
          <div class="flex items-center gap-2 flex-wrap">
            <span class="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold">{{ q.category }}</span>
            <span class="px-2 py-0.5 rounded bg-orange-50 text-orange-700">{{ q.difficulty }}</span>
            <span class="px-2 py-0.5 rounded bg-slate-100 text-[#475569]">{{ q.pdfPage }}</span>
          </div>
          <p class="text-sm font-semibold text-[#1E293B]">{{ qIdx + 1 }}. {{ q.question }}</p>

          <div class="space-y-1.5">
            <button
              v-for="(opt, oIdx) in q.options"
              :key="oIdx"
              type="button"
              class="w-full text-left px-3 py-2 rounded border text-xs transition-colors cursor-pointer"
              :class="
                quizSubmitted
                  ? oIdx === q.correctIndex
                    ? 'bg-emerald-50 border-emerald-400 text-emerald-900 font-semibold'
                    : selectedAnswers[q.id] === oIdx
                      ? 'bg-red-50 border-red-400 text-red-900'
                      : 'bg-white border-[#E2E8F0] text-[#475569]'
                  : selectedAnswers[q.id] === oIdx
                    ? 'bg-teal-50 border-[#0F766E] text-[#0F766E] font-medium'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#334155] hover:bg-white'
              "
              @click="selectQuizOption(q.id, oIdx)"
            >
              {{ opt }}
            </button>
          </div>

          <div
            v-if="quizSubmitted"
            class="rounded bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-1 text-xs"
          >
            <div class="flex items-center gap-1.5 font-semibold" :class="selectedAnswers[q.id] === q.correctIndex ? 'text-[#16A34A]' : 'text-[#DC2626]'">
              <CheckCircle2 class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{{ selectedAnswers[q.id] === q.correctIndex ? '回答正確！' : '答錯（已收入錯題本）' }}</span>
            </div>
            <p class="text-[#334155]"><strong>解析：</strong>{{ q.explanation }}</p>
            <p v-if="q.wrongOptionNotes" class="text-[#64748B]"><strong>選項差異說明：</strong>{{ q.wrongOptionNotes }}</p>
          </div>
        </article>

        <div class="flex items-center justify-between bg-white border border-[#E2E8F0] rounded-md p-4 text-xs">
          <div class="font-semibold text-[#1E293B]">
            {{
              quizSubmitted
                ? `本次得分：${quizScore} / ${displayedQuizQuestions.length}（${Math.round((quizScore / displayedQuizQuestions.length) * 100)}%）`
                : '請點選各題選項後按右側交卷計分'
            }}
          </div>
          <button
            type="button"
            class="px-4 py-2 rounded bg-[#0F766E] text-white font-semibold hover:bg-[#0D655E] cursor-pointer"
            @click="submitQuiz"
          >
            交卷計分與看詳解
          </button>
        </div>
      </template>
    </div>

    <!-- Tab 5: Dedicated Study Tutor Agent -->
    <div v-show="activeReaderTab === 'tutor'">
      <StudyTutorPanel :guide="guide" />
    </div>
  </div>
</template>
