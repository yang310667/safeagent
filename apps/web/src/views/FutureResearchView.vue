<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  BellRing,
  Camera,
  CloudSun,
  Compass,
  Database,
  Info,
  Radar,
  Thermometer,
} from 'lucide-vue-next';
import StatusBadge from '@/components/StatusBadge.vue';

const researchModules = [
  {
    id: 'drone',
    title: '無人機自主巡檢',
    desc: '規劃針對廠區頂樓等高處及不易抵達之空氣污染防制設備區域，研究預設航線巡檢流程以降低人工登高暴露風險。',
    icon: Radar,
  },
  {
    id: 'dual-cam',
    title: '熱影像與可見光影像',
    desc: '整合雙光影像資料（紅外線熱像圖與可見光照片），輔助定位設備異常發熱部位與周邊結構環境。',
    icon: Camera,
  },
  {
    id: 'thermal',
    title: '設備異常溫升辨識',
    desc: '針對排氣風車軸承、馬達外殼及電氣接點等關鍵組件，探索以溫升特徵作為早期異常辨識依據。',
    icon: Thermometer,
  },
  {
    id: 'ambient',
    title: '環境干擾補償',
    desc: '考量頂樓戶外環境之日照輻射、風速冷卻效應與環境背景溫度變化，探討輻射校正與干擾補償方法。',
    icon: CloudSun,
  },
  {
    id: 'history',
    title: '設備歷史資料分析',
    desc: '結合過往巡檢溫度紀錄與設備運轉負載資料，建立長期趨勢比較基礎以降低單次誤判機率。',
    icon: Database,
  },
  {
    id: 'alert',
    title: '異常預警與安全管理',
    desc: '將異常溫升警示與維修作業安全評估流程串接，協助現場人員在維修前預先掌握潛在危害。',
    icon: BellRing,
  },
];

const selectedModuleId = ref(researchModules[0]?.id ?? 'drone');
const selectedModule = computed(
  () => researchModules.find((m) => m.id === selectedModuleId.value) ?? researchModules[0],
);
</script>

<template>
  <div class="max-w-7xl mx-auto space-y-6">
    <!-- Concise Research Header -->
    <section class="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-3">
      <div class="flex items-center justify-between gap-4">
        <div class="flex items-center gap-2 text-xs font-semibold text-[#0F766E]">
          <Compass class="h-4 w-4" aria-hidden="true" />
          <span>未來研究構想（Research Concept）</span>
        </div>
        <StatusBadge label="僅為研究構想・未實作模擬器與真實數據" tone="warning" :show-dot="false" />
      </div>

      <h2 class="text-lg font-bold text-[#1E293B] leading-snug">
        廠區頂樓空氣污染防制設備之無人機熱像巡檢與異常溫升預警
      </h2>

      <div class="flex items-center gap-2 text-xs text-[#64748B]">
        <Info class="h-3.5 w-3.5 text-[#0F766E] shrink-0" aria-hidden="true" />
        <span>點選下方任一研究主題卡片即可閱讀詳細構想說明（不含虛構數據或模擬器）。</span>
      </div>
    </section>

    <!-- Topic Cards Selector -->
    <section class="grid grid-cols-3 gap-4">
      <button
        v-for="mod in researchModules"
        :key="mod.id"
        type="button"
        class="text-left rounded-lg border p-4 flex items-center gap-3 transition-colors cursor-pointer"
        :class="
          selectedModuleId === mod.id
            ? 'border-[#0F766E] bg-teal-50/50'
            : 'border-[#E2E8F0] bg-white hover:border-[#0F766E]/60'
        "
        @click="selectedModuleId = mod.id"
      >
        <div class="h-9 w-9 rounded-md bg-teal-50 text-[#0F766E] border border-teal-100 flex items-center justify-center shrink-0">
          <component :is="mod.icon" class="h-4 w-4" aria-hidden="true" />
        </div>
        <div class="min-w-0">
          <h3 class="text-sm font-semibold text-[#1E293B] truncate">{{ mod.title }}</h3>
          <span class="text-[11px] text-[#0F766E]">點擊檢視構想內容</span>
        </div>
      </button>
    </section>

    <!-- Selected Topic Detail -->
    <section
      v-if="selectedModule"
      class="bg-white border border-[#E2E8F0] rounded-lg p-6 flex items-start gap-4"
    >
      <div class="h-10 w-10 rounded-md bg-[#0F766E] text-white flex items-center justify-center shrink-0">
        <component :is="selectedModule.icon" class="h-5 w-5" aria-hidden="true" />
      </div>
      <div class="space-y-1.5">
        <h3 class="text-base font-semibold text-[#1E293B]">{{ selectedModule.title }}</h3>
        <p class="text-sm text-[#475569] leading-relaxed">{{ selectedModule.desc }}</p>
      </div>
    </section>
  </div>
</template>
