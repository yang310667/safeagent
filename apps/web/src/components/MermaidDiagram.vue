<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { normalizeMermaidCode } from '@safeagent/shared';

const props = defineProps<{
  code: string;
  title?: string;
  caption?: string;
}>();

const svgContainerRef = ref<HTMLDivElement | null>(null);
const hasRenderedSvg = ref(false);
const renderFailed = ref(false);
const parseErrorDetail = ref<string | null>(null);
const showRawSource = ref(false);
let renderRunSeq = 0;

const normalizedCode = computed(() => normalizeMermaidCode(props.code));

let mermaidInitialized = false;
let mermaidTaskQueue: Promise<void> = Promise.resolve();

function enqueueMermaidTask<T>(task: () => Promise<T>): Promise<T> {
  const next = mermaidTaskQueue.then(task, task);
  mermaidTaskQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function supportsSvgMeasurement(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const svgText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    return typeof (svgText as SVGTextElement).getBBox === 'function';
  } catch {
    return false;
  }
}

function formatMermaidError(err: unknown): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  if (typeof err === 'string' && err.trim()) {
    return err.trim();
  }
  return 'Mermaid 語法解析或 SVG 繪製失敗';
}

async function renderDiagram(): Promise<void> {
  const currentRun = ++renderRunSeq;
  const codeToRender = normalizedCode.value.trim();
  parseErrorDetail.value = null;

  if (!codeToRender) {
    hasRenderedSvg.value = false;
    renderFailed.value = Boolean(props.code.trim());
    if (props.code.trim()) {
      parseErrorDetail.value = 'Mermaid 圖表內容為空或無法辨識有效節點語法。';
    }
    svgContainerRef.value?.replaceChildren();
    return;
  }

  try {
    renderFailed.value = false;
    const result = await enqueueMermaidTask(async () => {
      const mermaidModule = await import('mermaid');
      const mermaid = mermaidModule.default;
      if (!mermaidInitialized) {
        mermaid.initialize({
          startOnLoad: false,
          theme: 'neutral',
          securityLevel: 'strict',
          suppressErrorRendering: true,
          flowchart: { useMaxWidth: true, htmlLabels: true },
        });
        mermaidInitialized = true;
      }

      // Step 1: Validate syntax strictly via mermaid.parse() BEFORE calling render()
      await mermaid.parse(codeToRender);

      // Step 2: Skip DOM SVG layout in non-SVG test runtimes cleanly
      if (!supportsSvgMeasurement() || typeof DOMParser === 'undefined') {
        return null;
      }

      const renderId = `mmd-${Math.random().toString(36).slice(2, 10)}`;
      return mermaid.render(renderId, codeToRender);
    });

    if (currentRun !== renderRunSeq) return;

    if (!result) {
      hasRenderedSvg.value = false;
      renderFailed.value = true;
      svgContainerRef.value?.replaceChildren();
      return;
    }

    const parsedDoc = new DOMParser().parseFromString(result.svg, 'image/svg+xml');
    if (parsedDoc.getElementsByTagName('parsererror').length > 0) {
      throw new Error('Invalid Mermaid SVG output');
    }

    hasRenderedSvg.value = true;
    await nextTick();
    if (currentRun === renderRunSeq && svgContainerRef.value) {
      svgContainerRef.value.replaceChildren(document.importNode(parsedDoc.documentElement, true));
    }
  } catch (err) {
    if (currentRun !== renderRunSeq) return;
    renderFailed.value = true;
    hasRenderedSvg.value = false;
    parseErrorDetail.value = formatMermaidError(err);
    svgContainerRef.value?.replaceChildren();
  }
}

watch(
  () => props.code,
  () => {
    void renderDiagram();
  },
);

onMounted(() => {
  void renderDiagram();
});
</script>

<template>
  <div
    data-testid="mermaid-diagram-card"
    class="rounded-md border border-[#E2E8F0] bg-white p-4 space-y-2.5"
  >
    <div v-if="title || code" class="flex items-center justify-between gap-2">
      <h5 v-if="title" class="text-xs font-semibold text-[#1E293B]">{{ title }}</h5>
      <button
        type="button"
        class="text-[11px] text-[#64748B] hover:text-[#0F766E] cursor-pointer"
        @click="showRawSource = !showRawSource"
      >
        {{ showRawSource ? '隱藏圖表語法' : '檢視圖表結構' }}
      </button>
    </div>

    <p v-if="caption" class="text-[11px] text-[#64748B]">{{ caption }}</p>

    <div
      v-if="parseErrorDetail"
      data-testid="mermaid-error-banner"
      role="alert"
      class="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-800 space-y-1"
    >
      <div class="font-semibold">Mermaid 圖表語法解析錯誤（已隔離此圖表，不影響其餘教材內容）</div>
      <div class="font-mono text-[10px] break-all">{{ parseErrorDetail }}</div>
    </div>

    <div
      v-show="hasRenderedSvg && !showRawSource"
      ref="svgContainerRef"
      class="overflow-x-auto flex justify-center py-2 [&_svg]:max-w-full [&_svg]:h-auto"
    />

    <pre
      v-if="showRawSource || renderFailed"
      data-testid="mermaid-raw-fallback"
      class="text-[11px] font-mono text-[#334155] bg-[#F8FAFC] border border-[#E2E8F0] rounded p-3 overflow-x-auto whitespace-pre-wrap leading-relaxed"
    >{{ normalizedCode || code }}</pre>
  </div>
</template>
