<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue';

const props = defineProps<{
  code: string;
  title?: string;
  caption?: string;
}>();

const svgContainerRef = ref<HTMLDivElement | null>(null);
const hasRenderedSvg = ref(false);
const renderFailed = ref(false);
const showRawSource = ref(false);

function supportsSvgMeasurement(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const svgText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    return typeof (svgText as SVGTextElement).getBBox === 'function';
  } catch {
    return false;
  }
}

async function renderDiagram(): Promise<void> {
  const cleanCode = props.code.trim();
  if (!cleanCode) {
    hasRenderedSvg.value = false;
    svgContainerRef.value?.replaceChildren();
    return;
  }

  if (!supportsSvgMeasurement() || typeof DOMParser === 'undefined') {
    renderFailed.value = true;
    hasRenderedSvg.value = false;
    return;
  }

  try {
    renderFailed.value = false;
    const mermaidModule = await import('mermaid');
    const mermaid = mermaidModule.default;
    mermaid.initialize({
      startOnLoad: false,
      theme: 'neutral',
      securityLevel: 'strict',
      flowchart: { useMaxWidth: true, htmlLabels: true },
    });
    const renderId = `mmd-${Math.random().toString(36).slice(2, 10)}`;
    const result = await mermaid.render(renderId, cleanCode);
    const parsedDoc = new DOMParser().parseFromString(result.svg, 'image/svg+xml');
    if (parsedDoc.getElementsByTagName('parsererror').length > 0) {
      throw new Error('Invalid Mermaid SVG output');
    }
    hasRenderedSvg.value = true;
    await nextTick();
    if (svgContainerRef.value) {
      svgContainerRef.value.replaceChildren(document.importNode(parsedDoc.documentElement, true));
    }
  } catch {
    renderFailed.value = true;
    hasRenderedSvg.value = false;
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
      v-show="hasRenderedSvg && !showRawSource"
      ref="svgContainerRef"
      class="overflow-x-auto flex justify-center py-2 [&_svg]:max-w-full [&_svg]:h-auto"
    />

    <pre
      v-if="showRawSource || renderFailed"
      data-testid="mermaid-raw-fallback"
      class="text-[11px] font-mono text-[#334155] bg-[#F8FAFC] border border-[#E2E8F0] rounded p-3 overflow-x-auto whitespace-pre-wrap leading-relaxed"
    >{{ code }}</pre>
  </div>
</template>
