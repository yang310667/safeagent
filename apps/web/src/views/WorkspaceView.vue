<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  formatPreliminaryReportMarkdown,
  type AgentStructuredAnalysis,
  type AgentToolName,
  type AgentToolTraceItem,
  type ReferenceSourceItem,
  type ScenarioPreset,
} from '@safeagent/shared';
import {
  AlertCircle,
  BookMarked,
  Bot,
  CheckCircle2,
  Clock,
  Download,
  Eraser,
  ExternalLink,
  FileText,
  FileUp,
  Grid2x2,
  HelpCircle,
  History,
  Info,
  Loader2,
  MessageSquarePlus,
  Play,
  Send,
  ShieldAlert,
  Terminal,
  Trash2,
} from 'lucide-vue-next';
import StatusBadge from '@/components/StatusBadge.vue';
import { streamAgentChat } from '@/services/agent.service';
import { ApiClientError } from '@/services/api-client';
import { useKnowledgeStore } from '@/stores/knowledge';
import { useRiskStore } from '@/stores/risk';
import { useSystemStore } from '@/stores/system';
import {
  MAX_REFERENCE_PDFS,
  useWorkspaceStore,
  type WorkspaceConversationMessage,
} from '@/stores/workspace';
import { parsePdfReferenceFile } from '@/utils/document-parser';

const systemStore = useSystemStore();
const knowledgeStore = useKnowledgeStore();
const riskStore = useRiskStore();
const workspaceStore = useWorkspaceStore();
const router = useRouter();

const scenarioPresets: ScenarioPreset[] = [
  {
    id: 'exhaust-fan-maintenance',
    title: '廠區頂樓排氣風車維修',
    category: '設備維修 / 屋頂作業',
    description:
      '預計於廠區頂樓進行空氣污染防制設備排氣風車軸承與皮帶更換作業，作業高度鄰近屋頂女兒牆，現場風速較高且設備需斷電隔離。',
    disclaimer: '測試用假設性作業描述，非真實職災案例。',
  },
  {
    id: 'work-at-height',
    title: '高處作業（施工架）',
    category: '墜落危害 / 施工架',
    description:
      '作業人員需於距離地面約 4.5 公尺之固定式施工架上進行管線支架固定與焊接前準備作業，作業期間需攜帶手工具。',
    disclaimer: '測試用假設性作業描述，非真實職災案例。',
  },
  {
    id: 'machinery-maintenance',
    title: '機械設備維修（輸送帶）',
    category: '捲夾危害 / 上鎖掛牌',
    description:
      '進行產線輸送帶滾筒清潔與傳動齒輪組潤滑保養作業，人員手部需接近傳動機構內部進行檢查。',
    disclaimer: '測試用假設性作業描述，非真實職災案例。',
  },
  {
    id: 'electrical-work',
    title: '電氣設備作業（配電盤）',
    category: '感電危害 / 配電盤',
    description:
      '預計對廠房低壓配電盤進行紅外線測溫巡檢與接線端子緊固作業，部分鄰近匯流排可能處於帶電狀態。',
    disclaimer: '測試用假設性作業描述，非真實職災案例。',
  },
  {
    id: 'chemical-piping',
    title: '化學品輸送管線作業',
    category: '化學品危害 / 管線拆裝',
    description:
      '預計拆換酸性清洗劑輸送管線法蘭墊片，管線連接儲槽與製程端，作業前需確認管內殘餘液體排空與個人防護具配置。',
    disclaimer: '測試用假設性作業描述，非真實職災案例。',
  },
  {
    id: 'semiconductor-special-gas',
    title: '半導體特氣與化學品作業',
    category: '半導體安全 / 特氣與 SEMI S2',
    description:
      '預計於半導體無塵室氣體供應區進行矽甲烷（SiH4）特殊氣體鋼瓶更換與蝕刻清洗區氫氟酸管線巡檢，需確認台灣法規與 SEMI S2 機台防護重點。',
    disclaimer: '測試用假設性作業描述，非真實職災案例。',
  },
  {
    id: 'uav-factory-inspection',
    title: '廠區無人機工安巡檢',
    category: '無人機作業 / 智慧防災',
    description:
      '公司擬使用重量 1.2 公斤之遙控無人機於廠區屋頂及 40 公尺高排氣煙囪周邊執行高空防墜與外牆異常空拍巡檢，請分析民航法規合規要件與現場飛行安全管制。',
    disclaimer: '測試用假設性作業描述，非真實職災案例。',
  },
  {
    id: 'labor-law-compensation',
    title: '職災補償與勞動法令諮詢',
    category: '勞動法令 / 職災保險與勞基法',
    description:
      '委外承攬商派駐廠區維修之勞工不慎跌傷住院，請說明原事業單位與承攬商依職安法、勞基法第59條及勞工職業災害保險及保護法應注意之通報、納保與連帶補償義務。',
    disclaimer: '測試用假設性作業描述，非真實職災案例。',
  },
];

const reservedTools: Array<{ name: AgentToolName; label: string; enabled: boolean }> = [
  { name: 'search_safety_knowledge', label: '官方與擴充知識庫檢索', enabled: true },
  { name: 'lookup_law_article', label: '官方法規條號精確查詢', enabled: true },
  { name: 'search_reference_pdfs', label: '掛載參考 PDF 頁碼檢索', enabled: true },
  { name: 'search_accident_cases', label: '職災案例檢索', enabled: true },
  { name: 'identify_hazards', label: '危害辨識與檢查規則輔助', enabled: true },
  { name: 'calculate_risk', label: '5×5 風險矩陣計算', enabled: true },
  { name: 'generate_report', label: '初步報告產出', enabled: true },
];

function getTemporalScopeLabel(scope?: string): { text: string; className: string } | null {
  if (scope === 'current_operation') {
    return { text: '當前作業危害', className: 'bg-red-50 text-[#DC2626] border-red-200' };
  }
  if (scope === 'future_operation') {
    return { text: '未來作業危害', className: 'bg-blue-50 text-blue-700 border-blue-200' };
  }
  if (scope === 'speculative') {
    return { text: '推測性危害（待確認）', className: 'bg-amber-50 text-[#B45309] border-amber-200' };
  }
  return null;
}

// Starts blank with no preselected scenario
const selectedScenarioId = ref<string>('');
const initialDraftPrompt = riskStore.workspacePromptDraft ?? '';
if (riskStore.workspacePromptDraft) {
  riskStore.setWorkspacePromptDraft(null);
}
const promptInput = ref(initialDraftPrompt);
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const pdfInputRef = ref<HTMLInputElement | null>(null);

const currentSessionId = ref<string | null>(null);
const conversationId = ref<string | null>(null);
const messages = ref<WorkspaceConversationMessage[]>([]);
const analysis = ref<AgentStructuredAnalysis | null>(null);
const toolTraces = ref<AgentToolTraceItem[]>([]);
const referenceSources = ref<ReferenceSourceItem[]>([]);

const isAnalyzing = ref(false);
const statusMessage = ref('正在解析作業情境...');
const errorMessage = ref<string | null>(null);
let activeController: AbortController | null = null;

// Reference PDF upload state
const isParsingPdf = ref(false);
const pdfNotice = ref<string | null>(null);
const pdfError = ref<string | null>(null);

const isAgentEnabled = computed(() => Boolean(systemStore.config?.agentEnabled));
const isDemoEnabled = computed(() => Boolean(systemStore.config?.demoEnabled));
const canSubmit = computed(
  () => isAgentEnabled.value && promptInput.value.trim().length > 0 && !isAnalyzing.value,
);
const enabledPdfCount = computed(() => workspaceStore.enabledPdfPayloads.length);

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(
    date.getMinutes(),
  ).padStart(2, '0')}`;
}

function handleScenarioSelectChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  selectedScenarioId.value = value;
  if (!value) {
    return;
  }
  const found = scenarioPresets.find((item) => item.id === value);
  if (found) {
    promptInput.value = found.description;
    errorMessage.value = null;
  }
}

function handleUseClarificationQuestion(question: string): void {
  const prefix = `針對「${question}」補充說明：`;
  promptInput.value = promptInput.value.trim() ? `${promptInput.value.trim()}\n${prefix}` : prefix;
  textareaRef.value?.focus();
}

function handleStartNewConversation(): void {
  activeController?.abort();
  activeController = null;
  selectedScenarioId.value = '';
  promptInput.value = '';
  currentSessionId.value = null;
  workspaceStore.selectSession(null);
  conversationId.value = null;
  messages.value = [];
  analysis.value = null;
  toolTraces.value = [];
  referenceSources.value = [];
  errorMessage.value = null;
  isAnalyzing.value = false;
}

function handleLoadSession(sessionId: string): void {
  if (isAnalyzing.value) return;
  const session = workspaceStore.selectSession(sessionId);
  if (!session) return;
  currentSessionId.value = session.id;
  conversationId.value = session.conversationId;
  messages.value = session.messages.map((m) => ({ ...m }));
  analysis.value = session.analysis ? JSON.parse(JSON.stringify(session.analysis)) : null;
  toolTraces.value = session.toolTraces.map((t) => ({ ...t }));
  referenceSources.value = session.referenceSources.map((s) => ({ ...s }));
  errorMessage.value = null;
}

function handleDeleteSession(sessionId: string): void {
  workspaceStore.deleteSession(sessionId);
  if (currentSessionId.value === sessionId) {
    handleStartNewConversation();
  }
}

function persistSessionSnapshot(): void {
  if (messages.value.length === 0) return;
  currentSessionId.value = workspaceStore.saveCurrentSession({
    sessionId: currentSessionId.value,
    conversationId: conversationId.value,
    messages: messages.value,
    analysis: analysis.value,
    toolTraces: toolTraces.value,
    referenceSources: referenceSources.value,
  });
}

async function handlePdfFileUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  isParsingPdf.value = true;
  pdfNotice.value = null;
  pdfError.value = null;

  try {
    if (workspaceStore.referencePdfs.length >= MAX_REFERENCE_PDFS) {
      throw new Error(`最多同時掛載 ${MAX_REFERENCE_PDFS} 份參考 PDF，請先移除不需要的檔案。`);
    }
    const parsed = await parsePdfReferenceFile(file);
    await workspaceStore.addReferencePdf(parsed.document);

    const warnings: string[] = [];
    if (parsed.scannedPagesCount > 0) {
      warnings.push(`其中 ${parsed.scannedPagesCount} 頁疑為掃描圖頁未擷取文字`);
    }
    if (parsed.truncatedByPageLimit) {
      warnings.push('超過 60 頁上限，已擷取前 60 頁');
    }
    pdfNotice.value = `已掛載「${parsed.document.fileName}」（${parsed.document.pageCount} 頁／${parsed.document.chunks.length} 段）${
      warnings.length > 0 ? `；提醒：${warnings.join('，')}` : ''
    }`;
  } catch (err) {
    pdfError.value = err instanceof Error ? err.message : '解析 PDF 檔案時發生錯誤';
  } finally {
    isParsingPdf.value = false;
    input.value = '';
  }
}

async function handleTogglePdf(id: string): Promise<void> {
  await workspaceStore.toggleReferencePdf(id);
}

async function handleRemovePdf(id: string): Promise<void> {
  await workspaceStore.removeReferencePdf(id);
  pdfNotice.value = null;
}

function mergeUniqueSources(incoming: ReferenceSourceItem[]): void {
  if (incoming.length === 0) return;
  const merged = [...referenceSources.value, ...incoming];
  const seen = new Set<string>();
  referenceSources.value = merged.filter((src) => {
    const key = `${src.title}::${src.officialUrl}::${src.updatedAt}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function handleSubmitAnalysis(): Promise<void> {
  const trimmed = promptInput.value.trim();
  if (!isAgentEnabled.value || !trimmed || isAnalyzing.value) {
    return;
  }

  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;

  errorMessage.value = null;
  isAnalyzing.value = true;
  statusMessage.value = '正在建立 SSE 即時分析連線...';

  messages.value.push({
    id: `user-${Date.now()}`,
    role: 'user',
    content: trimmed,
    createdAt: new Date().toISOString(),
  });
  promptInput.value = '';
  persistSessionSnapshot();

  const assistantMsgId = `assistant-${Date.now()}`;
  let hasAddedAssistantMsg = false;

  const ensureAssistantMsg = (): WorkspaceConversationMessage => {
    if (!hasAddedAssistantMsg) {
      messages.value.push({
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        createdAt: new Date().toISOString(),
      });
      hasAddedAssistantMsg = true;
    }
    return messages.value.find((item) => item.id === assistantMsgId)!;
  };

  try {
    const response = await streamAgentChat(
      {
        message: trimmed,
        conversationId: conversationId.value,
        customKnowledge:
          knowledgeStore.customArticles.length > 0 ? knowledgeStore.customArticles : undefined,
        referencePdfs:
          workspaceStore.enabledPdfPayloads.length > 0
            ? workspaceStore.enabledPdfPayloads
            : undefined,
      },
      {
        onStatus: (data) => {
          statusMessage.value = data.message;
        },
        onToolStarted: (data) => {
          toolTraces.value = [
            ...toolTraces.value,
            {
              id: data.id,
              toolName: data.toolName,
              executionStatus: 'running',
              executionDurationMs: null,
              inputSummary: data.inputSummary,
              outputSummary: '執行中...',
              referenceSources: [],
            },
          ];
        },
        onToolCompleted: (data) => {
          const idx = toolTraces.value.findIndex((item) => item.id === data.trace.id);
          if (idx >= 0) {
            const next = [...toolTraces.value];
            next[idx] = data.trace;
            toolTraces.value = next;
          } else {
            toolTraces.value = [...toolTraces.value, data.trace];
          }
          mergeUniqueSources(data.trace.referenceSources);
        },
        onMessageDelta: (data) => {
          const msg = ensureAssistantMsg();
          msg.content += data.text;
        },
        onMessageCompleted: (data) => {
          const finalRes = data.response;
          conversationId.value = finalRes.conversationId;
          const msg = ensureAssistantMsg();
          msg.content = finalRes.reply;
          msg.model = finalRes.model;
          analysis.value = finalRes.analysis;
          mergeUniqueSources(finalRes.referenceSources);
        },
      },
      undefined,
      controller.signal,
    );

    if (response) {
      conversationId.value = response.conversationId;
      analysis.value = response.analysis;
    }
    persistSessionSnapshot();
  } catch (err) {
    if (err instanceof ApiClientError && err.code === 'REQUEST_ABORTED') {
      return;
    }
    const detail =
      err instanceof ApiClientError
        ? err.requestId
          ? `${err.message}（Request ID: ${err.requestId}）`
          : err.message
        : '呼叫 AI Agent 串流失敗，請稍後再試';
    errorMessage.value = detail;
    promptInput.value = trimmed;
  } finally {
    if (activeController === controller) {
      isAnalyzing.value = false;
      activeController = null;
    }
  }
}

function handleSendToRiskMatrix(): void {
  if (!analysis.value) return;
  const activePreset = scenarioPresets.find((item) => item.id === selectedScenarioId.value);
  riskStore.setWorkspaceDraft({
    scenarioTitle: activePreset?.title || 'AI 工作台作業情境',
    scenarioSummary: analysis.value.scenarioSummary,
    hazards: analysis.value.identifiedHazards,
  });
  void router.push('/risk-matrix');
}

function handleDownloadWorkspaceReport(): void {
  if (!analysis.value) return;
  const activePreset = scenarioPresets.find((item) => item.id === selectedScenarioId.value);
  const markdown =
    analysis.value.preliminaryReportMarkdown?.trim() ||
    formatPreliminaryReportMarkdown({
      scenarioTitle: activePreset?.title || 'AI 工作台作業情境',
      scenarioSummary: analysis.value.scenarioSummary,
      hazards: analysis.value.identifiedHazards,
      clarificationQuestions: analysis.value.clarificationQuestions,
      recommendedActions: analysis.value.recommendedActions,
      riskRecords: riskStore.records,
    }).markdownContent;

  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `safeagent-workspace-report-${Date.now()}.md`;
  link.click();
  URL.revokeObjectURL(url);
}

onMounted(() => {
  void workspaceStore.initReferencePdfs();
});

onBeforeUnmount(() => {
  activeController?.abort();
});
</script>

<template>
  <div class="grid grid-cols-[268px_minmax(0,1fr)_296px] gap-4 items-start">
    <!-- Left Column: Local Chat History + Reference PDF Attachments -->
    <aside class="space-y-4" aria-label="個人對話歷史與參考 PDF">
      <!-- Personal Conversation History -->
      <section
        class="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3"
        data-testid="workspace-history-panel"
      >
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-sm font-semibold text-[#1E293B] flex items-center gap-1.5">
            <History class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
            <span>個人對話紀錄</span>
          </h2>
          <button
            type="button"
            data-testid="new-session-btn"
            class="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#0F766E] text-[#0F766E] bg-teal-50/60 hover:bg-teal-50 text-[11px] font-medium cursor-pointer"
            @click="handleStartNewConversation"
          >
            <MessageSquarePlus class="h-3 w-3" aria-hidden="true" />
            <span>新對話</span>
          </button>
        </div>

        <p class="text-[11px] text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] rounded px-2.5 py-2 leading-relaxed">
          僅存於本機瀏覽器（重整不遺失），不會公開給其他訪客。公開交流請前往「交流留言板」。
        </p>

        <ul
          v-if="workspaceStore.sessions.length > 0"
          class="space-y-1.5 max-h-[240px] overflow-y-auto pr-0.5"
          data-testid="workspace-history-list"
        >
          <li
            v-for="session in workspaceStore.sessions"
            :key="session.id"
            class="group flex items-start justify-between gap-1.5 rounded-md border p-2.5 transition-colors"
            :class="
              currentSessionId === session.id
                ? 'border-[#0F766E] bg-teal-50/60'
                : 'border-[#E2E8F0] bg-white hover:bg-slate-50/70'
            "
          >
            <button
              type="button"
              class="flex-1 min-w-0 text-left cursor-pointer"
              :data-testid="`history-session-${session.id}`"
              @click="handleLoadSession(session.id)"
            >
              <div class="text-xs font-medium text-[#1E293B] truncate">{{ session.title }}</div>
              <div class="text-[10px] text-[#64748B] mt-0.5 flex items-center gap-2">
                <span>{{ session.messages.length }} 則訊息</span>
                <span>{{ formatShortTime(session.updatedAt) }}</span>
              </div>
            </button>
            <button
              type="button"
              title="刪除此對話紀錄"
              class="text-slate-400 hover:text-[#DC2626] p-1 rounded cursor-pointer shrink-0"
              @click="handleDeleteSession(session.id)"
            >
              <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </li>
        </ul>

        <div
          v-else
          class="text-[11px] text-[#94A3B8] border border-dashed border-[#CBD5E1] rounded-md p-3 text-center"
        >
          尚無本機歷史對話，開始提問後將自動保存。
        </div>
      </section>

      <!-- Reference PDF Upload & Management -->
      <section
        class="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3"
        data-testid="workspace-pdf-panel"
      >
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-sm font-semibold text-[#1E293B] flex items-center gap-1.5">
            <FileUp class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
            <span>參考 PDF 掛載</span>
          </h2>
          <span class="text-[11px] text-[#64748B]">
            {{ workspaceStore.referencePdfs.length }}/{{ MAX_REFERENCE_PDFS }}
          </span>
        </div>

        <p class="text-[11px] text-[#64748B] leading-relaxed">
          上傳 PDF 後將於前端逐頁切段（上限 60 頁），供 AI 依頁碼檢索引用並保存於本機 IndexedDB。
        </p>

        <div class="text-[11px] text-[#B45309] bg-amber-50/80 border border-amber-200 rounded px-2.5 py-2 leading-relaxed">
          提醒：上傳之 PDF 擷取段落會送至 OpenAI API 分析，請勿上傳含公司營業秘密、未公開廠區機密或個資之文件。
        </div>

        <input
          ref="pdfInputRef"
          type="file"
          accept=".pdf,application/pdf"
          class="hidden"
          data-testid="workspace-pdf-input"
          @change="handlePdfFileUpload"
        />

        <button
          type="button"
          :disabled="isParsingPdf || workspaceStore.referencePdfs.length >= MAX_REFERENCE_PDFS"
          data-testid="upload-reference-pdf-btn"
          class="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border text-xs font-medium transition-colors"
          :class="
            isParsingPdf || workspaceStore.referencePdfs.length >= MAX_REFERENCE_PDFS
              ? 'border-[#E2E8F0] bg-slate-100 text-slate-400 cursor-not-allowed'
              : 'border-[#0F766E] bg-teal-50/60 text-[#0F766E] hover:bg-teal-50 cursor-pointer'
          "
          @click="pdfInputRef?.click()"
        >
          <Loader2 v-if="isParsingPdf" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <FileUp v-else class="h-3.5 w-3.5" aria-hidden="true" />
          <span>{{ isParsingPdf ? '正在逐頁解析 PDF...' : '新增參考 PDF 檔案' }}</span>
        </button>

        <p
          v-if="pdfNotice"
          class="text-[11px] text-[#0F766E] bg-teal-50 border border-teal-200 rounded px-2.5 py-1.5 leading-relaxed"
        >
          {{ pdfNotice }}
        </p>
        <p
          v-if="pdfError"
          data-testid="workspace-pdf-error"
          class="text-[11px] text-[#DC2626] bg-red-50 border border-red-200 rounded px-2.5 py-1.5 leading-relaxed"
        >
          {{ pdfError }}
        </p>

        <ul
          v-if="workspaceStore.referencePdfs.length > 0"
          class="space-y-2"
          data-testid="workspace-pdf-list"
        >
          <li
            v-for="pdf in workspaceStore.referencePdfs"
            :key="pdf.id"
            class="rounded-md border p-2.5 space-y-1 text-[11px]"
            :class="pdf.enabled ? 'border-teal-200 bg-teal-50/30' : 'border-[#E2E8F0] bg-slate-50/70 opacity-75'"
          >
            <div class="flex items-start justify-between gap-2">
              <label class="flex items-start gap-2 min-w-0 cursor-pointer">
                <input
                  type="checkbox"
                  :checked="pdf.enabled"
                  class="mt-0.5 accent-[#0F766E] cursor-pointer"
                  @change="handleTogglePdf(pdf.id)"
                />
                <span class="font-medium text-[#1E293B] break-all leading-snug">{{ pdf.fileName }}</span>
              </label>
              <button
                type="button"
                title="移除此參考 PDF"
                class="text-slate-400 hover:text-[#DC2626] p-0.5 rounded cursor-pointer shrink-0"
                @click="handleRemovePdf(pdf.id)"
              >
                <Trash2 class="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            <div class="text-[10px] text-[#64748B] pl-5">
              {{ pdf.pageCount }} 頁 · {{ pdf.chunks.length }} 段落 · {{ pdf.enabled ? '已啟用檢索' : '已暫停' }}
            </div>
          </li>
        </ul>

        <div
          v-else
          class="text-[11px] text-[#94A3B8] border border-dashed border-[#CBD5E1] rounded-md p-3 text-center"
        >
          尚未掛載參考 PDF（可自由上傳法規、手冊或 SOP 參考）。
        </div>
      </section>
    </aside>

    <!-- Center Column: Agent Workspace & Analysis Result -->
    <section
      class="bg-white border border-[#E2E8F0] rounded-lg flex flex-col min-w-0"
      aria-label="Agent 分析工作台"
    >
      <!-- Workspace Toolbar -->
      <div class="px-5 py-3.5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="h-8 w-8 rounded-md bg-teal-50 border border-teal-200 flex items-center justify-center text-[#0F766E] shrink-0">
            <Bot class="h-4 w-4" aria-hidden="true" />
          </div>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="text-sm font-semibold text-[#1E293B] whitespace-nowrap">SafeAgent 職安分析工作台</h2>
              <StatusBadge
                :label="systemStore.agentStatusLabel"
                :tone="isAgentEnabled ? 'success' : 'neutral'"
              />
              <StatusBadge
                v-if="knowledgeStore.customArticles.length > 0"
                :label="`擴充知識 ${knowledgeStore.customArticles.length} 筆`"
                tone="primary"
                :show-dot="false"
              />
              <StatusBadge
                v-if="enabledPdfCount > 0"
                :label="`參考 PDF ${enabledPdfCount} 份`"
                tone="primary"
                :show-dot="false"
              />
            </div>
            <p class="text-[11px] text-[#64748B]">
              Single Agent Architecture（OpenAI Responses API + Tool Calling + PDF 頁碼檢索）
            </p>
          </div>
        </div>

        <!-- Mode Indicators -->
        <div class="flex items-center gap-2 shrink-0">
          <div
            class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium"
            :class="
              isAgentEnabled
                ? 'border-[#0F766E] bg-teal-50 text-[#0F766E]'
                : 'border-[#E2E8F0] bg-slate-50 text-[#64748B]'
            "
          >
            <Play class="h-3 w-3" aria-hidden="true" />
            <span>Live Agent Mode</span>
            <span
              class="text-[10px] px-1 rounded"
              :class="isAgentEnabled ? 'bg-[#0F766E] text-white' : 'bg-slate-200 text-slate-600'"
            >
              {{ isAgentEnabled ? '可用' : '未啟用' }}
            </span>
          </div>

          <button
            type="button"
            disabled
            title="Demo Mode 尚未啟用"
            class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#E2E8F0] bg-slate-50 text-xs font-medium text-[#64748B] cursor-not-allowed"
          >
            <span>Demo Mode</span>
            <span class="text-[10px] px-1 rounded bg-slate-200 text-slate-600">
              {{ isDemoEnabled ? '可用' : '未啟用' }}
            </span>
          </button>
        </div>
      </div>

      <!-- Conversation Area -->
      <div class="p-5 space-y-4 border-b border-[#E2E8F0] bg-[#F8FAFC]/60 min-h-[200px] max-h-[380px] overflow-y-auto">
        <div class="bg-white border border-[#E2E8F0] rounded-lg p-4 flex items-start gap-3">
          <div class="h-7 w-7 rounded bg-teal-50 text-[#0F766E] flex items-center justify-center shrink-0 mt-0.5">
            <Info class="h-4 w-4" aria-hidden="true" />
          </div>
          <div class="space-y-1.5">
            <div class="text-xs font-semibold text-[#1E293B]">工作台說明</div>
            <p class="text-sm text-[#334155] leading-relaxed">
              可直接輸入任何職安作業情境、半導體特氣／SEMI S2、無人機巡檢、風險評估或勞動法令問題，或於左側掛載個人參考 PDF 一起檢索分析。
            </p>
            <p
              v-if="!isAgentEnabled"
              class="text-xs text-[#D97706] flex items-center gap-1.5 pt-1"
            >
              <AlertCircle class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Live Agent 尚未啟用，請於後端 `.dev.vars` 設定 OPENAI_API_KEY 與 AGENT_ENABLED=true。</span>
            </p>
          </div>
        </div>

        <div
          v-if="messages.length === 0"
          class="text-xs text-[#64748B] text-center py-4 border border-dashed border-[#CBD5E1] rounded-md bg-white"
        >
          {{
            isAgentEnabled
              ? '尚未開始分析對話，請直接於下方輸入問題，或選擇範例情境快速帶入。'
              : '目前尚無對話紀錄（Live Agent 未啟用，不會產生模擬回覆）。'
          }}
        </div>

        <div v-else class="space-y-3" data-testid="workspace-messages">
          <div
            v-for="msg in messages"
            :key="msg.id"
            class="rounded-lg p-4 text-sm leading-relaxed border"
            :class="
              msg.role === 'user'
                ? 'bg-slate-800 text-white border-slate-800 ml-10'
                : 'bg-white text-[#1E293B] border-[#E2E8F0] mr-6'
            "
          >
            <div class="flex items-center justify-between gap-2 mb-1.5 text-[11px]">
              <span class="font-semibold" :class="msg.role === 'user' ? 'text-teal-200' : 'text-[#0F766E]'">
                {{ msg.role === 'user' ? '作業情境輸入' : 'SafeAgent 分析回覆' }}
              </span>
              <span v-if="msg.model" class="font-mono text-[#64748B]">{{ msg.model }}</span>
            </div>
            <p class="whitespace-pre-wrap">{{ msg.content }}</p>
          </div>
        </div>

        <div
          v-if="isAnalyzing"
          data-testid="workspace-loading"
          class="bg-white border border-teal-200 rounded-lg p-3.5 flex items-center gap-2.5 text-xs text-[#0F766E]"
        >
          <Loader2 class="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
          <span>{{ statusMessage }}</span>
        </div>

        <div
          v-if="errorMessage"
          data-testid="workspace-error"
          class="bg-red-50 border border-red-200 rounded-lg p-3.5 flex items-start gap-2.5 text-xs text-[#DC2626]"
        >
          <AlertCircle class="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{{ errorMessage }}</span>
        </div>
      </div>

      <!-- Input Area -->
      <form class="p-5 space-y-3 border-b border-[#E2E8F0]" @submit.prevent="handleSubmitAnalysis">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <label for="workspace-scenario-input" class="block text-xs font-semibold text-[#1E293B]">
            作業情境或法規提問輸入
          </label>

          <!-- Optional Scenario Preset Selector (blank by default) -->
          <div class="flex items-center gap-2">
            <label for="scenario-preset-select" class="text-[11px] text-[#64748B] whitespace-nowrap">
              範例情境（選填）：
            </label>
            <select
              id="scenario-preset-select"
              :value="selectedScenarioId"
              data-testid="scenario-preset-select"
              class="rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs text-[#334155] focus:border-[#0F766E] focus:outline-none max-w-[260px]"
              @change="handleScenarioSelectChange"
            >
              <option value="">— 不套用範例（自由輸入）—</option>
              <option v-for="(preset, idx) in scenarioPresets" :key="preset.id" :value="preset.id">
                {{ idx + 1 }}. {{ preset.title }}（{{ preset.category }}）
              </option>
            </select>
          </div>
        </div>

        <textarea
          id="workspace-scenario-input"
          ref="textareaRef"
          v-model="promptInput"
          rows="4"
          data-testid="workspace-input"
          class="w-full rounded-md border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-sm text-[#1E293B] placeholder:text-[#94A3B8] focus:border-[#0F766E] focus:outline-none resize-y"
          placeholder="請直接輸入想分析的作業情境、半導體特氣／無人機／風險評估或勞動法令問題..."
        />

        <div class="flex items-center justify-between gap-4">
          <p class="text-xs text-[#64748B]">
            {{
              isAgentEnabled
                ? conversationId
                  ? '多輪對話已連結（可直接補充現場條件繼續分析）'
                  : '送出後將由 Single Agent 自主檢索官方知識庫與掛載 PDF'
                : 'Live Agent 尚未啟用，將於後端設定完成後開放。'
            }}
          </p>

          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="clear-workspace-btn"
              class="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569] hover:bg-slate-50 transition-colors cursor-pointer"
              @click="handleStartNewConversation"
            >
              <Eraser class="h-3.5 w-3.5" aria-hidden="true" />
              <span>清除畫面</span>
            </button>

            <button
              type="submit"
              :disabled="!canSubmit"
              data-testid="submit-workspace-btn"
              :title="isAgentEnabled ? '送出至 Live Agent 分析' : 'Live Agent 尚未啟用'"
              class="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-medium transition-colors"
              :class="
                canSubmit
                  ? 'bg-[#0F766E] text-white hover:bg-[#0D655E] cursor-pointer'
                  : 'bg-slate-200 text-slate-500 cursor-not-allowed'
              "
            >
              <Send class="h-3.5 w-3.5" aria-hidden="true" />
              <span>{{ isAnalyzing ? '分析中...' : '送出分析' }}</span>
            </button>
          </div>
        </div>
      </form>

      <!-- Structured Output Panels -->
      <div class="p-5 grid grid-cols-2 gap-4 bg-[#F8FAFC]/40 items-start">
        <!-- Clarification Questions Panel -->
        <div
          class="bg-white border border-[#E2E8F0] rounded-md p-4 space-y-2.5"
          data-testid="clarification-panel"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-xs font-semibold text-[#1E293B] flex items-center gap-1.5 whitespace-nowrap">
              <HelpCircle class="h-3.5 w-3.5 text-[#0F766E] shrink-0" aria-hidden="true" />
              <span>補充資訊提問區</span>
            </h3>
            <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-[#64748B] shrink-0 whitespace-nowrap">
              {{ analysis ? `${analysis.clarificationQuestions.length} 項` : '待分析' }}
            </span>
          </div>
          <p class="text-xs text-[#64748B] leading-relaxed">
            當現場環境參數、能量隔離狀態或法規前提不足時，Agent 將於此處列出待確認問題（點擊可填入回覆）。
          </p>

          <ul v-if="analysis && analysis.clarificationQuestions.length > 0" class="space-y-2">
            <li v-for="(question, idx) in analysis.clarificationQuestions" :key="idx">
              <button
                type="button"
                class="w-full text-left text-xs text-[#1E293B] bg-amber-50/70 hover:bg-amber-100/70 border border-amber-200 rounded px-3 py-2 transition-colors cursor-pointer"
                @click="handleUseClarificationQuestion(question)"
              >
                {{ idx + 1 }}. {{ question }}
              </button>
            </li>
          </ul>
          <div
            v-else
            class="text-[11px] text-[#94A3B8] border border-dashed border-[#E2E8F0] rounded p-3 text-center"
          >
            {{ analysis ? '目前已無額外待補充問題' : '尚無待補充資訊項目' }}
          </div>
        </div>

        <!-- Preliminary Assessment Report Panel -->
        <div
          class="bg-white border border-[#E2E8F0] rounded-md p-4 space-y-3"
          data-testid="analysis-report-panel"
        >
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-xs font-semibold text-[#1E293B] flex items-center gap-1.5 whitespace-nowrap">
              <FileText class="h-3.5 w-3.5 text-[#0F766E] shrink-0" aria-hidden="true" />
              <span>危害辨識與初步分析區</span>
            </h3>
            <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-[#64748B] shrink-0 whitespace-nowrap">
              {{ analysis ? `${analysis.identifiedHazards.length} 類危害` : '等待分析' }}
            </span>
          </div>

          <div v-if="analysis" class="space-y-3 text-xs">
            <div class="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-2.5 text-[#334155]">
              {{ analysis.scenarioSummary }}
            </div>

            <div
              v-if="analysis.insufficientDataNotice"
              data-testid="insufficient-data-notice"
              class="bg-amber-50 border border-amber-200 rounded p-2.5 text-[#92400E] leading-relaxed"
            >
              <strong>資料不足提醒：</strong>{{ analysis.insufficientDataNotice }}
            </div>

            <div v-if="analysis.identifiedHazards.length > 0" class="space-y-2">
              <div
                v-for="(hazard, idx) in analysis.identifiedHazards"
                :key="idx"
                class="border border-[#E2E8F0] rounded p-3 space-y-1.5"
              >
                <div class="font-semibold text-[#1E293B] flex flex-wrap items-center gap-1.5">
                  <ShieldAlert class="h-3.5 w-3.5 text-[#D97706] shrink-0" aria-hidden="true" />
                  <span
                    v-if="hazard.hazardId"
                    class="px-1.5 py-0.5 rounded bg-teal-50 border border-teal-200 text-[#0F766E] text-[10px] font-mono"
                  >
                    {{ hazard.hazardId }}
                  </span>
                  <span>{{ hazard.hazardType }}</span>
                  <span
                    v-if="getTemporalScopeLabel(hazard.temporalScope)"
                    class="px-1.5 py-0.5 rounded border text-[10px] font-medium"
                    :class="getTemporalScopeLabel(hazard.temporalScope)?.className"
                  >
                    {{ getTemporalScopeLabel(hazard.temporalScope)?.text }}
                  </span>
                </div>
                <p class="text-[#475569] leading-relaxed">{{ hazard.description }}</p>
                <p class="text-[11px] text-[#DC2626]">可能後果：{{ hazard.potentialConsequence }}</p>
                <ul v-if="hazard.recommendedControls.length > 0" class="text-[11px] text-[#334155] space-y-0.5 pt-1">
                  <li v-for="ctrl in hazard.recommendedControls" :key="ctrl">· {{ ctrl }}</li>
                </ul>
                <div v-if="hazard.relatedRegulations.length > 0" class="text-[11px] text-[#0F766E] pt-0.5">
                  依據：{{ hazard.relatedRegulations.join('、') }}
                </div>
              </div>
            </div>

            <div v-if="analysis.recommendedActions.length > 0" class="space-y-1">
              <div class="font-semibold text-[#1E293B]">建議優先行動</div>
              <ul class="text-[11px] text-[#334155] space-y-1 bg-[#F8FAFC] border border-[#E2E8F0] rounded p-2.5">
                <li v-for="act in analysis.recommendedActions" :key="act">· {{ act }}</li>
              </ul>
            </div>

            <div class="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[#0F766E] text-[#0F766E] bg-teal-50/50 hover:bg-teal-50 text-[11px] font-medium cursor-pointer"
                @click="handleSendToRiskMatrix"
              >
                <Grid2x2 class="h-3.5 w-3.5" aria-hidden="true" />
                <span>帶入 5×5 風險矩陣評估</span>
              </button>
              <button
                type="button"
                class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#0F766E] text-white hover:bg-[#0D655E] text-[11px] font-medium cursor-pointer"
                @click="handleDownloadWorkspaceReport"
              >
                <Download class="h-3.5 w-3.5" aria-hidden="true" />
                <span>匯出 Markdown 報告</span>
              </button>
            </div>

            <p class="text-[11px] text-[#64748B] border-t border-[#E2E8F0] pt-2 leading-relaxed">
              {{ analysis.limitationsNotice }}
            </p>
          </div>

          <template v-else>
            <p class="text-xs text-[#64748B] leading-relaxed">
              將呈現危害辨識清單、控制措施建議及依據法規，完成分析後可帶入 5×5 風險矩陣由人工確認評分並匯出初步報告。
            </p>
            <div class="text-[11px] text-[#94A3B8] border border-dashed border-[#E2E8F0] rounded p-3 text-center">
              尚未產生危害辨識與初步分析結果
            </div>
          </template>
        </div>
      </div>
    </section>

    <!-- Right Column: Agent Execution Trace & References -->
    <aside class="space-y-4" aria-label="工具執行紀錄與參考資料">
      <!-- Agent Execution Trace -->
      <section class="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3" data-testid="execution-trace-panel">
        <div class="flex items-center justify-between">
          <h2 class="text-sm font-semibold text-[#1E293B] flex items-center gap-1.5">
            <Terminal class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
            <span>Agent Execution Trace</span>
          </h2>
          <span class="text-[11px] text-[#64748B]">
            {{ toolTraces.length > 0 ? `${toolTraces.length} 筆紀錄` : 'Empty State' }}
          </span>
        </div>

        <p class="text-[11px] text-[#64748B] leading-relaxed">
          僅顯示真實工具執行紀錄與可公開摘要，不顯示模型內部推理過程。
        </p>

        <ul v-if="toolTraces.length > 0" class="space-y-2" data-testid="trace-list">
          <li
            v-for="trace in toolTraces"
            :key="trace.id"
            class="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-1.5 text-[11px]"
          >
            <div class="flex items-center justify-between gap-2">
              <code class="font-mono font-semibold text-[#0F766E]">{{ trace.toolName }}</code>
              <span
                class="inline-flex items-center gap-1 font-medium"
                :class="
                  trace.executionStatus === 'completed'
                    ? 'text-[#16A34A]'
                    : trace.executionStatus === 'running'
                      ? 'text-[#D97706]'
                      : 'text-[#DC2626]'
                "
              >
                <Loader2 v-if="trace.executionStatus === 'running'" class="h-3 w-3 animate-spin" aria-hidden="true" />
                <CheckCircle2 v-else class="h-3 w-3" aria-hidden="true" />
                <span>{{ trace.executionStatus }}</span>
              </span>
            </div>
            <div class="text-[#475569]">輸入：{{ trace.inputSummary }}</div>
            <div class="text-[#1E293B]">結果：{{ trace.outputSummary }}</div>
            <div v-if="trace.executionDurationMs !== null" class="flex items-center gap-1 text-[#64748B]">
              <Clock class="h-3 w-3" aria-hidden="true" />
              <span>耗時：{{ trace.executionDurationMs }} ms</span>
            </div>
          </li>
        </ul>

        <div v-else class="border border-dashed border-[#CBD5E1] rounded-md bg-[#F8FAFC] p-3 text-center">
          <div class="text-xs font-medium text-[#475569]">尚無工具執行紀錄</div>
          <div class="text-[11px] text-[#64748B] mt-1">送出分析後將呈現實際呼叫之知識與危害工具摘要</div>
        </div>

        <div class="space-y-1.5 pt-1">
          <div class="text-[11px] font-semibold text-[#475569]">工具註冊清單</div>
          <ul class="space-y-1">
            <li
              v-for="tool in reservedTools"
              :key="tool.name"
              class="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded bg-[#F8FAFC] border border-[#E2E8F0]"
            >
              <code class="font-mono" :class="tool.enabled ? 'text-[#0F766E]' : 'text-[#94A3B8]'">
                {{ tool.name }}
              </code>
              <span class="text-[#64748B]">{{ tool.label }}</span>
            </li>
          </ul>
        </div>
      </section>

      <!-- Reference Sources -->
      <section class="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3" data-testid="reference-sources-panel">
        <div class="flex items-center justify-between">
          <h2 class="text-sm font-semibold text-[#1E293B] flex items-center gap-1.5">
            <BookMarked class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
            <span>參考資料區</span>
          </h2>
          <span class="text-[11px] text-[#64748B]">
            {{ referenceSources.length > 0 ? `${referenceSources.length} 筆來源` : '可追溯來源' }}
          </span>
        </div>

        <ul v-if="referenceSources.length > 0" class="space-y-2" data-testid="reference-source-list">
          <li
            v-for="(src, idx) in referenceSources"
            :key="`${src.title}-${idx}`"
            class="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-1 text-[11px]"
          >
            <div class="font-semibold text-[#1E293B]">{{ src.title }}</div>
            <div class="text-[#64748B]">發布機關：{{ src.publisher }}（{{ src.updatedAt }}）</div>
            <p class="text-[#475569] leading-relaxed">{{ src.citationSummary }}</p>
            <a
              v-if="src.officialUrl && src.officialUrl.startsWith('https://')"
              :href="src.officialUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1 text-[#0F766E] font-medium hover:underline pt-0.5"
            >
              <span>查閱官方來源</span>
              <ExternalLink class="h-3 w-3" aria-hidden="true" />
            </a>
            <span v-else class="inline-block text-[10px] text-[#64748B] pt-0.5">
              本機掛載參考文件（無公開網址）
            </span>
          </li>
        </ul>

        <div
          v-else
          class="border border-dashed border-[#CBD5E1] rounded-md p-3 text-center text-[11px] text-[#64748B]"
        >
          目前尚無引用來源紀錄
        </div>
      </section>
    </aside>
  </div>
</template>
