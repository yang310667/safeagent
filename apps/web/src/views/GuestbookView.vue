<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  GUESTBOOK_CATEGORIES,
  type GuestbookCategory,
  type GuestbookMessage,
} from '@safeagent/shared';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  KeyRound,
  Loader2,
  MessageSquare,
  RefreshCw,
  Send,
  Shield,
  Trash2,
} from 'lucide-vue-next';
import StatusBadge from '@/components/StatusBadge.vue';
import { ApiClientError } from '@/services/api-client';
import {
  createGuestbookMessage,
  deleteGuestbookMessage,
  fetchGuestbookMessages,
} from '@/services/guestbook.service';

const categories: GuestbookCategory[] = [...GUESTBOOK_CATEGORIES];

const messages = ref<GuestbookMessage[]>([]);
const storageMode = ref<'d1' | 'unconfigured'>('unconfigured');
const adminDeleteEnabled = ref(false);
const selectedCategoryFilter = ref<GuestbookCategory | '全部'>('全部');

const isLoading = ref(false);
const loadError = ref<string | null>(null);
let activeController: AbortController | null = null;

// Create form state
const authorName = ref('');
const affiliation = ref('');
const category = ref<GuestbookCategory>('職安交流');
const content = ref('');
const websiteHoneypot = ref('');
const isSubmitting = ref(false);
const submitError = ref<string | null>(null);
const submitSuccess = ref<string | null>(null);

// Admin delete mode (kept in memory only; never persisted or hardcoded)
const showAdminPanel = ref(false);
const adminKeyInput = ref('');
const deletingId = ref<string | null>(null);
const adminFeedback = ref<string | null>(null);
const adminError = ref<string | null>(null);

const canSubmit = computed(
  () =>
    storageMode.value === 'd1' &&
    authorName.value.trim().length >= 1 &&
    content.value.trim().length >= 3 &&
    content.value.trim().length <= 500 &&
    !isSubmitting.value,
);

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(
    date.getMinutes(),
  ).padStart(2, '0')}`;
}

async function loadMessages(): Promise<void> {
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;

  isLoading.value = true;
  loadError.value = null;

  try {
    const res = await fetchGuestbookMessages(selectedCategoryFilter.value, undefined, controller.signal);
    messages.value = res.items;
    storageMode.value = res.storageMode;
    adminDeleteEnabled.value = res.adminDeleteEnabled;
  } catch (err) {
    if (err instanceof ApiClientError && err.code === 'REQUEST_ABORTED') {
      return;
    }
    loadError.value =
      err instanceof ApiClientError ? err.message : '無法連線至公開留言板後端 API';
  } finally {
    if (activeController === controller) {
      isLoading.value = false;
      activeController = null;
    }
  }
}

async function handleFilterChange(nextFilter: GuestbookCategory | '全部'): Promise<void> {
  selectedCategoryFilter.value = nextFilter;
  await loadMessages();
}

async function handleSubmitMessage(): Promise<void> {
  if (!canSubmit.value) return;

  isSubmitting.value = true;
  submitError.value = null;
  submitSuccess.value = null;

  try {
    const res = await createGuestbookMessage({
      authorName: authorName.value.trim(),
      affiliation: affiliation.value.trim(),
      category: category.value,
      content: content.value.trim(),
      website: websiteHoneypot.value,
    });
    messages.value = [res.item, ...messages.value];
    content.value = '';
    submitSuccess.value = '留言已公開發布！感謝您的回饋與交流。';
  } catch (err) {
    submitError.value = err instanceof ApiClientError ? err.message : '送出留言失敗，請稍後再試';
  } finally {
    isSubmitting.value = false;
  }
}

async function handleAdminDelete(id: string): Promise<void> {
  if (!adminKeyInput.value.trim()) {
    adminError.value = '請先輸入後端設定的管理員金鑰（GUESTBOOK_ADMIN_KEY）';
    return;
  }

  deletingId.value = id;
  adminError.value = null;
  adminFeedback.value = null;

  try {
    await deleteGuestbookMessage(id, adminKeyInput.value.trim());
    messages.value = messages.value.filter((item) => item.id !== id);
    adminFeedback.value = '已成功刪除指定留言。';
  } catch (err) {
    adminError.value = err instanceof ApiClientError ? err.message : '刪除留言失敗';
  } finally {
    deletingId.value = null;
  }
}

onMounted(() => {
  void loadMessages();
});

onBeforeUnmount(() => {
  activeController?.abort();
});
</script>

<template>
  <div class="max-w-7xl mx-auto space-y-5">
    <!-- Header Banner -->
    <section class="bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-wrap items-start justify-between gap-4">
      <div class="space-y-1.5 max-w-3xl">
        <div class="flex flex-wrap items-center gap-2.5">
          <div class="h-8 w-8 rounded-md bg-teal-50 border border-teal-200 flex items-center justify-center text-[#0F766E]">
            <MessageSquare class="h-4 w-4" aria-hidden="true" />
          </div>
          <h2 class="text-base font-semibold text-[#1E293B]">公開交流留言板（Guestbook）</h2>
          <StatusBadge
            :label="storageMode === 'd1' ? 'Cloudflare D1 公開儲存已啟用' : '尚未綁定雲端 D1'"
            :tone="storageMode === 'd1' ? 'success' : 'warning'"
          />
        </div>
        <p class="text-xs text-[#475569] leading-relaxed">
          所有訪客皆可在此瀏覽與留下針對 SafeAgent 的使用建議、職安法規補充或研究交流心得。留言為公開顯示，請勿填寫個人隱私資訊或公司機密。
        </p>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#E2E8F0] bg-white hover:bg-slate-50 text-xs font-medium text-[#475569] cursor-pointer"
          @click="loadMessages"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': isLoading }" aria-hidden="true" />
          <span>重新整理</span>
        </button>

        <button
          v-if="adminDeleteEnabled"
          type="button"
          data-testid="toggle-admin-panel-btn"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-medium cursor-pointer"
          :class="
            showAdminPanel
              ? 'border-[#0F766E] bg-teal-50 text-[#0F766E]'
              : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-slate-50'
          "
          @click="showAdminPanel = !showAdminPanel"
        >
          <Shield class="h-3.5 w-3.5" aria-hidden="true" />
          <span>管理員模式</span>
        </button>
      </div>
    </section>

    <!-- D1 Unconfigured Notice -->
    <section
      v-if="!isLoading && !loadError && storageMode === 'unconfigured'"
      data-testid="guestbook-unconfigured-notice"
      class="bg-amber-50 border border-amber-200 rounded-lg p-4 flex items-start gap-3 text-xs text-[#92400E]"
    >
      <Database class="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
      <div class="space-y-1">
        <div class="font-semibold">後端尚未綁定 Cloudflare D1 資料庫（GUESTBOOK_DB）</div>
        <p class="leading-relaxed">
          公開留言板 API 與前端介面已就緒；待站主於 Cloudflare 建立 D1 資料庫、執行
          <code class="px-1 py-0.5 rounded bg-amber-100 font-mono">0001_create_guestbook.sql</code>
          並綁定至 Worker 後，即可開放所有訪客跨裝置公開留言。
        </p>
      </div>
    </section>

    <!-- Admin Panel -->
    <section
      v-if="showAdminPanel && adminDeleteEnabled"
      data-testid="guestbook-admin-panel"
      class="bg-slate-900 text-slate-100 rounded-lg p-4 space-y-3"
    >
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2 text-xs font-semibold text-teal-300">
          <KeyRound class="h-4 w-4" aria-hidden="true" />
          <span>管理員刪除驗證（金鑰僅暫存於本頁記憶體，重整即清除）</span>
        </div>
        <input
          v-model="adminKeyInput"
          type="password"
          autocomplete="off"
          data-testid="guestbook-admin-key-input"
          placeholder="輸入 GUESTBOOK_ADMIN_KEY 以啟用留言刪除"
          class="w-80 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-white placeholder:text-slate-400 focus:border-teal-400 focus:outline-none"
        />
      </div>
      <p v-if="adminFeedback" class="text-xs text-teal-300">{{ adminFeedback }}</p>
      <p v-if="adminError" data-testid="guestbook-admin-error" class="text-xs text-red-300">
        {{ adminError }}
      </p>
    </section>

    <div class="grid grid-cols-[360px_minmax(0,1fr)] gap-5 items-start">
      <!-- Left: Create Message Form -->
      <section class="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
        <div>
          <h3 class="text-sm font-semibold text-[#1E293B]">發表公開留言</h3>
          <p class="text-[11px] text-[#64748B] mt-1">
            無須登入即可留言交流，所有留言將即時公開顯示於右側列表。
          </p>
        </div>

        <form class="space-y-3.5" data-testid="guestbook-form" @submit.prevent="handleSubmitMessage">
          <div class="space-y-1">
            <label for="gb-author" class="block text-xs font-medium text-[#334155]">
              暱稱／稱呼 <span class="text-[#DC2626]">*</span>
            </label>
            <input
              id="gb-author"
              v-model="authorName"
              type="text"
              maxlength="30"
              required
              data-testid="guestbook-author-input"
              placeholder="例如：陳工程師、職安同學"
              class="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-xs text-[#1E293B] focus:border-[#0F766E] focus:outline-none"
            />
          </div>

          <div class="space-y-1">
            <label for="gb-affiliation" class="block text-xs font-medium text-[#334155]">
              單位／領域身分（選填）
            </label>
            <input
              id="gb-affiliation"
              v-model="affiliation"
              type="text"
              maxlength="40"
              data-testid="guestbook-affiliation-input"
              placeholder="例如：半導體廠務、職安系、訪客"
              class="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-xs text-[#1E293B] focus:border-[#0F766E] focus:outline-none"
            />
          </div>

          <div class="space-y-1">
            <label for="gb-category" class="block text-xs font-medium text-[#334155]">留言分類</label>
            <select
              id="gb-category"
              v-model="category"
              data-testid="guestbook-category-select"
              class="w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#1E293B] focus:border-[#0F766E] focus:outline-none"
            >
              <option v-for="cat in categories" :key="cat" :value="cat">{{ cat }}</option>
            </select>
          </div>

          <!-- Hidden Honeypot Field -->
          <div class="hidden" aria-hidden="true">
            <label for="gb-website">Website</label>
            <input id="gb-website" v-model="websiteHoneypot" type="text" tabindex="-1" autocomplete="off" />
          </div>

          <div class="space-y-1">
            <div class="flex items-center justify-between">
              <label for="gb-content" class="block text-xs font-medium text-[#334155]">
                留言內容 <span class="text-[#DC2626]">*</span>
              </label>
              <span class="text-[11px] text-[#64748B]">{{ content.trim().length }} / 500</span>
            </div>
            <textarea
              id="gb-content"
              v-model="content"
              rows="5"
              maxlength="500"
              required
              data-testid="guestbook-content-input"
              placeholder="歡迎留下使用建議、想補充的法規或職安交流想法（3 至 500 字）..."
              class="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-xs text-[#1E293B] focus:border-[#0F766E] focus:outline-none resize-y"
            />
          </div>

          <div
            v-if="submitSuccess"
            data-testid="guestbook-submit-success"
            class="flex items-center gap-2 text-xs text-[#16A34A] bg-green-50 border border-green-200 rounded px-3 py-2"
          >
            <CheckCircle2 class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{{ submitSuccess }}</span>
          </div>

          <div
            v-if="submitError"
            data-testid="guestbook-submit-error"
            class="flex items-start gap-2 text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded px-3 py-2"
          >
            <AlertCircle class="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{{ submitError }}</span>
          </div>

          <button
            type="submit"
            :disabled="!canSubmit"
            data-testid="guestbook-submit-btn"
            class="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-md text-xs font-medium transition-colors"
            :class="
              canSubmit
                ? 'bg-[#0F766E] text-white hover:bg-[#0D655E] cursor-pointer'
                : 'bg-slate-200 text-slate-500 cursor-not-allowed'
            "
          >
            <Loader2 v-if="isSubmitting" class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <Send v-else class="h-3.5 w-3.5" aria-hidden="true" />
            <span>{{ isSubmitting ? '發布中...' : '送出公開留言' }}</span>
          </button>
        </form>
      </section>

      <!-- Right: Public Message List -->
      <section class="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
          <div class="flex items-center gap-2">
            <h3 class="text-sm font-semibold text-[#1E293B]">最新公開留言</h3>
            <span class="text-xs px-2 py-0.5 rounded bg-slate-100 text-[#475569]">
              共 {{ messages.length }} 則
            </span>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <button
              v-for="cat in (['全部', ...categories] as const)"
              :key="cat"
              type="button"
              class="px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer"
              :class="
                selectedCategoryFilter === cat
                  ? 'bg-[#0F766E] text-white'
                  : 'bg-slate-100 text-[#475569] hover:bg-slate-200'
              "
              @click="handleFilterChange(cat)"
            >
              {{ cat }}
            </button>
          </div>
        </div>

        <div
          v-if="isLoading"
          class="py-10 flex items-center justify-center gap-2 text-xs text-[#64748B]"
        >
          <Loader2 class="h-4 w-4 animate-spin text-[#0F766E]" aria-hidden="true" />
          <span>正在讀取公開留言...</span>
        </div>

        <div
          v-else-if="loadError"
          data-testid="guestbook-load-error"
          class="bg-red-50 border border-red-200 rounded-md p-4 flex items-start gap-2 text-xs text-[#DC2626]"
        >
          <AlertCircle class="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{{ loadError }}</span>
        </div>

        <ul
          v-else-if="messages.length > 0"
          class="space-y-3"
          data-testid="guestbook-message-list"
        >
          <li
            v-for="msg in messages"
            :key="msg.id"
            class="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]/60 p-4 space-y-2"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-sm font-semibold text-[#1E293B]">{{ msg.authorName }}</span>
                <span
                  v-if="msg.affiliation"
                  class="text-[11px] px-2 py-0.5 rounded bg-slate-200/80 text-[#475569]"
                >
                  {{ msg.affiliation }}
                </span>
                <span class="text-[11px] px-2 py-0.5 rounded bg-teal-50 text-[#0F766E] border border-teal-200 font-medium">
                  {{ msg.category }}
                </span>
              </div>

              <div class="flex items-center gap-2">
                <span class="text-[11px] font-mono text-[#64748B]">
                  {{ formatDateTime(msg.createdAt) }}
                </span>
                <button
                  v-if="showAdminPanel && adminDeleteEnabled"
                  type="button"
                  :disabled="deletingId === msg.id"
                  :data-testid="`delete-guestbook-${msg.id}`"
                  class="inline-flex items-center gap-1 px-2 py-1 rounded border border-red-200 bg-red-50 text-[#DC2626] hover:bg-red-100 text-[11px] font-medium cursor-pointer"
                  @click="handleAdminDelete(msg.id)"
                >
                  <Trash2 class="h-3 w-3" aria-hidden="true" />
                  <span>{{ deletingId === msg.id ? '刪除中' : '刪除' }}</span>
                </button>
              </div>
            </div>

            <p class="text-sm text-[#334155] whitespace-pre-wrap leading-relaxed">
              {{ msg.content }}
            </p>
          </li>
        </ul>

        <div
          v-else
          data-testid="guestbook-empty-state"
          class="py-12 border border-dashed border-[#CBD5E1] rounded-md text-center space-y-1.5"
        >
          <div class="text-sm font-medium text-[#475569]">目前尚無公開留言</div>
          <p class="text-xs text-[#64748B]">
            {{
              storageMode === 'd1'
                ? '歡迎成為第一位留言交流的訪客！'
                : '待後端完成 Cloudflare D1 綁定後即可接收公開留言。'
            }}
          </p>
        </div>
      </section>
    </div>
  </div>
</template>
