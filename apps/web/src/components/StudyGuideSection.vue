<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type {
  KnowledgeCategory,
  StudyGuideDocument,
  StudyGuideModelChoice,
} from '@safeagent/shared';
import {
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  GitBranch,
  HelpCircle,
  Lightbulb,
  Loader2,
  Pencil,
  Sparkles,
  Table2,
  Trash2,
  X,
} from 'lucide-vue-next';
import MermaidDiagram from '@/components/MermaidDiagram.vue';
import StatusBadge from '@/components/StatusBadge.vue';
import StudyTutorPanel from '@/components/StudyTutorPanel.vue';
import { ApiClientError } from '@/services/api-client';
import { requestAiStudyGuide } from '@/services/learning.service';
import { useLearningStore } from '@/stores/learning';
import { useSystemStore } from '@/stores/system';
import { extractDocumentText } from '@/utils/document-parser';
import { buildLocalStudyGuide, renderStudyGuideHtml } from '@/utils/study-guide-builder';

const props = defineProps<{
  categories: KnowledgeCategory[];
}>();

const learningStore = useLearningStore();
const systemStore = useSystemStore();

const isAgentEnabled = computed(() => Boolean(systemStore.config?.agentEnabled));

const customTitleInput = ref('');
const selectedCategory = ref<KnowledgeCategory | ''>('');
const useAiEnhancement = ref(true);
const selectedAiModel = ref<StudyGuideModelChoice>('gpt-4.1-mini');
const showPasteBox = ref(false);
const pastedTitle = ref('');
const pastedText = ref('');

const isConverting = ref(false);
const statusMessage = ref<string | null>(null);
const errorMessage = ref<string | null>(null);

// Topic Reader State
const selectedGuideId = ref<string | null>(null);
const selectedGuide = computed(
  () => learningStore.studyGuides.find((g) => g.id === selectedGuideId.value) ?? null,
);

const recallMaskActive = ref(false);
const activeReaderTab = ref<'visual' | 'sections' | 'flashcards' | 'tutor'>('visual');
const revealedTokenKeys = ref<Record<string, boolean>>({});
const expandedSectionIds = ref<Record<string, boolean>>({});
const revealedFlashcardIds = ref<Record<string, boolean>>({});
const showOfficialLinks = ref(false);

// Rename State
const editingId = ref<string | null>(null);
const editingTitle = ref('');

watch(
  selectedGuide,
  (guide) => {
    if (!guide) return;
    activeReaderTab.value = 'visual';
    const expanded: Record<string, boolean> = {};
    guide.sections.forEach((sec) => {
      expanded[sec.id] = true;
    });
    expandedSectionIds.value = expanded;
    revealedFlashcardIds.value = {};
    revealedTokenKeys.value = {};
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

function toggleSection(id: string): void {
  expandedSectionIds.value = {
    ...expandedSectionIds.value,
    [id]: !expandedSectionIds.value[id],
  };
}

function setAllSectionsExpanded(open: boolean): void {
  if (!selectedGuide.value) return;
  const next: Record<string, boolean> = {};
  selectedGuide.value.sections.forEach((sec) => {
    next[sec.id] = open;
  });
  expandedSectionIds.value = next;
}

function toggleFlashcard(id: string): void {
  revealedFlashcardIds.value = {
    ...revealedFlashcardIds.value,
    [id]: !revealedFlashcardIds.value[id],
  };
}

function toggleRecallMask(): void {
  recallMaskActive.value = !recallMaskActive.value;
  revealedTokenKeys.value = {};
}

async function convertTextToStudyGuide(params: {
  title: string;
  sourceFileName: string;
  sourceType: 'pdf' | 'docx' | 'markdown';
  rawText: string;
}): Promise<void> {
  isConverting.value = true;
  errorMessage.value = null;
  statusMessage.value = null;

  try {
    const preferredCategory = selectedCategory.value || undefined;

    if (useAiEnhancement.value && isAgentEnabled.value) {
      try {
        const aiResult = await requestAiStudyGuide({
          title: params.title,
          sourceFileName: params.sourceFileName,
          sourceType: params.sourceType,
          ...(preferredCategory ? { category: preferredCategory } : {}),
          rawText: params.rawText,
          model: selectedAiModel.value,
        });
        const createdAt = new Date().toISOString();
        const guide: StudyGuideDocument = {
          id: `guide-${Date.now()}`,
          title: aiResult.title,
          category: aiResult.category,
          overview: aiResult.overview,
          comparisonTables: aiResult.comparisonTables ?? [],
          diagrams: aiResult.diagrams ?? [],
          sections: aiResult.sections,
          flashcards: aiResult.flashcards,
          mnemonics: aiResult.mnemonics,
          sourceFileName: params.sourceFileName,
          sourceType: params.sourceType,
          generatedBy: 'ai_enhanced',
          model: aiResult.model,
          createdAt,
          htmlContent: renderStudyGuideHtml({
            ...aiResult,
            sourceFileName: params.sourceFileName,
            sourceType: params.sourceType,
            generatedBy: 'ai_enhanced',
            createdAt,
          }),
        };
        learningStore.addStudyGuide(guide);
        selectedGuideId.value = guide.id;
        statusMessage.value = `已完成 AI 圖示與表格整理（${guide.model}），建立「${guide.title}」互動 HTML 教材。`;
        return;
      } catch (err) {
        if (!(err instanceof ApiClientError && (err.isNetworkError || err.isTimeout))) {
          // If AI call failed gracefully, fall back cleanly to deterministic parser while notifying user
          const fallbackGuide = buildLocalStudyGuide({
            ...params,
            ...(preferredCategory ? { category: preferredCategory } : {}),
          });
          learningStore.addStudyGuide(fallbackGuide);
          selectedGuideId.value = fallbackGuide.id;
          statusMessage.value = `AI 重整失敗，已自動以本機解析器轉換「${fallbackGuide.title}」互動 HTML 教材。`;
          return;
        }
      }
    }

    const localGuide = buildLocalStudyGuide({
      ...params,
      ...(preferredCategory ? { category: preferredCategory } : {}),
    });
    learningStore.addStudyGuide(localGuide);
    selectedGuideId.value = localGuide.id;
    statusMessage.value = `已完成轉檔並建立「${localGuide.title}」互動 HTML 教材（共 ${localGuide.sections.length} 章節、${localGuide.flashcards.length} 題閃卡）。`;
  } finally {
    isConverting.value = false;
  }
}

async function handleFileUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  errorMessage.value = null;
  statusMessage.value = null;
  isConverting.value = true;

  try {
    const extracted = await extractDocumentText(file);
    const title = customTitleInput.value.trim() || extracted.suggestedTitle;
    await convertTextToStudyGuide({
      title,
      sourceFileName: file.name,
      sourceType: extracted.sourceType,
      rawText: extracted.text,
    });
    customTitleInput.value = '';
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '解析檔案時發生錯誤';
    isConverting.value = false;
  } finally {
    input.value = '';
  }
}

async function handleConvertPastedText(): Promise<void> {
  if (!pastedText.value.trim()) {
    errorMessage.value = '請貼上教材或講義文字內容後再進行轉換。';
    return;
  }
  await convertTextToStudyGuide({
    title: pastedTitle.value.trim() || customTitleInput.value.trim() || '貼上講義記憶教材',
    sourceFileName: 'pasted-notes.md',
    sourceType: 'markdown',
    rawText: pastedText.value,
  });
  pastedTitle.value = '';
  pastedText.value = '';
  showPasteBox.value = false;
}

function handleDownloadHtml(guide: StudyGuideDocument): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([guide.htmlContent], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const safeName = guide.title.replace(/[\\/:*?"<>|]/g, '_') || 'study-guide';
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
  if (selectedGuideId.value === id) {
    selectedGuideId.value = null;
  }
  if (editingId.value === id) {
    cancelRename();
  }
  learningStore.removeStudyGuide(id);
}
</script>

<template>
  <section
    class="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-5"
    data-testid="study-guide-studio"
  >
    <!-- Header & Official Resource Links -->
    <div class="flex items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4">
      <div class="space-y-1">
        <div class="flex items-center gap-2">
          <BookOpenCheck class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
          <h3 class="text-sm font-semibold text-[#1E293B]">
            PDF / Word 轉好讀圖表 HTML 教材
          </h3>
          <StatusBadge label="流程圖・對照表・閃卡" tone="primary" :show-dot="false" />
        </div>
        <p class="text-xs text-[#64748B]">
          上傳檔案或貼上重點，即自動整理為結構化圖表與對照表教材；點選下方主題卡開始複習。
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
          {{ showPasteBox ? '收合貼上區' : '貼上文字轉教材' }}
        </button>
      </div>
    </div>

    <!-- Collapsible Official Resource Strip -->
    <div
      v-if="showOfficialLinks"
      class="rounded-md bg-[#F8FAFC] border border-[#E2E8F0] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569]"
    >
      <span>官方公開下載（下載 PDF 後即可上傳轉檔）：</span>
      <div class="flex flex-wrap items-center gap-3">
        <a
          href="https://www.wdasec.gov.tw/"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1 text-[#0F766E] font-medium hover:underline"
        >
          <span>技檢中心（乙級 22200 題庫）</span>
          <ExternalLink class="h-3 w-3" aria-hidden="true" />
        </a>
        <a
          href="https://isafeel.osha.gov.tw/mooc/index.php"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1 text-[#0F766E] font-medium hover:underline"
        >
          <span>職安署數位學習平台</span>
          <ExternalLink class="h-3 w-3" aria-hidden="true" />
        </a>
        <a
          href="https://www.coapre.org.tw/"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1 text-[#0F766E] font-medium hover:underline"
        >
          <span>職災預防中心辦訓講義</span>
          <ExternalLink class="h-3 w-3" aria-hidden="true" />
        </a>
      </div>
    </div>

    <!-- Upload & Conversion Controls -->
    <div class="grid grid-cols-12 gap-3 items-end text-xs">
      <div class="col-span-3">
        <label class="block font-semibold text-[#475569] mb-1" for="study-custom-title">
          教材主題名稱（選填）
        </label>
        <input
          id="study-custom-title"
          v-model="customTitleInput"
          data-testid="study-guide-title-input"
          type="text"
          placeholder="例如：高架作業防墜規定"
          class="w-full rounded border border-[#CBD5E1] px-3 py-2 text-xs focus:border-[#0F766E] focus:outline-none"
        />
      </div>

      <div class="col-span-2">
        <label class="block font-semibold text-[#475569] mb-1" for="study-category-select">
          領域分類
        </label>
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
        <label class="block font-semibold text-[#475569] mb-1" for="study-ai-model-select">
          分析模式（OpenAI 共用金鑰）
        </label>
        <select
          id="study-ai-model-select"
          v-model="selectedAiModel"
          :disabled="!isAgentEnabled || !useAiEnhancement"
          data-testid="study-ai-model-select"
          class="w-full rounded border border-[#CBD5E1] bg-white px-2.5 py-2 text-xs focus:border-[#0F766E] focus:outline-none disabled:bg-slate-100"
        >
          <option value="gpt-4.1-mini">gpt-4.1-mini（標準・約 NT$0.35/份）</option>
          <option value="gpt-4.1">gpt-4.1（深度圖表・約 NT$1.7/份）</option>
        </select>
      </div>

      <div class="col-span-2 flex items-center pb-2">
        <label class="inline-flex items-center gap-1.5 cursor-pointer text-xs text-[#334155]">
          <input
            v-model="useAiEnhancement"
            type="checkbox"
            :disabled="!isAgentEnabled"
            class="rounded border-[#CBD5E1] text-[#0F766E] focus:ring-[#0F766E]"
          />
          <span class="inline-flex items-center gap-1">
            <Sparkles class="h-3.5 w-3.5 text-[#0F766E]" aria-hidden="true" />
            <span>{{ isAgentEnabled ? 'AI 圖表分析' : '本機模式' }}</span>
          </span>
        </label>
      </div>

      <div class="col-span-2">
        <label
          class="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-[#0F766E] text-white font-semibold hover:bg-[#0D655E] transition-colors cursor-pointer"
          :class="{ 'opacity-60 pointer-events-none': isConverting }"
        >
          <Loader2 v-if="isConverting" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <FileUp v-else class="h-3.5 w-3.5" aria-hidden="true" />
          <span>{{ isConverting ? '分析中...' : '上傳 PDF / Word' }}</span>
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

    <p class="text-[11px] text-[#64748B]">
      支援格式：<code>.pdf</code>（可選取文字之 PDF）、<code>.docx</code>（Microsoft Word）、<code>.md</code>、<code>.txt</code>。若為舊版 <code>.doc</code>，請先於 Word 另存為 <code>.docx</code> 或 <code>.pdf</code>。
    </p>

    <!-- Optional Paste Text Box -->
    <div v-if="showPasteBox" class="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3 text-xs">
      <div class="grid grid-cols-12 gap-3">
        <div class="col-span-4">
          <input
            v-model="pastedTitle"
            type="text"
            placeholder="教材標題（例如：職業安全衛生法重點摘要）"
            class="w-full rounded border border-[#CBD5E1] bg-white px-3 py-2 text-xs focus:border-[#0F766E] focus:outline-none"
          />
        </div>
        <div class="col-span-8 flex justify-end">
          <button
            type="button"
            :disabled="isConverting"
            class="px-4 py-2 rounded bg-[#0F766E] text-white font-semibold hover:bg-[#0D655E] cursor-pointer disabled:opacity-60"
            @click="handleConvertPastedText"
          >
            {{ isConverting ? '轉換中...' : '立即轉為記憶 HTML 教材' }}
          </button>
        </div>
      </div>
      <textarea
        v-model="pastedText"
        rows="4"
        placeholder="貼上講義章節、法規條文或課程重點文字..."
        class="w-full rounded border border-[#CBD5E1] bg-white px-3 py-2 text-xs focus:border-[#0F766E] focus:outline-none"
      />
    </div>

    <p v-if="statusMessage" class="text-xs text-[#0F766E] bg-teal-50 border border-teal-200 rounded px-3 py-2">
      {{ statusMessage }}
    </p>
    <p v-if="errorMessage" class="text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded px-3 py-2">
      {{ errorMessage }}
    </p>

    <!-- Interactive HTML Reader (Detail View) -->
    <div
      v-if="selectedGuide"
      data-testid="study-guide-reader"
      class="rounded-lg border border-[#CBD5E1] bg-[#FBFDFC] p-5 space-y-5"
    >
      <!-- Reader Toolbar -->
      <div class="flex items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
        <div class="space-y-1.5">
          <button
            type="button"
            class="inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] hover:underline cursor-pointer"
            @click="selectedGuideId = null"
          >
            <ArrowLeft class="h-3.5 w-3.5" aria-hidden="true" />
            <span>返回教材主題列表</span>
          </button>

          <div class="flex items-center gap-2 flex-wrap">
            <h4 class="text-lg font-bold text-[#1E293B]">{{ selectedGuide.title }}</h4>
            <StatusBadge :label="selectedGuide.category" tone="primary" :show-dot="false" />
            <span class="px-2 py-0.5 rounded bg-slate-100 text-[#475569] text-[11px] font-medium">
              {{ selectedGuide.sourceFileName }}
            </span>
          </div>
          <p class="text-xs text-[#475569] leading-relaxed">{{ selectedGuide.overview }}</p>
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
            @click="handleDownloadHtml(selectedGuide)"
          >
            <Download class="h-3.5 w-3.5" aria-hidden="true" />
            <span>下載互動 .html 教材</span>
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#E2E8F0] bg-white text-xs text-[#334155] hover:bg-slate-50 cursor-pointer"
            @click="handleOpenHtmlTab(selectedGuide)"
          >
            <ExternalLink class="h-3.5 w-3.5" aria-hidden="true" />
            <span>新分頁開啟</span>
          </button>
        </div>
      </div>

      <!-- Topic Reader Switcher Tabs -->
      <div class="flex flex-wrap gap-2 border-b border-[#E2E8F0] pb-3">
        <button
          type="button"
          class="px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors"
          :class="
            activeReaderTab === 'visual'
              ? 'bg-[#0F766E] text-white'
              : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-slate-50'
          "
          @click="activeReaderTab = 'visual'"
        >
          1. 圖示與比較表（{{ (selectedGuide.diagrams?.length ?? 0) }} 圖 / {{ (selectedGuide.comparisonTables?.length ?? 0) }} 表）
        </button>
        <button
          type="button"
          class="px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors"
          :class="
            activeReaderTab === 'sections'
              ? 'bg-[#0F766E] text-white'
              : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-slate-50'
          "
          @click="activeReaderTab = 'sections'"
        >
          2. 邏輯單元整理（{{ selectedGuide.sections.length }}）
        </button>
        <button
          type="button"
          class="px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors"
          :class="
            activeReaderTab === 'flashcards'
              ? 'bg-[#0F766E] text-white'
              : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-slate-50'
          "
          @click="activeReaderTab = 'flashcards'"
        >
          3. 記憶閃卡測驗（{{ selectedGuide.flashcards.length }}）
        </button>
        <button
          type="button"
          class="px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors"
          :class="
            activeReaderTab === 'tutor'
              ? 'bg-[#0F766E] text-white'
              : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-slate-50'
          "
          @click="activeReaderTab = 'tutor'"
        >
          4. AI 陪讀圖表助教
        </button>
      </div>

      <!-- Tab 1: Visual Diagrams & Comparison Tables + Mnemonics -->
      <div v-show="activeReaderTab === 'visual'" class="space-y-4">
        <!-- Visual Diagrams (Flowcharts / Decision Trees / Mind Maps) -->
        <div
          v-if="selectedGuide.diagrams && selectedGuide.diagrams.length > 0"
          data-testid="study-diagrams-section"
          class="space-y-3"
        >
          <div class="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
            <GitBranch class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
            <span>圖示記憶區（流程圖／判定樹／概念架構）</span>
          </div>
          <div class="grid grid-cols-1 gap-3">
            <MermaidDiagram
              v-for="diag in selectedGuide.diagrams"
              :key="diag.id"
              :code="diag.mermaidCode"
              :title="diag.title"
              :caption="diag.caption"
            />
          </div>
        </div>

        <!-- Structured Comparison Tables -->
        <div
          v-if="selectedGuide.comparisonTables && selectedGuide.comparisonTables.length > 0"
          data-testid="study-tables-section"
          class="space-y-3"
        >
          <div class="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
            <Table2 class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
            <span>表格分析（條件對照・法規差異整理）</span>
          </div>
          <div
            v-for="tbl in selectedGuide.comparisonTables"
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

        <!-- Mnemonics Callout -->
        <div
          v-if="selectedGuide.mnemonics.length > 0"
          class="rounded-md border border-amber-200 bg-amber-50/70 p-4 space-y-2"
        >
          <div class="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
            <Lightbulb class="h-4 w-4 text-amber-600" aria-hidden="true" />
            <span>記憶口訣與速記提示</span>
          </div>
          <ul class="space-y-1 text-xs text-amber-950 list-disc pl-5">
            <li v-for="mnemonic in selectedGuide.mnemonics" :key="mnemonic">{{ mnemonic }}</li>
          </ul>
        </div>
      </div>

      <!-- Tab 2: Expand / Collapse Sections -->
      <div v-show="activeReaderTab === 'sections'" class="space-y-3">
        <div class="flex items-center justify-between text-xs">
          <span class="font-semibold text-[#1E293B]">
            結構化單元閱讀（共 {{ selectedGuide.sections.length }} 單元）
            <span v-if="recallMaskActive" class="text-[#D97706] font-normal ml-2">
              · 已遮罩關鍵詞，點擊灰色方塊即可揭曉
            </span>
          </span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="text-[#0F766E] hover:underline cursor-pointer"
              @click="setAllSectionsExpanded(true)"
            >
              全部展開
            </button>
            <span class="text-[#CBD5E1]">|</span>
            <button
              type="button"
              class="text-[#64748B] hover:underline cursor-pointer"
              @click="setAllSectionsExpanded(false)"
            >
              全部收合
            </button>
          </div>
        </div>

        <div class="space-y-3">
          <div
            v-for="(sec, idx) in selectedGuide.sections"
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

              <div
                v-if="sec.memoryTip"
                class="rounded bg-teal-50/70 border border-teal-200 px-3 py-2 text-[#115E59]"
              >
                <strong>記憶重點：</strong>{{ sec.memoryTip }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Tab 3: Active Recall Flashcards -->
      <div v-show="activeReaderTab === 'flashcards'" class="space-y-3">
        <div v-if="selectedGuide.flashcards.length === 0" class="text-xs text-[#64748B] py-4">
          此教材目前無閃卡題目。
        </div>
        <template v-else>
          <div class="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
            <HelpCircle class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
            <span>自我檢測記憶閃卡（Active Recall，共 {{ selectedGuide.flashcards.length }} 題）</span>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <article
              v-for="(fc, fIdx) in selectedGuide.flashcards"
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
        </template>
      </div>

      <!-- Tab 4: Dedicated Study Tutor Agent -->
      <div v-show="activeReaderTab === 'tutor'">
        <StudyTutorPanel :guide="selectedGuide" />
      </div>
    </div>

    <!-- Saved Study Guides Topic Grid -->
    <div v-else class="space-y-3">
      <div class="flex items-center justify-between text-xs">
        <span class="font-semibold text-[#1E293B]">
          已轉換的互動 HTML 教材主題（共 {{ learningStore.studyGuides.length }} 份）
        </span>
      </div>

      <div
        v-if="learningStore.studyGuides.length === 0"
        data-testid="study-guides-empty"
        class="rounded-md border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-6 text-center text-xs text-[#64748B]"
      >
        尚未上傳轉換教材；請從上方選擇 PDF 或 Word（.docx）講義檔，即可自動產生好讀記憶 HTML 教材。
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
                <button
                  type="button"
                  class="p-1 rounded bg-[#0F766E] text-white cursor-pointer"
                  aria-label="儲存教材名稱"
                  @click="saveRename(guide.id)"
                >
                  <Check class="h-3 w-3" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="p-1 rounded border border-[#E2E8F0] bg-white text-[#475569] cursor-pointer"
                  aria-label="取消改名"
                  @click="cancelRename"
                >
                  <X class="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
              <h4
                v-else
                class="text-sm font-semibold text-[#1E293B] group-hover:text-[#0F766E] truncate"
                @click="selectedGuideId = guide.id"
              >
                {{ guide.title }}
              </h4>
            </div>

            <div class="flex items-center gap-1 shrink-0" @click.stop>
              <button
                type="button"
                aria-label="重新命名教材"
                class="p-1 text-[#64748B] hover:text-[#0F766E] cursor-pointer"
                @click="startRename(guide)"
              >
                <Pencil class="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="下載 HTML 教材"
                class="p-1 text-[#64748B] hover:text-[#0F766E] cursor-pointer"
                @click="handleDownloadHtml(guide)"
              >
                <Download class="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="刪除教材"
                class="p-1 text-[#64748B] hover:text-[#DC2626] cursor-pointer"
                @click="handleDeleteGuide(guide.id)"
              >
                <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <p class="text-[11px] text-[#64748B] line-clamp-2">{{ guide.overview }}</p>

          <div class="flex items-center justify-between pt-2 border-t border-[#E2E8F0] text-[11px]">
            <div class="flex items-center gap-1.5">
              <span class="px-1.5 py-0.5 rounded bg-teal-50 text-[#0F766E] border border-teal-200">
                {{ guide.category }}
              </span>
              <span class="text-[#64748B]">
                {{ (guide.diagrams?.length ?? 0) }} 圖 · {{ (guide.comparisonTables?.length ?? 0) }} 表 · {{ guide.sections.length }} 單元
              </span>
            </div>
            <span class="inline-flex items-center gap-1 font-medium text-[#0F766E]">
              <span>閱讀教材</span>
              <ArrowRight class="h-3 w-3" aria-hidden="true" />
            </span>
          </div>
        </article>
      </div>
    </div>
  </section>
</template>
