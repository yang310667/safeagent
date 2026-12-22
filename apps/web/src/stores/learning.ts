import { ref } from 'vue';
import { defineStore } from 'pinia';
import type {
  LearningLogEntry,
  LearningPlanResponse,
  StudyGuideDocument,
} from '@safeagent/shared';
import { repairStudyGuideMermaidDiagrams } from '@safeagent/shared';

const LOGS_STORAGE_KEY = 'safeagent.learningLogs.v2';
const PLAN_STORAGE_KEY = 'safeagent.learningPlan.v2';
const CHECKS_STORAGE_KEY = 'safeagent.learningPlanChecks.v2';
const GUIDES_STORAGE_KEY = 'safeagent.studyGuides.v2';

const LEGACY_KEYS = [
  'safeagent.learningLogs.v1',
  'safeagent.learningPlan.v1',
  'safeagent.learningPlanChecks.v1',
  'safeagent.studyGuides.v1',
];

function clearLegacyKeys(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    LEGACY_KEYS.forEach((key) => localStorage.removeItem(key));
  } catch {
    // Ignore storage access errors cleanly.
  }
}

function loadJson<T>(key: string, fallback: T): T {
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key: string, value: unknown): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

export const useLearningStore = defineStore('learning', () => {
  clearLegacyKeys();
  const logs = ref<LearningLogEntry[]>(loadJson<LearningLogEntry[]>(LOGS_STORAGE_KEY, []));
  const latestPlan = ref<LearningPlanResponse | null>(
    loadJson<LearningPlanResponse | null>(PLAN_STORAGE_KEY, null),
  );
  const completedWeekLabels = ref<string[]>(loadJson<string[]>(CHECKS_STORAGE_KEY, []));
  const studyGuides = ref<StudyGuideDocument[]>(
    loadJson<StudyGuideDocument[]>(GUIDES_STORAGE_KEY, []).map((guide) =>
      repairStudyGuideMermaidDiagrams(guide),
    ),
  );

  function addLog(entry: LearningLogEntry): void {
    logs.value = [entry, ...logs.value];
    saveJson(LOGS_STORAGE_KEY, logs.value);
  }

  function removeLog(id: string): void {
    logs.value = logs.value.filter((item) => item.id !== id);
    saveJson(LOGS_STORAGE_KEY, logs.value);
  }

  function addStudyGuide(guide: StudyGuideDocument): void {
    const normalizedGuide = repairStudyGuideMermaidDiagrams(guide);
    studyGuides.value = [normalizedGuide, ...studyGuides.value];
    saveJson(GUIDES_STORAGE_KEY, studyGuides.value);
  }

  function renameStudyGuide(id: string, title: string): void {
    const trimmed = title.trim();
    if (!trimmed) return;
    studyGuides.value = studyGuides.value.map((item) =>
      item.id === id ? { ...item, title: trimmed } : item,
    );
    saveJson(GUIDES_STORAGE_KEY, studyGuides.value);
  }

  function removeStudyGuide(id: string): void {
    studyGuides.value = studyGuides.value.filter((item) => item.id !== id);
    saveJson(GUIDES_STORAGE_KEY, studyGuides.value);
  }

  function setLatestPlan(plan: LearningPlanResponse | null): void {
    latestPlan.value = plan;
    completedWeekLabels.value = [];
    saveJson(PLAN_STORAGE_KEY, plan);
    saveJson(CHECKS_STORAGE_KEY, []);
  }

  function toggleWeekDone(weekLabel: string): void {
    if (completedWeekLabels.value.includes(weekLabel)) {
      completedWeekLabels.value = completedWeekLabels.value.filter((w) => w !== weekLabel);
    } else {
      completedWeekLabels.value = [...completedWeekLabels.value, weekLabel];
    }
    saveJson(CHECKS_STORAGE_KEY, completedWeekLabels.value);
  }

  function clearAllLearningState(): void {
    logs.value = [];
    latestPlan.value = null;
    completedWeekLabels.value = [];
    studyGuides.value = [];
    if (typeof localStorage !== 'undefined') {
      try {
        [LOGS_STORAGE_KEY, PLAN_STORAGE_KEY, CHECKS_STORAGE_KEY, GUIDES_STORAGE_KEY, ...LEGACY_KEYS].forEach(
          (key) => localStorage.removeItem(key),
        );
      } catch {
        // Ignore storage access errors cleanly.
      }
    }
  }

  return {
    logs,
    latestPlan,
    completedWeekLabels,
    studyGuides,
    addLog,
    removeLog,
    addStudyGuide,
    renameStudyGuide,
    removeStudyGuide,
    setLatestPlan,
    toggleWeekDone,
    clearAllLearningState,
  };
});
