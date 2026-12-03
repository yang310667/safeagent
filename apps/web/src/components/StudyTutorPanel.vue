<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import type { StudyGuideDocument } from '@safeagent/shared';
import {
  Bot,
  HelpCircle,
  Lightbulb,
  Loader2,
  RotateCcw,
  Send,
  Sparkles,
} from 'lucide-vue-next';
import MermaidDiagram from '@/components/MermaidDiagram.vue';
import StatusBadge from '@/components/StatusBadge.vue';
import { ApiClientError } from '@/services/api-client';
import { requestStudyTutor } from '@/services/learning.service';
import { useSystemStore } from '@/stores/system';

interface TutorComparisonTable {
  title: string;
  headers: string[];
  rows: string[][];
}

interface TutorTurnMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  memoryHook?: string;
  practiceQuestion?: string;
  comparisonTable?: TutorComparisonTable | null;
  mermaidCode?: string;
}

interface TopicTutorSession {
  conversationId: string | null;
  messages: TutorTurnMessage[];
}

const props = defineProps<{
  guide: StudyGuideDocument;
}>();

const systemStore = useSystemStore();
const isAgentEnabled = computed(() => Boolean(systemStore.config?.agentEnabled));

const sessionsByGuideId = reactive<Record<string, TopicTutorSession>>({});
const inputText = ref('');
const isSending = ref(false);
const errorMessage = ref<string | null>(null);

const currentSession = computed<TopicTutorSession>(() => {
  const existing = sessionsByGuideId[props.guide.id];
  if (existing) return existing;
  return { conversationId: null, messages: [] };
});

function ensureSession(guideId: string): TopicTutorSession {
  if (!sessionsByGuideId[guideId]) {
    sessionsByGuideId[guideId] = {
      conversationId: null,
      messages: [],
    };
  }
  return sessionsByGuideId[guideId];
}

const quickPrompts = [
  {
    label: '畫流程圖／判定樹理解',
    prompt:
      '請把這份教材中最重要的判斷條件或操作順序畫成一張 Mermaid 流程圖（flowchart TD），並用白話帶我看懂圖上的每個分支。',
  },
  {
    label: '整理易混淆比較對照表',
    prompt:
      '請不要只列單條條文，直接幫我整理成一張比較對照表（區分不同條件、門檻與處置差異），讓我對照起來就能理解記憶。',
  },
  {
    label: '出題考考我（先別給答案）',
    prompt:
      '請根據這份教材出 1 題乙級職業安全衛生管理員常見情境或條件判斷考題，先不要公布答案，等我回答後再幫我批改。',
  },
];

function resetConversation(): void {
  sessionsByGuideId[props.guide.id] = {
    conversationId: null,
    messages: [],
  };
  errorMessage.value = null;
}

async function sendMessage(overrideText?: string): Promise<void> {
  const text = (overrideText ?? inputText.value).trim();
  if (!text || !isAgentEnabled.value || isSending.value) return;

  const targetGuide = props.guide;
  const session = ensureSession(targetGuide.id);

  if (!overrideText) {
    inputText.value = '';
  }
  errorMessage.value = null;

  session.messages.push({
    id: `u-${Date.now()}`,
    role: 'user',
    text,
  });

  isSending.value = true;
  try {
    const res = await requestStudyTutor({
      message: text,
      conversationId: session.conversationId,
      studyGuideContext: {
        title: targetGuide.title,
        category: targetGuide.category,
        overview: targetGuide.overview,
        mnemonics: targetGuide.mnemonics,
        ...(targetGuide.comparisonTables
          ? { comparisonTables: targetGuide.comparisonTables.slice(0, 3) }
          : {}),
        sections: targetGuide.sections.map((sec) => ({
          title: sec.title,
          summary: sec.summary,
          bulletPoints: sec.bulletPoints,
          keyTerms: sec.keyTerms,
        })),
      },
    });

    session.conversationId = res.conversationId;
    session.messages.push({
      id: `a-${Date.now()}`,
      role: 'assistant',
      text: res.reply,
      ...(res.memoryHook ? { memoryHook: res.memoryHook } : {}),
      ...(res.practiceQuestion ? { practiceQuestion: res.practiceQuestion } : {}),
      ...(res.comparisonTable ? { comparisonTable: res.comparisonTable } : {}),
      ...(res.mermaidCode ? { mermaidCode: res.mermaidCode } : {}),
    });
  } catch (err) {
    errorMessage.value =
      err instanceof ApiClientError ? err.message : '陪讀助教 Agent 呼叫失敗，請稍後再試';
  } finally {
    isSending.value = false;
  }
}
</script>

<template>
  <section
    data-testid="study-tutor-panel"
    class="rounded-lg border border-[#CBD5E1] bg-white p-5 space-y-4"
  >
    <!-- Header -->
    <div class="flex items-start justify-between gap-4 border-b border-[#E2E8F0] pb-3">
      <div class="space-y-1">
        <div class="flex items-center gap-2">
          <Bot class="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
          <h5 class="text-sm font-semibold text-[#1E293B]">
            職安陪讀圖表記憶助教 Agent（針對「{{ guide.title }}」一對一複習）
          </h5>
          <StatusBadge
            :label="isAgentEnabled ? '助教 Agent 在線' : '助教 Agent 未連線'"
            :tone="isAgentEnabled ? 'success' : 'neutral'"
            :show-dot="false"
          />
        </div>
        <p class="text-[11px] text-[#64748B]">
          共用同一組後端 OpenAI 金鑰，僅於發問時呼叫；支援直接在對話中繪製 Mermaid 流程圖、產出比較對照表、白話講解與一對一出題批改。
        </p>
      </div>

      <button
        v-if="currentSession.messages.length > 0"
        type="button"
        class="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E2E8F0] text-[11px] text-[#475569] hover:bg-slate-50 cursor-pointer"
        @click="resetConversation"
      >
        <RotateCcw class="h-3 w-3" aria-hidden="true" />
        <span>重開本單元對話</span>
      </button>
    </div>

    <!-- Quick Drill Buttons -->
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-[11px] font-medium text-[#64748B] inline-flex items-center gap-1">
        <Sparkles class="h-3.5 w-3.5 text-[#0F766E]" aria-hidden="true" />
        <span>快速指令：</span>
      </span>
      <button
        v-for="quick in quickPrompts"
        :key="quick.label"
        type="button"
        :disabled="!isAgentEnabled || isSending"
        class="px-2.5 py-1 rounded-full border border-[#0F766E]/40 bg-teal-50/50 text-[#0F766E] text-[11px] font-medium hover:bg-teal-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
        @click="sendMessage(quick.prompt)"
      >
        {{ quick.label }}
      </button>
    </div>

    <!-- Conversation Messages -->
    <div
      v-if="currentSession.messages.length > 0"
      data-testid="study-tutor-messages"
      class="space-y-3 max-h-[520px] overflow-y-auto rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4"
    >
      <div
        v-for="msg in currentSession.messages"
        :key="msg.id"
        class="flex flex-col gap-2"
        :class="msg.role === 'user' ? 'items-end' : 'items-start'"
      >
        <div
          class="max-w-[88%] rounded-lg px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap"
          :class="
            msg.role === 'user'
              ? 'bg-[#0F766E] text-white'
              : 'bg-white border border-[#E2E8F0] text-[#1E293B]'
          "
        >
          {{ msg.text }}
        </div>

        <!-- Inline Diagram from Tutor -->
        <div v-if="msg.mermaidCode" class="w-full max-w-[92%]">
          <MermaidDiagram :code="msg.mermaidCode" title="助教繪製視覺記憶圖" />
        </div>

        <!-- Inline Comparison Table from Tutor -->
        <div
          v-if="msg.comparisonTable && msg.comparisonTable.headers.length > 0"
          data-testid="tutor-comparison-table"
          class="w-full max-w-[92%] rounded-md border border-[#E2E8F0] bg-white p-3 space-y-2"
        >
          <div class="text-xs font-semibold text-[#0F766E]">{{ msg.comparisonTable.title }}</div>
          <div class="overflow-x-auto">
            <table class="w-full border-collapse text-[11px]">
              <thead>
                <tr class="bg-teal-50 text-[#0F766E] text-left">
                  <th
                    v-for="header in msg.comparisonTable.headers"
                    :key="header"
                    class="border border-[#E2E8F0] px-2.5 py-1.5 font-semibold"
                  >
                    {{ header }}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, rIdx) in msg.comparisonTable.rows" :key="rIdx" class="even:bg-[#F8FAFC]">
                  <td
                    v-for="(cell, cIdx) in row"
                    :key="cIdx"
                    class="border border-[#E2E8F0] px-2.5 py-1.5 text-[#334155]"
                  >
                    {{ cell }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div
          v-if="msg.memoryHook"
          class="max-w-[88%] rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900 flex items-start gap-1.5"
        >
          <Lightbulb class="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span><strong>速記口訣：</strong>{{ msg.memoryHook }}</span>
        </div>

        <div
          v-if="msg.practiceQuestion"
          class="max-w-[88%] rounded-md border border-teal-200 bg-teal-50/70 px-3 py-1.5 text-[11px] text-[#115E59] flex items-start gap-1.5"
        >
          <HelpCircle class="h-3.5 w-3.5 text-[#0F766E] shrink-0 mt-0.5" aria-hidden="true" />
          <span><strong>延伸練習：</strong>{{ msg.practiceQuestion }}</span>
        </div>
      </div>

      <div v-if="isSending" class="flex items-center gap-2 text-xs text-[#0F766E]">
        <Loader2 class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        <span>助教 Agent 正在整理圖表與回覆中...</span>
      </div>
    </div>

    <p v-if="errorMessage" class="text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded px-3 py-2">
      {{ errorMessage }}
    </p>

    <!-- Chat Input -->
    <form class="flex items-center gap-2 text-xs" @submit.prevent="sendMessage()">
      <input
        v-model="inputText"
        data-testid="study-tutor-input"
        type="text"
        :disabled="!isAgentEnabled || isSending"
        :placeholder="
          isAgentEnabled
            ? '例如：畫一張判斷高處防護的流程圖 / 做一張2m與5m的比較表 / 我的答案是...'
            : 'Live Agent 目前未連線，無法傳送陪讀對話'
        "
        class="flex-1 rounded-md border border-[#CBD5E1] px-3 py-2 text-xs text-[#1E293B] focus:border-[#0F766E] focus:outline-none disabled:bg-slate-100"
      />
      <button
        type="submit"
        data-testid="study-tutor-send-btn"
        :disabled="!isAgentEnabled || isSending || !inputText.trim()"
        class="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#0F766E] text-white font-semibold hover:bg-[#0D655E] disabled:bg-slate-200 disabled:text-slate-500 cursor-pointer disabled:cursor-not-allowed"
      >
        <Loader2 v-if="isSending" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        <Send v-else class="h-3.5 w-3.5" aria-hidden="true" />
        <span>送出</span>
      </button>
    </form>
  </section>
</template>
