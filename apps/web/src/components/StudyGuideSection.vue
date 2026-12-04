<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import type {
  KnowledgeCategory,
  LearnerLevelOption,
  StudyDepthOption,
  StudyGuideDocument,
  StudyGuideModelChoice,
  StudyLabPhase1Analysis,
  StudyLabPreferences,
  StudyPresentationOption,
  StudyPurposeOption,
} from '@safeagent/shared';
import {
  AlertTriangle,
  ArrowRight,
  BookOpenCheck,
  Check,
  CheckCircle2,
  ClipboardCheck,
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
import { buildLocalStudyGuide, renderStudyGuideHtml } from '@/utils/study-guide-builder';

const props = defineProps<{
  categories: KnowledgeCategory[];
}>();

const learningStore = useLearningStore();
const systemStore = useSystemStore();

const isAgentEnabled = computed(() => Boolean(systemStore.config?.agentEnabled));

// Wizard Workflow Stage:
// 'idle' = Upload / Saved Library -> 'interview' (Phase 1 + 2) -> 'proposal' (Phase 5) -> 'reader' (Phase 6 HTML)
const workflowStage = ref<'idle' | 'interview' | 'proposal'>('idle');
const phase1Analysis = ref<StudyLabPhase1Analysis | null>(null);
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

// Phase 2 User Preferences State (Pre-populated intelligently for OSH Exam)
const preferences = reactive<StudyLabPreferences>({
  purpose: '證照考試準備',
  certificationName: '職業安全衛生管理員（乙級技術士）',
  examType: '學術科電腦化測驗',
  depth: '完整考試版',
  presentations: ['重點比較表', '流程圖', '數字必背表', '模擬選擇題', '翻面記憶卡', '實際案例'],
  learnerLevel: '正在準備考試',
  websiteFeatures: {
    darkMode: true,
    keywordSearch: true,
    progressTracking: true,
    favorites: true,
    wrongAnswerNotebook: true,
    randomQuiz: true,
    examMode: true,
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

const depthOptions: Array<{ value: StudyDepthOption; desc: string }> = [
  { value: '精簡版', desc: '只整理核心觀念' },
  { value: '標準版', desc: '完整重點、比較表與觀念說明' },
  { value: '詳細版', desc: '含條件、例外、案例與補充解釋' },
  { value: '完整考試版', desc: '涵蓋7大考照模組、數字必背與測驗' },
];

const presentationOptions: StudyPresentationOption[] = [
  '重點比較表',
  '流程圖',
  '階層關係圖',
  '數字必背表',
  '知識卡片',
  '實際案例',
  '翻面記憶卡',
  '模擬選擇題',
  '是非題',
  '情境題',
];

const learnerLevelOptions: LearnerLevelOption[] = [
  '完全沒有基礎',
  '具備基礎觀念',
  '已經上過相關課程',
  '正在準備考試',
  '具備實務工作經驗',
];

function togglePresentation(opt: StudyPresentationOption): void {
  if (preferences.presentations.includes(opt)) {
    preferences.presentations = preferences.presentations.filter((item) => item !== opt);
  } else {
    preferences.presentations = [...preferences.presentations, opt];
  }
}

// Topic Reader & Rename State
const selectedGuideId = ref<string | null>(null);
const selectedGuide = computed(
  () => learningStore.studyGuides.find((g) => g.id === selectedGuideId.value) ?? null,
);
const editingId = ref<string | null>(null);
const editingTitle = ref('');

// Phase 1: Parse uploaded file WITHOUT directly generating HTML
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
    workflowStage.value = 'interview';
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : 'Phase 1 PDF 解析失敗';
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
  workflowStage.value = 'interview';
}

// Phase 2 -> Phase 5: Show structured Proposal & wait for explicit confirmation
function proceedToProposal(): void {
  if (!phase1Analysis.value) return;
  workflowStage.value = 'proposal';
}

function resetWizard(): void {
  phase1Analysis.value = null;
  workflowStage.value = 'idle';
  errorMessage.value = null;
}

// Phase 6: Execute HTML learning website generation ONLY after explicit user confirmation
async function handleConfirmAndGenerate(): Promise<void> {
  if (!phase1Analysis.value) return;

  isProcessing.value = true;
  errorMessage.value = null;
  statusMessage.value = null;

  const analysis = phase1Analysis.value;
  const title = customTitleInput.value.trim() || analysis.fileName;
  const preferredCategory = selectedCategory.value || analysis.detectedCategory;
  const snapshotPrefs: StudyLabPreferences = JSON.parse(JSON.stringify(preferences));

  try {
    if (useAiEnhancement.value && isAgentEnabled.value) {
      try {
        const aiResult = await requestAiStudyGuide({
          title,
          sourceFileName: analysis.fileName,
          sourceType: analysis.sourceType,
          category: preferredCategory,
          rawText: analysis.rawTextWithPageMarkers,
          model: selectedAiModel.value,
          preferences: snapshotPrefs,
          unreadablePages: analysis.unreadableOrScannedPages,
        });
        const createdAt = new Date().toISOString();
        const guide: StudyGuideDocument = {
          id: `guide-${Date.now()}`,
          title: aiResult.title,
          category: aiResult.category,
          overview: aiResult.overview,
          comparisonTables: aiResult.comparisonTables ?? [],
          diagrams: aiResult.diagrams ?? [],
          examModules: aiResult.examModules ?? [],
          mandatoryNumbers: aiResult.mandatoryNumbers ?? [],
          quizQuestions: aiResult.quizQuestions ?? [],
          sections: aiResult.sections,
          flashcards: aiResult.flashcards,
          mnemonics: aiResult.mnemonics,
          lawVersionNotice: aiResult.lawVersionNotice,
          unreadablePages: analysis.unreadableOrScannedPages,
          preferences: snapshotPrefs,
          sourceFileName: analysis.fileName,
          sourceType: analysis.sourceType,
          generatedBy: 'ai_enhanced',
          model: aiResult.model,
          createdAt,
          htmlContent: renderStudyGuideHtml({
            ...aiResult,
            unreadablePages: analysis.unreadableOrScannedPages,
            preferences: snapshotPrefs,
            sourceFileName: analysis.fileName,
            sourceType: analysis.sourceType,
            generatedBy: 'ai_enhanced',
            createdAt,
          }),
        };
        learningStore.addStudyGuide(guide);
        selectedGuideId.value = guide.id;
        workflowStage.value = 'idle';
        phase1Analysis.value = null;
        customTitleInput.value = '';
        statusMessage.value = `已完成方案建置並產生「${guide.title}」互動 HTML 學習網站（${guide.model}）。`;
        return;
      } catch (err) {
        if (!(err instanceof ApiClientError && (err.isNetworkError || err.isTimeout))) {
          // Graceful fallback to local builder on server error while informing user
          const fallbackGuide = buildLocalStudyGuide({
            title,
            sourceFileName: analysis.fileName,
            sourceType: analysis.sourceType,
            category: preferredCategory,
            rawText: analysis.rawTextWithPageMarkers,
            preferences: snapshotPrefs,
            unreadablePages: analysis.unreadableOrScannedPages,
          });
          learningStore.addStudyGuide(fallbackGuide);
          selectedGuideId.value = fallbackGuide.id;
          workflowStage.value = 'idle';
          phase1Analysis.value = null;
          statusMessage.value = `AI 連線逾時，已使用本機整理器產出「${fallbackGuide.title}」離線互動 HTML 網站。`;
          return;
        }
      }
    }

    const localGuide = buildLocalStudyGuide({
      title,
      sourceFileName: analysis.fileName,
      sourceType: analysis.sourceType,
      category: preferredCategory,
      rawText: analysis.rawTextWithPageMarkers,
      preferences: snapshotPrefs,
      unreadablePages: analysis.unreadableOrScannedPages,
    });
    learningStore.addStudyGuide(localGuide);
    selectedGuideId.value = localGuide.id;
    workflowStage.value = 'idle';
    phase1Analysis.value = null;
    customTitleInput.value = '';
    statusMessage.value = `已依確認方案產出「${localGuide.title}」離線互動 HTML 學習網站。`;
  } finally {
    isProcessing.value = false;
  }
}

function handleDownloadHtml(guide: StudyGuideDocument): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([guide.htmlContent], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const safeName = guide.title.replace(/[\\/:*?"<>|]/g, '_') || 'studylab-learning';
  link.download = `${safeName}.html`;
  link.click();
  URL.revokeObjectURL(url);
}

function handleOpenHtmlTab(guide: StudyGuideDocument): void {
  if (typeof window === 'undefined') return;
  const blob = new Blob([guide.htmlContent], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener,noreferrer');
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
    <!-- Header -->
    <div class="flex items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4">
      <div class="space-y-1">
        <div class="flex items-center gap-2">
          <BookOpenCheck class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
          <h3 class="text-sm font-semibold text-[#1E293B]">
            StudyLab AI｜PDF / Word 轉互動式 HTML 學習網站
          </h3>
          <StatusBadge label="先解析與確認方案・再產出離線網頁" tone="primary" :show-dot="false" />
        </div>
        <p class="text-xs text-[#64748B]">
          流程：1. PDF 逐頁解析與掃描檢測 → 2. 學習目標與呈現方式確認 → 3. 教材方案提案確認 → 4. 產出完整離線 HTML 網站。
        </p>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <button
          type="button"
          class="px-3 py-1.5 rounded border border-[#E2E8F0] text-xs text-[#475569] hover:bg-slate-50 cursor-pointer"
          @click="showOfficialLinks = !showOfficialLinks"
        >
          {{ showOfficialLinks ? '收合官方載點' : '官方免費題庫載點' }}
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

    <!-- Collapsible Official Links -->
    <div
      v-if="showOfficialLinks"
      class="rounded-md bg-[#F8FAFC] border border-[#E2E8F0] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569]"
    >
      <span>官方公開下載（下載 PDF 後即可上傳進入 Phase 1 解析）：</span>
      <div class="flex flex-wrap items-center gap-3">
        <a href="https://www.wdasec.gov.tw/" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-[#0F766E] font-medium hover:underline">
          <span>技檢中心（乙級 22200 題庫）</span><ExternalLink class="h-3 w-3" aria-hidden="true" />
        </a>
        <a href="https://isafeel.osha.gov.tw/mooc/index.php" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-[#0F766E] font-medium hover:underline">
          <span>職安署數位學習平台</span><ExternalLink class="h-3 w-3" aria-hidden="true" />
        </a>
        <a href="https://www.coapre.org.tw/" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-[#0F766E] font-medium hover:underline">
          <span>職災預防中心辦訓講義</span><ExternalLink class="h-3 w-3" aria-hidden="true" />
        </a>
      </div>
    </div>

    <!-- Upload Strip (Always visible in idle stage) -->
    <div v-if="workflowStage === 'idle'" class="grid grid-cols-12 gap-3 items-end text-xs">
      <div class="col-span-3">
        <label class="block font-semibold text-[#475569] mb-1" for="study-custom-title">教材主題名稱（選填）</label>
        <input
          id="study-custom-title"
          v-model="customTitleInput"
          data-testid="study-guide-title-input"
          type="text"
          placeholder="例如：1202職業安全衛生法規"
          class="w-full rounded border border-[#CBD5E1] px-3 py-2 text-xs focus:border-[#0F766E] focus:outline-none"
        />
      </div>

      <div class="col-span-2">
        <label class="block font-semibold text-[#475569] mb-1" for="study-category-select">領域分類</label>
        <select
          id="study-category-select"
          v-model="selectedCategory"
          class="w-full rounded border border-[#CBD5E1] bg-white px-2.5 py-2 text-xs focus:border-[#0F766E] focus:outline-none"
        >
          <option value="">自動偵測</option>
          <option v-for="cat in props.categories" :key="cat" :value="cat">{{ cat }}</option>
        </select>
      </div>

      <div class="col-span-3">
        <label class="block font-semibold text-[#475569] mb-1" for="study-ai-model-select">分析引擎（OpenAI 共用金鑰）</label>
        <select
          id="study-ai-model-select"
          v-model="selectedAiModel"
          :disabled="!isAgentEnabled || !useAiEnhancement"
          data-testid="study-ai-model-select"
          class="w-full rounded border border-[#CBD5E1] bg-white px-2.5 py-2 text-xs focus:border-[#0F766E] focus:outline-none disabled:bg-slate-100"
        >
          <option value="gpt-4.1-mini">gpt-4.1-mini（標準・約 NT$0.35/份）</option>
          <option value="gpt-4.1">gpt-4.1（深度考照整理・約 NT$1.7/份）</option>
        </select>
      </div>

      <div class="col-span-2 flex items-center pb-2">
        <label class="inline-flex items-center gap-1.5 cursor-pointer text-xs text-[#334155]">
          <input v-model="useAiEnhancement" type="checkbox" :disabled="!isAgentEnabled" class="rounded border-[#CBD5E1] text-[#0F766E]" />
          <span class="inline-flex items-center gap-1">
            <Sparkles class="h-3.5 w-3.5 text-[#0F766E]" aria-hidden="true" />
            <span>{{ isAgentEnabled ? 'AI 深度整理' : '本機模式' }}</span>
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

    <!-- Paste Text Panel -->
    <div v-if="showPasteBox && workflowStage === 'idle'" class="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3 text-xs">
      <div class="flex items-center gap-3">
        <input
          v-model="pastedTitle"
          type="text"
          placeholder="教材標題（例如：職業安全衛生法與設施規則）"
          class="flex-1 rounded border border-[#CBD5E1] bg-white px-3 py-2 text-xs focus:border-[#0F766E] focus:outline-none"
        />
        <button
          type="button"
          class="px-4 py-2 rounded bg-[#0F766E] text-white font-semibold hover:bg-[#0D655E] cursor-pointer"
          @click="handleStartPastedAnalysis"
        >
          開始 Phase 1 教材分析
        </button>
      </div>
      <textarea
        v-model="pastedText"
        rows="4"
        placeholder="貼上講義或法規條文後，先進入教材結構分析與需求確認（不會直接跳過確認）..."
        class="w-full rounded border border-[#CBD5E1] bg-white px-3 py-2 text-xs focus:border-[#0F766E] focus:outline-none"
      />
    </div>

    <p v-if="statusMessage" class="text-xs text-[#0F766E] bg-teal-50 border border-teal-200 rounded px-3 py-2">{{ statusMessage }}</p>
    <p v-if="errorMessage" class="text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded px-3 py-2">{{ errorMessage }}</p>

    <!-- PHASE 1 & 2: Analysis Report + User Preferences Questionnaire -->
    <div
      v-if="workflowStage === 'interview' && phase1Analysis"
      data-testid="studylab-phase1-panel"
      class="rounded-lg border border-[#0F766E]/40 bg-[#F8FAFC] p-5 space-y-5 text-xs"
    >
      <div class="flex items-start justify-between gap-4 border-b border-[#E2E8F0] pb-3">
        <div>
          <span class="text-[11px] font-bold text-[#0F766E] uppercase">Phase 1 & 2｜教材結構解析報告與學習需求確認</span>
          <h4 class="text-base font-bold text-[#1E293B] mt-0.5">{{ phase1Analysis.fileName }}</h4>
        </div>
        <button type="button" class="text-xs text-[#64748B] hover:text-[#1E293B] cursor-pointer" @click="resetWizard">
          取消並重新上傳
        </button>
      </div>

      <!-- Phase 1 Diagnostic Summary -->
      <div class="grid grid-cols-3 gap-3">
        <div class="rounded bg-white border border-[#E2E8F0] p-3 space-y-1">
          <div class="font-semibold text-[#1E293B]">文件頁數與可讀性</div>
          <div class="text-[#475569]">
            總頁數：<strong>{{ phase1Analysis.totalPages }} 頁</strong>（成功擷取 {{ phase1Analysis.readablePagesCount }} 頁）
          </div>
          <div class="text-[#64748B]">建議分類：{{ phase1Analysis.detectedCategory }}</div>
        </div>

        <div class="rounded bg-white border border-[#E2E8F0] p-3 space-y-1">
          <div class="font-semibold text-[#1E293B]">偵測章節與數字考點</div>
          <div class="text-[#475569]">章節主題：{{ phase1Analysis.detectedTopics.slice(0, 3).join('、') }}</div>
          <div class="text-[#64748B]">關鍵數字候選：{{ phase1Analysis.numericRuleCandidates.slice(0, 4).join('、') || '尚無顯著數值' }}</div>
        </div>

        <div class="rounded bg-white border border-[#E2E8F0] p-3 space-y-1">
          <div class="font-semibold text-[#1E293B]">適合視覺化與測驗整理方式</div>
          <div class="text-[#475569]">表格：{{ phase1Analysis.tableCandidates[0] }}</div>
          <div class="text-[#64748B]">圖解：{{ phase1Analysis.diagramCandidates[0] }}</div>
        </div>
      </div>

      <div
        v-if="phase1Analysis.unreadableOrScannedPages.length > 0"
        class="rounded border border-red-200 bg-red-50 px-3 py-2 text-[#DC2626] flex items-center gap-2"
      >
        <AlertTriangle class="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>注意：第 {{ phase1Analysis.unreadableOrScannedPages.join('、') }} 頁無法擷取文字（疑似掃描圖片），Agent 不會假裝已辨識該頁內容。</span>
      </div>

      <!-- Phase 2 User Needs Questionnaire -->
      <div class="rounded-md border border-[#E2E8F0] bg-white p-4 space-y-4">
        <h5 class="text-sm font-semibold text-[#1E293B]">請確認你的學習需求（未確認前不會直接產出 HTML）</h5>

        <div class="grid grid-cols-12 gap-3">
          <div class="col-span-4">
            <label class="block font-semibold text-[#475569] mb-1">1. 學習目的</label>
            <select v-model="preferences.purpose" class="w-full rounded border border-[#CBD5E1] px-2.5 py-2 text-xs bg-white">
              <option v-for="p in purposeOptions" :key="p" :value="p">{{ p }}</option>
            </select>
          </div>
          <div v-if="preferences.purpose === '證照考試準備'" class="col-span-4">
            <label class="block font-semibold text-[#475569] mb-1">證照名稱與考試類型</label>
            <input v-model="preferences.certificationName" type="text" class="w-full rounded border border-[#CBD5E1] px-2.5 py-2 text-xs" />
          </div>
          <div class="col-span-4">
            <label class="block font-semibold text-[#475569] mb-1">2. 教材整理深度</label>
            <select v-model="preferences.depth" class="w-full rounded border border-[#CBD5E1] px-2.5 py-2 text-xs bg-white">
              <option v-for="d in depthOptions" :key="d.value" :value="d.value">{{ d.value }}（{{ d.desc }}）</option>
            </select>
          </div>
        </div>

        <div>
          <label class="block font-semibold text-[#475569] mb-1.5">3. 偏好的呈現方式（可複選）</label>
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

        <div class="grid grid-cols-12 gap-3">
          <div class="col-span-4">
            <label class="block font-semibold text-[#475569] mb-1">4. 學習者程度</label>
            <select v-model="preferences.learnerLevel" class="w-full rounded border border-[#CBD5E1] px-2.5 py-2 text-xs bg-white">
              <option v-for="lvl in learnerLevelOptions" :key="lvl" :value="lvl">{{ lvl }}</option>
            </select>
          </div>

          <div class="col-span-8">
            <label class="block font-semibold text-[#475569] mb-1.5">5. 網站互動功能</label>
            <div class="flex flex-wrap gap-3 text-[11px] text-[#334155]">
              <label class="inline-flex items-center gap-1"><input v-model="preferences.websiteFeatures.darkMode" type="checkbox" /> 深色模式</label>
              <label class="inline-flex items-center gap-1"><input v-model="preferences.websiteFeatures.keywordSearch" type="checkbox" /> 關鍵字搜尋</label>
              <label class="inline-flex items-center gap-1"><input v-model="preferences.websiteFeatures.progressTracking" type="checkbox" /> 進度紀錄</label>
              <label class="inline-flex items-center gap-1"><input v-model="preferences.websiteFeatures.favorites" type="checkbox" /> 重點收藏</label>
              <label class="inline-flex items-center gap-1"><input v-model="preferences.websiteFeatures.wrongAnswerNotebook" type="checkbox" /> 錯題本</label>
              <label class="inline-flex items-center gap-1"><input v-model="preferences.websiteFeatures.randomQuiz" type="checkbox" /> 隨機出題</label>
              <label class="inline-flex items-center gap-1"><input v-model="preferences.websiteFeatures.printFriendly" type="checkbox" /> 列印版面</label>
              <label class="inline-flex items-center gap-1"><input v-model="preferences.websiteFeatures.pageCitations" type="checkbox" /> PDF 頁碼</label>
            </div>
          </div>
        </div>

        <div class="flex justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
          <button
            type="button"
            data-testid="studylab-to-proposal-btn"
            class="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#0F766E] text-white font-semibold hover:bg-[#0D655E] cursor-pointer"
            @click="proceedToProposal"
          >
            <span>查看教材整理方案提案（Phase 5）</span>
            <ArrowRight class="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>

    <!-- PHASE 5: Proposal Preview & Explicit Confirmation Gate -->
    <div
      v-else-if="workflowStage === 'proposal' && phase1Analysis"
      data-testid="studylab-phase5-proposal"
      class="rounded-lg border border-[#0F766E] bg-white p-5 space-y-4 text-xs"
    >
      <div class="flex items-start justify-between border-b border-[#E2E8F0] pb-3">
        <div class="space-y-1">
          <span class="inline-flex items-center gap-1 text-[11px] font-bold text-[#0F766E]">
            <ClipboardCheck class="h-3.5 w-3.5" aria-hidden="true" />
            <span>Phase 5｜教材製作方案提案（待你確認後才產出網站）</span>
          </span>
          <h4 class="text-base font-bold text-[#1E293B]">{{ customTitleInput || phase1Analysis.fileName }}</h4>
        </div>
        <button type="button" class="text-[#0F766E] hover:underline cursor-pointer" @click="workflowStage = 'interview'">
          返回修改需求
        </button>
      </div>

      <div class="grid grid-cols-2 gap-4">
        <div class="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-1.5">
          <div class="font-semibold text-[#1E293B]">學習目標與深度規劃</div>
          <p class="text-[#334155]">目的：{{ preferences.purpose }} {{ preferences.certificationName ? `（${preferences.certificationName}）` : '' }}</p>
          <p class="text-[#334155]">深度：{{ preferences.depth }} ｜ 對象程度：{{ preferences.learnerLevel }}</p>
          <p class="text-[#334155]">預計呈現：{{ preferences.presentations.join('、') }}</p>
        </div>

        <div class="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-1.5">
          <div class="font-semibold text-[#1E293B]">預計網站章節架構與視覺化</div>
          <p class="text-[#334155]">
            {{ preferences.purpose === '證照考試準備' ? '啟用 7 大考照模組（01 觀念理解 ～ 07 考前衝刺）、數字必背總表、比較表與 SVG 流程圖' : '依知識屬性拆為圖表總覽、對照表、重點單元、記憶卡與隨堂測驗' }}
          </p>
          <p class="text-[#64748B]">
            資料缺漏告知：{{ phase1Analysis.unreadableOrScannedPages.length > 0 ? `第 ${phase1Analysis.unreadableOrScannedPages.join('、')} 頁疑似掃描無法擷取` : `共 ${phase1Analysis.readablePagesCount} 頁文字皆完整可解析` }}
          </p>
        </div>
      </div>

      <div class="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-1">
        <div class="font-semibold text-[#1E293B]">整理範例預覽（取自本文件偵測結果）</div>
        <p class="text-[#475569]">· 主題脈絡：{{ phase1Analysis.detectedTopics.slice(0, 3).join(' → ') }}</p>
        <p class="text-[#475569]">· 數字必背範例：{{ phase1Analysis.numericRuleCandidates.slice(0, 3).join('、') || '將依內文條件自動整理' }}</p>
      </div>

      <div class="flex items-center justify-end gap-3 pt-2 border-t border-[#E2E8F0]">
        <button type="button" class="px-3.5 py-2 rounded border border-[#E2E8F0] text-[#475569] cursor-pointer" @click="workflowStage = 'interview'">
          調整條件
        </button>
        <button
          type="button"
          data-testid="studylab-confirm-generate-btn"
          :disabled="isProcessing"
          class="inline-flex items-center gap-1.5 px-4 py-2 rounded bg-[#0F766E] text-white font-semibold hover:bg-[#0D655E] cursor-pointer disabled:opacity-60"
          @click="handleConfirmAndGenerate"
        >
          <Loader2 v-if="isProcessing" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <CheckCircle2 v-else class="h-3.5 w-3.5" aria-hidden="true" />
          <span>{{ isProcessing ? '正在產出互動 HTML 網站...' : '確認方案並產生互動 HTML 學習網站' }}</span>
        </button>
      </div>
    </div>

    <!-- PHASE 6+: Interactive HTML Reader (Detail View) -->
    <StudyGuideReader
      v-else-if="selectedGuide"
      :guide="selectedGuide"
      @back="selectedGuideId = null"
      @download="handleDownloadHtml"
      @open-tab="handleOpenHtmlTab"
    />

    <!-- Saved Study Guides Topic Grid -->
    <div v-else class="space-y-3">
      <div class="flex items-center justify-between text-xs">
        <span class="font-semibold text-[#1E293B]">
          已產出的互動 HTML 學習網站（共 {{ learningStore.studyGuides.length }} 份）
        </span>
      </div>

      <div
        v-if="learningStore.studyGuides.length === 0"
        data-testid="study-guides-empty"
        class="rounded-md border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-6 text-center text-xs text-[#64748B]"
      >
        請從上方選擇 PDF 或 Word（.docx）檔案，依序完成教材分析與方案確認後，即可產出離線互動 HTML 學習網站。
      </div>

      <div v-else class="grid grid-cols-2 gap-3" data-testid="study-guide-list">
        <article
          v-for="guide in learningStore.studyGuides"
          :key="guide.id"
          data-testid="study-guide-card"
          class="group rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2.5 hover:border-[#0F766E] hover:bg-white transition-colors cursor-pointer"
          @click="selectedGuideId = guide.id"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="flex-1 min-w-0" @click.stop>
              <div v-if="editingId === guide.id" class="flex items-center gap-1.5">
                <input
                  v-model="editingTitle"
                  type="text"
                  class="flex-1 rounded border border-[#0F766E] bg-white px-2 py-1 text-xs focus:outline-none"
                  @keyup.enter="saveRename(guide.id)"
                  @keyup.escape="cancelRename"
                />
                <button type="button" class="p-1 rounded bg-[#0F766E] text-white cursor-pointer" aria-label="儲存教材名稱" @click="saveRename(guide.id)">
                  <Check class="h-3 w-3" aria-hidden="true" />
                </button>
                <button type="button" class="p-1 rounded border border-[#E2E8F0] bg-white text-[#475569] cursor-pointer" aria-label="取消改名" @click="cancelRename">
                  <X class="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
              <h4 v-else class="text-sm font-semibold text-[#1E293B] group-hover:text-[#0F766E] truncate" @click="selectedGuideId = guide.id">
                {{ guide.title }}
              </h4>
            </div>

            <div class="flex items-center gap-1 shrink-0" @click.stop>
              <button type="button" aria-label="重新命名教材" class="p-1 text-[#64748B] hover:text-[#0F766E] cursor-pointer" @click="startRename(guide)">
                <Pencil class="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button type="button" aria-label="下載 HTML 教材" class="p-1 text-[#64748B] hover:text-[#0F766E] cursor-pointer" @click="handleDownloadHtml(guide)">
                <Download class="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button type="button" aria-label="刪除教材" class="p-1 text-[#64748B] hover:text-[#DC2626] cursor-pointer" @click="handleDeleteGuide(guide.id)">
                <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <p class="text-[11px] text-[#64748B] line-clamp-2">{{ guide.overview }}</p>

          <div class="flex items-center justify-between pt-2 border-t border-[#E2E8F0] text-[11px]">
            <div class="flex items-center gap-1.5">
              <span class="px-1.5 py-0.5 rounded bg-teal-50 text-[#0F766E] border border-teal-200">{{ guide.category }}</span>
              <span class="text-[#64748B]">
                {{ (guide.diagrams?.length ?? 0) }} 圖 · {{ (guide.comparisonTables?.length ?? 0) }} 表 · {{ guide.quizQuestions?.length ?? 0 }} 題
              </span>
            </div>
            <span class="inline-flex items-center gap-1 font-medium text-[#0F766E]">
              <span>開啟教材</span>
              <ArrowRight class="h-3 w-3" aria-hidden="true" />
            </span>
          </div>
        </article>
      </div>
    </div>
  </section>
</template>
