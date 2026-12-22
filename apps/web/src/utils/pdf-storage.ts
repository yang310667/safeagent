import type { WorkspacePdfReference } from '@safeagent/shared';

const DB_NAME = 'safeagent-workspace-db';
const DB_VERSION = 1;
const STORE_NAME = 'referencePdfs';
const FALLBACK_STORAGE_KEY = 'safeagent.workspacePdfs.fallback.v1';

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('無法開啟本機 IndexedDB'));
  });
}

function loadFallback(): WorkspacePdfReference[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(FALLBACK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as WorkspacePdfReference[]) : [];
  } catch {
    return [];
  }
}

function saveFallback(items: WorkspacePdfReference[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

export async function loadStoredReferencePdfs(): Promise<WorkspacePdfReference[]> {
  if (!hasIndexedDb()) {
    return loadFallback();
  }
  try {
    const db = await openDatabase();
    return await new Promise<WorkspacePdfReference[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? (req.result as WorkspacePdfReference[]) : [];
        list.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
        resolve(list);
      };
      req.onerror = () => reject(req.error ?? new Error('讀取 PDF 參考資料失敗'));
      tx.oncomplete = () => db.close();
    });
  } catch {
    return loadFallback();
  }
}

export async function saveStoredReferencePdf(doc: WorkspacePdfReference): Promise<void> {
  if (!hasIndexedDb()) {
    const list = loadFallback().filter((item) => item.id !== doc.id);
    saveFallback([doc, ...list]);
    return;
  }
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(doc);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('儲存 PDF 參考資料失敗'));
      };
    });
  } catch {
    const list = loadFallback().filter((item) => item.id !== doc.id);
    saveFallback([doc, ...list]);
  }
}

export async function deleteStoredReferencePdf(id: string): Promise<void> {
  if (!hasIndexedDb()) {
    saveFallback(loadFallback().filter((item) => item.id !== id));
    return;
  }
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('刪除 PDF 參考資料失敗'));
      };
    });
  } catch {
    saveFallback(loadFallback().filter((item) => item.id !== id));
  }
}

export async function clearStoredReferencePdfs(): Promise<void> {
  if (!hasIndexedDb()) {
    saveFallback([]);
    return;
  }
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('清除 PDF 參考資料失敗'));
      };
    });
  } catch {
    saveFallback([]);
  }
}
