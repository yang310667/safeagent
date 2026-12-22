<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import type {
  KnowledgeCategory,
  LearnerLevelOption,
  StudyGuideDocument,
  StudyGuideModelChoice,
  StudyLabPhase1Analysis,
  StudyLabPreferences,
  StudyPresentationOption,
  StudyPurposeOption,
  StudySimplificationLevel,
} from '@safeagent/shared';
import {
  AlertTriangle,
  ArrowRight,
  BookOpenCheck,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  FileUp,
  Loader2,
  Pencil,
  Sparkles,
  Trash2,
  X,
} from 'lucide-vue-next';
import StatusBadge from '@/components/StatusBadge.vue';
import StudyGuideReader from '@/components/StudyGuideReader.vue';
import { ApiClientError } from '@/services/api-client';
import { requestAiStudyGuide } from '@/services/learning.service';
import { useLearningStore } from '@/stores/learning';
import { useSystemStore } from '@/stores/system';
import { analyzeDocumentForStudyLab, buildPhase1AnalysisFromText } from '@/utils/document-parser';
import { buildLocalStudyGuide, renderStudyGuideHtml, runStudyQualityReview } from '@/utils/study-guide-builder';
import { repairStudyGuideMermaidDiagrams } from '@safeagent/shared';

defineProps<{
  categories: KnowledgeCategory[];
}>();

const learningStore = useLearningStore();
const systemStore = useSystemStore();

const isAgentEnabled = computed(() => Boolean(systemStore.config?.agentEnabled));

// StudyLab V2 Stages:
// 'idle' -> 'interview' (Phase 1 Diagnosis + Section 9 Questions) -> 'prototype_review' (3 Representative Units Confirmation) -> Saved Library / Reader
const workflowStage = ref<'idle' | 'interview' | 'prototype_review'>('idle');
const phase1Analysis = ref<StudyLabPhase1Analysis | null>(null);
const prototypeGuide = ref<StudyGuideDocument | null>(null);

const customTitleInput = ref('');
const selectedCategory = ref<KnowledgeCategory | ''>('');
const useAiEnhancement = ref(true);
const selectedAiModel = ref<StudyGuideModelChoice>('gpt-4.1-mini');
const showPasteBox = ref(false);
const showOfficialLinks = ref(false);
const pastedTitle = ref('');
const pastedText = ref('');

const isProcessing = ref(false);
const statusMessage = ref<string | null>(null);
const errorMessage = ref<string | null>(null);

// Section 9 Questionnaire State (defaults clean & editable, preserveHistoricalEvolution = false)
const preferences = reactive<StudyLabPreferences>({
  purpose: '證照考試準備',
  certificationName: '職業安全衛生管理員',
  examType: '學術科測驗',
  learnerLevel: '正在準備考試',
  depth: '完整考試版',
  simplificationLevel: '重點模式',
  presentations: ['定義比較表', '差異比較表', '流程圖', '決策樹', '權責矩陣', '數字必背表', '正誤對照', '模擬測驗'],
  includeFlashcardsAndQuiz: true,
  allowExternalSupplement: false,
  preserveHistoricalEvolution: false,
  websiteFeatures: {
    darkMode: true,
    keywordSearch: true,
    progressTracking: true,
    favorites: true,
    wrongAnswerNotebook: true,
    randomQuiz: true,
    printFriendly: true,
    pageCitations: true,
  },
});

const purposeOptions: StudyPurposeOption[] = [
  '證照考試準備',
  '學校課程複習',
  '工作專業知識',
  '初學者入門',
  '考前快速複習',
  '其他自訂目標',
];

const simplificationOptions: Array<{ value: StudySimplificationLevel; desc: string }> = [
  { value: '極簡模式', desc: '一句話重點、必背數字與比較表' },
  { value: '重點模式', desc: '白話解釋、核心觀念、圖表與易錯提醒（預設推薦）' },
  { value: '完整學習模式', desc: '含適用條件、例外、實務案例與測驗' },
  { value: '原文參考模式', desc: '同時展開第三層原始條文對照' },
];

const presentationOptions: StudyPresentationOption[] = [
  '定義比較表',
  '差異比較表',
  '流程圖',
  '決策樹',
  '權責矩陣',
  '巢狀圖／樹狀圖',
  '數字必背表',
  '正誤對照',
  '情境案例',
  '翻面記憶卡',
  '模擬測驗',
];

const learnerLevelOptions: LearnerLevelOption[] = [
  '完全沒有基礎',
  '具備基礎觀念',
  '已經上過相關課程',
  '正在準備考試',
  '具備實務工作經驗',
];

const selectedGuideId = ref<string | null>(null);
const selectedGuide = computed(
  () => learningStore.studyGuides.find((g) => g.id === selectedGuideId.value) ?? null,
);

const editingId = ref<string | null>(null);
const editingTitle = ref('');

function togglePresentation(option: StudyPresentationOption): void {
  if (preferences.presentations.includes(option)) {
    preferences.presentations = preferences.presentations.filter((item) => item !== option);
  } else {
    preferences.presentations = [...preferences.presentations, option];
  }
}

async function handleFileUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  errorMessage.value = null;
  statusMessage.value = null;
  isProcessing.value = true;

  try {
    const analysis = await analyzeDocumentForStudyLab(file);
    phase1Analysis.value = analysis;
    if (!customTitleInput.value.trim()) {
      customTitleInput.value = analysis.fileName.replace(/\.(pdf|docx|md|markdown|txt)$/i, '');
    }
    if (!selectedCategory.value) {
      selectedCategory.value = analysis.detectedCategory;
    }
    selectedGuideId.value = null;
    prototypeGuide.value = null;
    workflowStage.value = 'interview';
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : 'PDF 逐頁解析失敗';
  } finally {
    isProcessing.value = false;
    input.value = '';
  }
}

function handleStartPastedAnalysis(): void {
  if (!pastedText.value.trim()) {
    errorMessage.value = '請先貼上教材文字內容。';
    return;
  }
  errorMessage.value = null;
  const title = pastedTitle.value.trim() || customTitleInput.value.trim() || '貼上講義教材';
  phase1Analysis.value = buildPhase1AnalysisFromText({
    fileName: `${title}.md`,
    sourceType: 'markdown',
    totalPages: 1,
    readablePagesCount: 1,
    unreadableOrScannedPages: [],
    rawTextWithPageMarkers: pastedText.value.trim(),
  });
  customTitleInput.value = title;
  selectedCategory.value = phase1Analysis.value.detectedCategory;
  pastedText.value = '';
  pastedTitle.value = '';
  showPasteBox.value = false;
  selectedGuideId.value = null;
  prototypeGuide.value = null;
  workflowStage.value = 'interview';
}

function resetWizard(): void {
  phase1Analysis.value = null;
  prototypeGuide.value = null;
  workflowStage.value = 'idle';
  errorMessage.value = null;
}

async function runGenerationStage(stage: 'prototypes' | 'full'): Promise<void> {
  if (!phase1Analysis.value) return;

  isProcessing.value = true;
  errorMessage.value = null;
  statusMessage.value = null;

  const analysis = phase1Analysis.value;
  const title = customTitleInput.value.trim() || analysis.fileName;
  const preferredCategory = selectedCategory.value || analysis.detectedCategory;
  const snapshotPrefs: StudyLabPreferences = JSON.parse(JSON.stringify(preferences));

  try {
    let generated: StudyGuideDocument | null = null;

    if (useAiEnhancement.value && isAgentEnabled.value) {
      try {
        const aiResult = await requestAiStudyGuide({
          title,
          sourceFileName: analysis.fileName,
          sourceType: analysis.sourceType,
          category: preferredCategory,
          rawText: analysis.rawTextWithPageMarkers,
          model: selectedAiModel.value,
          stage,
          preferences: snapshotPrefs,
          unreadablePages: analysis.unreadableOrScannedPages,
        });
        const normalizedAiResult = repairStudyGuideMermaidDiagrams(aiResult);
        const createdAt = new Date().toISOString();
        const qualityReport = normalizedAiResult.qualityReport ?? runStudyQualityReview(normalizedAiResult);
        generated = {
          id: `guide-${Date.now()}`,
          title: normalizedAiResult.title,
          category: normalizedAiResult.category,
          overview: normalizedAiResult.overview,
          generationStage: stage,
          knowledgeUnits: normalizedAiResult.knowledgeUnits ?? [],
          chapterQuickReview: normalizedAiResult.chapterQuickReview,
          paragraphAnalyses: normalizedAiResult.paragraphAnalyses,
          comparisonTables: normalizedAiResult.comparisonTables ?? [],
          diagrams: normalizedAiResult.diagrams ?? [],
          mandatoryNumbers: normalizedAiResult.mandatoryNumbers ?? [],
          quizQuestions: normalizedAiResult.quizQuestions ?? [],
          backgroundAndMetadata: normalizedAiResult.backgroundAndMetadata ?? [],
          qualityReport,
          sections: normalizedAiResult.sections,
          flashcards: normalizedAiResult.flashcards,
          mnemonics: normalizedAiResult.mnemonics,
          lawVersionNotice: normalizedAiResult.lawVersionNotice,
          unreadablePages: analysis.unreadableOrScannedPages,
          preferences: snapshotPrefs,
          sourceFileName: analysis.fileName,
          sourceType: analysis.sourceType,
          generatedBy: 'ai_enhanced',
          model: aiResult.model,
          createdAt,
          htmlContent: renderStudyGuideHtml({
            ...normalizedAiResult,
            qualityReport,
            unreadablePages: analysis.unreadableOrScannedPages,
            preferences: snapshotPrefs,
            sourceFileName: analysis.fileName,
            sourceType: analysis.sourceType,
            generatedBy: 'ai_enhanced',
            createdAt,
          }),
        };
      } catch (err) {
        if (err instanceof ApiClientError && (err.isNetworkError || err.isTimeout)) {
          // fall through cleanly to deterministic V2 parser
        }
      }
    }

    if (!generated) {
      generated = buildLocalStudyGuide({
        title,
        sourceFileName: analysis.fileName,
        sourceType: analysis.sourceType,
        category: preferredCategory,
        rawText: analysis.rawTextWithPageMarkers,
        stage,
        preferences: snapshotPrefs,
        unreadablePages: analysis.unreadableOrScannedPages,
      });
    }

    if (stage === 'prototypes') {
      prototypeGuide.value = generated;
      workflowStage.value = 'prototype_review';
    } else {
      learningStore.addStudyGuide(generated);
      selectedGuideId.value = generated.id;
      prototypeGuide.value = null;
      phase1Analysis.value = null;
      workflowStage.value = 'idle';
      customTitleInput.value = '';
      statusMessage.value = `已完成 StudyLab V2 品質審查並產生「${generated.title}」教材（${generated.knowledgeUnits?.length ?? generated.sections.length} 個主題單元）。`;
    }
  } finally {
    isProcessing.value = false;
  }
}

function handleDownloadHtml(guide: StudyGuideDocument): void {
  const blob = new Blob([guide.htmlContent], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${guide.title.replace(/[^\w\u4e00-\u9fff-]+/g, '_')}.html`;
  link.click();
  URL.revokeObjectURL(url);
}

function startRename(guide: StudyGuideDocument): void {
  editingId.value = guide.id;
  editingTitle.value = guide.title;
}

function cancelRename(): void {
  editingId.value = null;
  editingTitle.value = '';
}

function saveRename(id: string): void {
  learningStore.renameStudyGuide(id, editingTitle.value);
  editingId.value = null;
  editingTitle.value = '';
}

function handleDeleteGuide(id: string): void {
  if (selectedGuideId.value === id) selectedGuideId.value = null;
  if (editingId.value === id) cancelRename();
  learningStore.removeStudyGuide(id);
}
</script>

<template>
  <section
    class="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-5"
    data-testid="study-guide-studio"
  >
    <!-- Studio Header -->
    <div class="flex items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4">
      <div class="space-y-1">
        <div class="flex items-center gap-2">
          <BookOpenCheck class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
          <h3 class="text-sm font-semibold text-[#1E293B]">
            StudyLab AI V2｜主題理解與視覺比較教材建置工作流
          </h3>
          <StatusBadge label="九大知識分類・三類日期過濾・試作 3 單元確認" tone="primary" :show-dot="false" />
        </div>
        <p class="text-xs text-[#64748B]">
          流程：1. PDF 逐頁解析與分類（抽離制定／修法年份） → 2. 學習需求訪談 → 3. 先試作 3 個代表單元確認 → 4. 完整教材與離線 HTML 匯出。
        </p>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <button
          type="button"
          class="px-3 py-1.5 rounded border border-[#E2E8F0] text-xs text-[#475569] hover:bg-slate-50 cursor-pointer"
          @click="showOfficialLinks = !showOfficialLinks"
        >
          {{ showOfficialLinks ? '收合官方載點' : '官方題庫／法規載點' }}
        </button>
        <button
          type="button"
          class="px-3 py-1.5 rounded border border-[#E2E8F0] text-xs text-[#334155] hover:bg-slate-50 cursor-pointer"
          @click="showPasteBox = !showPasteBox"
        >
          {{ showPasteBox ? '收合貼上區' : '貼上文字啟動流程' }}
        </button>
      </div>
    </div>

    <div
      v-if="showOfficialLinks"
      class="rounded-md bg-[#F8FAFC] border border-[#E2E8F0] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569]"
    >
      <span>請提供真實原始 PDF 或由此取得官方公開 PDF 後上傳解析：</span>
      <div class="flex flex-wrap items-center gap-3">
        <a href="https://law.moj.gov.tw/" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-[#0F766E] font-medium hover:underline">
          <span>全國法規資料庫</span><ExternalLink class="h-3 w-3" aria-hidden="true" />
        </a>
        <a href="https://www.wdasec.gov.tw/" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-[#0F766E] font-medium hover:underline">
          <span>技檢中心（乙級題庫）</span><ExternalLink class="h-3 w-3" aria-hidden="true" />
        </a>
      </div>
    </div>

    <!-- Upload Bar (Idle Stage) -->
    <div v-if="workflowStage === 'idle'" class="grid grid-cols-12 gap-3 items-end text-xs">
      <div class="col-span-3">
        <label class="block font-semibold text-[#475569] mb-1" for="study-custom-title">教材主題名稱（選填）</label>
        <input
          id="study-custom-title"
          v-model="customTitleInput"
          data-testid="study-guide-title-input"
          type="text"
          placeholder="例如：職業安全衛生法規重點"
          class="w-full rounded border border-[#CBD5E1] px-3 py-2 text-xs focus:border-[#0F766E] focus:outline-none"
        />
      </div>

      <div class="col-span-2">
        <label class="block font-semibold text-[#475569] mb-1" for="study-category">領域分類</label>
        <select
          id="study-category"
          v-model="selectedCategory"
          class="w-full rounded border border-[#CBD5E1] px-2.5 py-2 text-xs bg-white focus:border-[#0F766E] focus:outline-none"
        >
          <option value="">自動偵測</option>
          <option v-for="cat in categories" :key="cat" :value="cat">{{ cat }}</option>
        </select>
      </div>

      <div class="col-span-3">
        <label class="block font-semibold text-[#475569] mb-1" for="study-ai-model">AI 模型</label>
        <select
          id="study-ai-model"
          v-model="selectedAiModel"
          :disabled="!isAgentEnabled || !useAiEnhancement"
          class="w-full rounded border border-[#CBD5E1] px-2.5 py-2 text-xs bg-white disabled:bg-slate-100"
        >
          <option value="gpt-4.1-mini">gpt-4.1-mini（快速均衡）</option>
          <option value="gpt-4.1">gpt-4.1（深度教學）</option>
        </select>
      </div>

      <div class="col-span-2 flex items-center pb-2">
        <label class="inline-flex items-center gap-1.5 cursor-pointer text-xs text-[#334155]">
          <input v-model="useAiEnhancement" type="checkbox" :disabled="!isAgentEnabled" class="rounded text-[#0F766E]" />
          <span class="inline-flex items-center gap-1">
            <Sparkles class="h-3.5 w-3.5 text-[#0F766E]" aria-hidden="true" />
            <span>{{ isAgentEnabled ? 'AI 深度編整' : '本機引擎' }}</span>
          </span>
        </label>
      </div>

      <div class="col-span-2">
        <label
          class="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-[#0F766E] text-white font-semibold hover:bg-[#0D655E] transition-colors cursor-pointer"
          :class="{ 'opacity-60 pointer-events-none': isProcessing }"
        >
          <Loader2 v-if="isProcessing" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <FileUp v-else class="h-3.5 w-3.5" aria-hidden="true" />
          <span>{{ isProcessing ? '解析中...' : '上傳 PDF / Word' }}</span>
          <input
            type="file"
            accept=".pdf,.docx,.md,.markdown,.txt"
            data-testid="study-material-file-input"
            class="hidden"
            @change="handleFileUpload"
          />
        </label>
      </div>
    </div>

    <!-- Paste Panel -->
    <div v-if="showPasteBox && workflowStage === 'idle'" class="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3 text-xs">
      <div class="flex items-center gap-3">
        <input
          v-model="pastedTitle"
          type="text"
          placeholder="教材標題（例如：職業安全衛生法規講義）"
          class="flex-1 rounded border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
        />
        <button
          type="button"
          class="px-4 py-2 rounded bg-[#0F766E] text-white font-semibold hover:bg-[#0D655E] cursor-pointer"
          @click="handleStartPastedAnalysis"
        >
          開始 V2 解析與知識分類
        </button>
      </div>
      <textarea
        v-model="pastedText"
        rows="4"
        placeholder="貼上原始講義文字，將先分析知識分類與日期類型，並先試作 3 個代表單元給您確認..."
        class="w-full rounded border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
      />
    </div>

    <p v-if="statusMessage" class="text-xs text-[#0F766E] bg-teal-50 border border-teal-200 rounded px-3 py-2">{{ statusMessage }}</p>
    <p v-if="errorMessage" class="text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded px-3 py-2">{{ errorMessage }}</p>

    <!-- STAGE 1 & 2: Phase 1 Analysis (9-Categories & 3-Date Discrimination) + Section 9 Questionnaire -->
    <div
      v-if="workflowStage === 'interview' && phase1Analysis"
      data-testid="studylab-phase1-panel"
      class="rounded-lg border border-[#0F766E]/40 bg-[#F8FAFC] p-5 space-y-5 text-xs"
    >
      <div class="flex items-start justify-between gap-4 border-b border-[#E2E8F0] pb-3">
        <div>
          <span class="text-[11px] font-bold text-[#0F766E] uppercase">Step 1 & 2｜知識分類分析・日期過濾報告與需求訪談</span>
          <h4 class="text-base font-bold text-[#1E293B] mt-0.5">{{ phase1Analysis.fileName }}</h4>
        </div>
        <button type="button" class="text-xs text-[#64748B] hover:text-[#1E293B] cursor-pointer" @click="resetWizard">
          取消重新上傳
        </button>
      </div>

      <!-- 3 Diagnostic Cards Showing Date Discrimination & Classification -->
      <div class="grid grid-cols-3 gap-3">
        <div class="rounded bg-white border border-[#E2E8F0] p-3 space-y-1">
          <div class="font-semibold text-[#1E293B]">PDF 可讀頁數與主題章節</div>
          <div class="text-[#475569]">共 <strong>{{ phase1Analysis.totalPages }} 頁</strong>（可讀 {{ phase1Analysis.readablePagesCount }} 頁）</div>
          <div class="text-[#64748B]">主題：{{ phase1Analysis.detectedTopics.slice(0, 3).join('、') }}</div>
          <div v-if="(phase1Analysis.duplicateGroupsDetected ?? 0) > 0" class="text-[11px] text-[#0F766E]">
            已偵測 {{ phase1Analysis.duplicateGroupsDetected }} 處跨頁重複段落（將自動 MERGE 合併）。
          </div>
        </div>

        <div class="rounded bg-white border border-emerald-200 p-3 space-y-1">
          <div class="font-semibold text-emerald-900">第一類：實質考試數字（保留）</div>
          <div class="text-emerald-800">
            {{ phase1Analysis.substantiveNumbersFound.slice(0, 5).join('、') || '尚無顯著數值門檻' }}
          </div>
          <div v-if="phase1Analysis.legalApplicabilityDatesFound.length > 0" class="text-[11px] text-[#0F766E]">
            第二類適用生效日：{{ phase1Analysis.legalApplicabilityDatesFound.slice(0, 3).join('、') }}
          </div>
        </div>

        <div class="rounded bg-white border border-amber-200 p-3 space-y-1">
          <div class="font-semibold text-[#92400E]">第三類：歷史背景年份（預設抽離）</div>
          <div class="text-[#78350F]">
            已識別並排除：{{ phase1Analysis.historicalBackgroundDatesFiltered.slice(0, 5).join('、') || '無歷史年份雜訊' }}
          </div>
          <div class="text-[11px] text-[#64748B]">不會混入必背數字表或主要章節。</div>
        </div>
      </div>

      <div
        v-if="phase1Analysis.unreadableOrScannedPages.length > 0"
        class="rounded border border-red-200 bg-red-50 px-3 py-2 text-[#DC2626] flex items-center gap-2"
      >
        <AlertTriangle class="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>警告：第 {{ phase1Analysis.unreadableOrScannedPages.join('、') }} 頁無法擷取文字層（疑似掃描頁），系統不會假裝完成分析。</span>
      </div>

      <!-- Section 9: 8-Item Learner Questionnaire -->
      <div class="rounded-md border border-[#E2E8F0] bg-white p-4 space-y-4">
        <h5 class="text-sm font-semibold text-[#1E293B]">請確認學習需求（確認後將先產出 3 個代表性試作單元）</h5>

        <div class="grid grid-cols-12 gap-3">
          <div class="col-span-3">
            <label class="block font-semibold text-[#475569] mb-1">1. 學習目標</label>
            <select v-model="preferences.purpose" class="w-full rounded border border-[#CBD5E1] px-2.5 py-2 text-xs bg-white">
              <option v-for="p in purposeOptions" :key="p" :value="p">{{ p }}</option>
            </select>
          </div>
          <div class="col-span-3">
            <label class="block font-semibold text-[#475569] mb-1">2. 考試名稱／類型</label>
            <input v-model="preferences.certificationName" type="text" class="w-full rounded border border-[#CBD5E1] px-2.5 py-2 text-xs" />
          </div>
          <div class="col-span-3">
            <label class="block font-semibold text-[#475569] mb-1">3. 學習者程度</label>
            <select v-model="preferences.learnerLevel" class="w-full rounded border border-[#CBD5E1] px-2.5 py-2 text-xs bg-white">
              <option v-for="lvl in learnerLevelOptions" :key="lvl" :value="lvl">{{ lvl }}</option>
            </select>
          </div>
          <div class="col-span-3">
            <label class="block font-semibold text-[#475569] mb-1">4. 教材精簡程度（推薦重點模式）</label>
            <select
              v-model="preferences.simplificationLevel"
              data-testid="studylab-simplification-select"
              class="w-full rounded border border-[#CBD5E1] px-2.5 py-2 text-xs bg-white"
            >
              <option v-for="s in simplificationOptions" :key="s.value" :value="s.value">{{ s.value }} — {{ s.desc }}</option>
            </select>
          </div>
        </div>

        <div>
          <label class="block font-semibold text-[#475569] mb-1.5">5. 偏好的視覺化方式（可複選）</label>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="opt in presentationOptions"
              :key="opt"
              type="button"
              class="px-2.5 py-1 rounded border text-[11px] cursor-pointer"
              :class="preferences.presentations.includes(opt) ? 'bg-[#0F766E] text-white border-[#0F766E]' : 'bg-white text-[#475569] border-[#E2E8F0]'"
              @click="togglePresentation(opt)"
            >
              {{ opt }}
            </button>
          </div>
        </div>

        <div class="flex flex-wrap gap-5 pt-1 text-xs text-[#334155]">
          <label class="inline-flex items-center gap-1.5"><input v-model="preferences.includeFlashcardsAndQuiz" type="checkbox" /> 6. 包含翻面記憶卡與測驗</label>
          <label class="inline-flex items-center gap-1.5"><input v-model="preferences.allowExternalSupplement" type="checkbox" /> 7. 允許補充教材以外實務解析</label>
          <label class="inline-flex items-center gap-1.5"><input v-model="preferences.preserveHistoricalEvolution" type="checkbox" /> 8. 保留歷史沿革於主章節（預設勾除、收合至附錄）</label>
        </div>

        <div class="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
          <button
            type="button"
            data-testid="studylab-generate-prototypes-btn"
            :disabled="isProcessing"
            class="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#0F766E] text-white font-semibold hover:bg-[#0D655E] cursor-pointer disabled:opacity-60"
            @click="runGenerationStage('prototypes')"
          >
            <Loader2 v-if="isProcessing" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <ArrowRight v-else class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{{ isProcessing ? '產生 3 個試作單元中...' : '產生 3 個代表性教材試作單元（供確認）' }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- STAGE 3: 3 Prototype Units Preview & Explicit User Confirmation Gate -->
    <div
      v-if="workflowStage === 'prototype_review' && prototypeGuide"
      data-testid="studylab-prototype-review"
      class="rounded-lg border-2 border-[#0F766E] bg-white p-5 space-y-4 text-xs"
    >
      <div class="flex items-start justify-between gap-4 border-b border-[#E2E8F0] pb-3">
        <div>
          <span class="text-[11px] font-bold text-[#0F766E] uppercase">Step 3｜三個代表性試作單元預覽與確認</span>
          <h4 class="text-base font-bold text-[#1E293B] mt-0.5">
            請確認以下 3 個試作單元（觀念圖解＋比較/數字＋流程/情境）
          </h4>
          <p class="text-[#92400E] font-medium mt-1">
            這樣的整理深度及圖表呈現方式是否符合你的學習需求？有哪些地方希望增加、減少或調整？
          </p>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button
            type="button"
            class="px-3 py-1.5 rounded border border-[#CBD5E1] text-[#475569] hover:bg-slate-50 cursor-pointer"
            @click="workflowStage = 'interview'"
          >
            調整規則並重新試作
          </button>
          <button
            type="button"
            data-testid="studylab-confirm-full-btn"
            :disabled="isProcessing"
            class="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#0F766E] text-white font-semibold hover:bg-[#0D655E] cursor-pointer disabled:opacity-60"
            @click="runGenerationStage('full')"
          >
            <CheckCircle2 class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{{ isProcessing ? '完整教材生成中...' : '確認滿意，開始完整教材生成' }}</span>
          </button>
        </div>
      </div>

      <!-- Reuse StudyGuideReader to preview the 3 representative prototype units live -->
      <StudyGuideReader
        :guide="prototypeGuide"
        @back="workflowStage = 'interview'"
        @download-html="handleDownloadHtml"
      />
    </div>

    <!-- Active Saved Reader -->
    <StudyGuideReader
      v-if="selectedGuide && workflowStage === 'idle'"
      :guide="selectedGuide"
      @back="selectedGuideId = null"
      @download-html="handleDownloadHtml"
    />

    <!-- Saved Study Guides Library Grid -->
    <div v-else-if="workflowStage === 'idle'" class="space-y-2.5">
      <div
        v-if="learningStore.studyGuides.length === 0"
        data-testid="study-guides-empty"
        class="rounded-md border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-6 py-8 text-center text-xs text-[#64748B]"
      >
        尚未產生主題教材；請上傳 PDF 或 Word，系統將先進行知識分類與 3 個單元試作確認，再生成完整複習網站。
      </div>

      <div v-else class="grid grid-cols-3 gap-3">
        <div
          v-for="guide in learningStore.studyGuides"
          :key="guide.id"
          data-testid="study-guide-card"
          class="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] hover:border-[#0F766E] transition-colors p-4 flex flex-col justify-between gap-3 cursor-pointer"
          @click="selectedGuideId = guide.id"
        >
          <div class="space-y-2">
            <div class="flex items-start justify-between gap-2">
              <div class="flex flex-wrap items-center gap-1.5">
                <StatusBadge :label="guide.category" tone="primary" :show-dot="false" />
                <StatusBadge label="V2 主題重構" tone="success" :show-dot="false" />
              </div>
              <div class="flex items-center gap-1" @click.stop>
                <button
                  type="button"
                  title="下載離線 HTML"
                  class="p-1 text-[#64748B] hover:text-[#0F766E] cursor-pointer"
                  @click="handleDownloadHtml(guide)"
                >
                  <Download class="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  title="重新命名"
                  class="p-1 text-[#64748B] hover:text-[#1E293B] cursor-pointer"
                  @click="startRename(guide)"
                >
                  <Pencil class="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  title="刪除教材"
                  class="p-1 text-[#64748B] hover:text-[#DC2626] cursor-pointer"
                  @click="handleDeleteGuide(guide.id)"
                >
                  <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div v-if="editingId === guide.id" class="flex items-center gap-1.5" @click.stop>
              <input v-model="editingTitle" type="text" class="flex-1 rounded border border-[#0F766E] px-2 py-1 text-xs bg-white" @keyup.enter="saveRename(guide.id)" />
              <button type="button" class="p-1 text-[#0F766E]" @click="saveRename(guide.id)"><Check class="h-3.5 w-3.5" aria-hidden="true" /></button>
              <button type="button" class="p-1 text-[#64748B]" @click="cancelRename"><X class="h-3.5 w-3.5" aria-hidden="true" /></button>
            </div>
            <h4 v-else class="text-sm font-semibold text-[#1E293B] line-clamp-2">{{ guide.title }}</h4>
            <p class="text-[11px] text-[#475569] line-clamp-2">{{ guide.overview }}</p>
          </div>

          <div class="flex items-center justify-between text-[11px] text-[#64748B] border-t border-[#E2E8F0] pt-2">
            <span>{{ guide.knowledgeUnits?.length ?? guide.sections.length }} 單元 · {{ guide.quizQuestions?.length ?? 0 }} 題</span>
            <span class="inline-flex items-center gap-1 text-[#0F766E] font-semibold">
              <span>開啟教材</span><ArrowRight class="h-3 w-3" aria-hidden="true" />
            </span>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
