import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type {
  AgentStructuredAnalysis,
  AgentToolTraceItem,
  HybridAnalysisBreakdown,
  ReferenceSourceItem,
  WorkspacePdfReference,
  WorkspacePdfReferencePayload,
} from '@safeagent/shared';
import {
  clearStoredReferencePdfs,
  deleteStoredReferencePdf,
  loadStoredReferencePdfs,
  saveStoredReferencePdf,
} from '@/utils/pdf-storage';

export interface WorkspaceConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  model?: string;
  createdAt?: string;
}

export interface WorkspaceSessionRecord {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  conversationId: string | null;
  messages: WorkspaceConversationMessage[];
  analysis: AgentStructuredAnalysis | null;
  hybridBreakdown?: HybridAnalysisBreakdown | null;
  toolTraces: AgentToolTraceItem[];
  referenceSources: ReferenceSourceItem[];
}

const SESSIONS_STORAGE_KEY = 'safeagent.workspaceSessions.v1';
const MAX_SAVED_SESSIONS = 25;
export const MAX_REFERENCE_PDFS = 5;

function loadStoredSessions(): WorkspaceSessionRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as WorkspaceSessionRecord[]) : [];
  } catch {
    return [];
  }
}

function saveStoredSessions(items: WorkspaceSessionRecord[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_SAVED_SESSIONS)));
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

function deriveSessionTitle(messages: WorkspaceConversationMessage[]): string {
  const firstUser = messages.find((m) => m.role === 'user');
  if (!firstUser) return '未命名對話';
  const compact = firstUser.content.replace(/\s+/g, ' ').trim();
  return compact.length > 26 ? `${compact.slice(0, 26)}…` : compact;
}

export const useWorkspaceStore = defineStore('workspace', () => {
  const sessions = ref<WorkspaceSessionRecord[]>(loadStoredSessions());
  const activeSessionId = ref<string | null>(null);

  const referencePdfs = ref<WorkspacePdfReference[]>([]);
  const pdfsLoaded = ref(false);
  let initPdfPromise: Promise<void> | null = null;

  const activeSession = computed<WorkspaceSessionRecord | null>(() => {
    if (!activeSessionId.value) return null;
    return sessions.value.find((s) => s.id === activeSessionId.value) ?? null;
  });

  const enabledPdfPayloads = computed<WorkspacePdfReferencePayload[]>(() =>
    referencePdfs.value
      .filter((doc) => doc.enabled)
      .map((doc) => ({
        id: doc.id,
        fileName: doc.fileName,
        pageCount: doc.pageCount,
        chunks: doc.chunks,
      })),
  );

  async function initReferencePdfs(): Promise<void> {
    if (pdfsLoaded.value) return;
    if (!initPdfPromise) {
      initPdfPromise = loadStoredReferencePdfs()
        .then((stored) => {
          const existingIds = new Set(referencePdfs.value.map((item) => item.id));
          const merged = [
            ...referencePdfs.value,
            ...stored.filter((item) => !existingIds.has(item.id)),
          ];
          referencePdfs.value = merged;
          pdfsLoaded.value = true;
        })
        .finally(() => {
          initPdfPromise = null;
        });
    }
    await initPdfPromise;
  }

  async function addReferencePdf(doc: WorkspacePdfReference): Promise<void> {
    await initReferencePdfs();
    if (referencePdfs.value.length >= MAX_REFERENCE_PDFS) {
      throw new Error(`最多同時掛載 ${MAX_REFERENCE_PDFS} 份參考 PDF，請先移除不需要的檔案。`);
    }
    referencePdfs.value = [doc, ...referencePdfs.value.filter((item) => item.id !== doc.id)];
    await saveStoredReferencePdf(doc);
  }

  async function toggleReferencePdf(id: string): Promise<void> {
    const target = referencePdfs.value.find((item) => item.id === id);
    if (!target) return;
    const updated: WorkspacePdfReference = { ...target, enabled: !target.enabled };
    referencePdfs.value = referencePdfs.value.map((item) => (item.id === id ? updated : item));
    await saveStoredReferencePdf(updated);
  }

  async function removeReferencePdf(id: string): Promise<void> {
    referencePdfs.value = referencePdfs.value.filter((item) => item.id !== id);
    await deleteStoredReferencePdf(id);
  }

  async function clearAllReferencePdfs(): Promise<void> {
    referencePdfs.value = [];
    await clearStoredReferencePdfs();
  }

  function saveCurrentSession(snapshot: {
    sessionId: string | null;
    conversationId: string | null;
    messages: WorkspaceConversationMessage[];
    analysis: AgentStructuredAnalysis | null;
    hybridBreakdown?: HybridAnalysisBreakdown | null;
    toolTraces: AgentToolTraceItem[];
    referenceSources: ReferenceSourceItem[];
  }): string {
    const now = new Date().toISOString();
    const existing = snapshot.sessionId
      ? sessions.value.find((s) => s.id === snapshot.sessionId)
      : null;

    const id = existing?.id ?? `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const record: WorkspaceSessionRecord = {
      id,
      title: existing?.title || deriveSessionTitle(snapshot.messages),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      conversationId: snapshot.conversationId,
      messages: snapshot.messages.map((m) => ({ ...m })),
      analysis: snapshot.analysis ? JSON.parse(JSON.stringify(snapshot.analysis)) : null,
      hybridBreakdown: snapshot.hybridBreakdown
        ? JSON.parse(JSON.stringify(snapshot.hybridBreakdown))
        : null,
      toolTraces: snapshot.toolTraces.map((t) => ({ ...t })),
      referenceSources: snapshot.referenceSources.map((s) => ({ ...s })),
    };

    const next = [record, ...sessions.value.filter((s) => s.id !== id)].slice(0, MAX_SAVED_SESSIONS);
    sessions.value = next;
    activeSessionId.value = id;
    saveStoredSessions(next);
    return id;
  }

  function selectSession(id: string | null): WorkspaceSessionRecord | null {
    activeSessionId.value = id;
    if (!id) return null;
    return sessions.value.find((s) => s.id === id) ?? null;
  }

  function deleteSession(id: string): void {
    sessions.value = sessions.value.filter((s) => s.id !== id);
    if (activeSessionId.value === id) {
      activeSessionId.value = null;
    }
    saveStoredSessions(sessions.value);
  }

  function clearAllSessions(): void {
    sessions.value = [];
    activeSessionId.value = null;
    saveStoredSessions([]);
  }

  return {
    sessions,
    activeSessionId,
    activeSession,
    referencePdfs,
    enabledPdfPayloads,
    pdfsLoaded,
    initReferencePdfs,
    addReferencePdf,
    toggleReferencePdf,
    removeReferencePdf,
    clearAllReferencePdfs,
    saveCurrentSession,
    selectSession,
    deleteSession,
    clearAllSessions,
  };
});
