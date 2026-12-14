import type { BackupArchive } from '../types/predictor';

const DB_NAME = 'predictor_ai_local_mirror';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';
const LATEST_KEY = 'latest_backup_archive';

export interface LocalMirrorMetadata {
  savedAt: string;
  exportedAt: string;
  checksum: string;
  counts: BackupArchive['counts'];
  approximateBytes: number;
}

export interface StoredLocalMirror {
  key: string;
  meta: LocalMirrorMetadata;
  archive: BackupArchive;
}

function openMirrorDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB is not available in this browser environment.'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open browser IndexedDB mirror.'));
  });
}

export async function saveBrowserLocalMirror(archive: BackupArchive): Promise<LocalMirrorMetadata> {
  const db = await openMirrorDb();
  const approximateBytes = new TextEncoder().encode(JSON.stringify(archive)).length;
  const meta: LocalMirrorMetadata = {
    savedAt: new Date().toISOString(),
    exportedAt: archive.exportedAt,
    checksum: archive.checksum,
    counts: archive.counts,
    approximateBytes,
  };
  const payload: StoredLocalMirror = {
    key: LATEST_KEY,
    meta,
    archive,
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(payload);
    tx.oncomplete = () => {
      db.close();
      resolve(meta);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to write snapshot to browser IndexedDB.'));
    };
  });
}

export async function loadBrowserLocalMirror(): Promise<StoredLocalMirror | null> {
  const db = await openMirrorDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(LATEST_KEY);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as StoredLocalMirror | undefined) ?? null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Failed to read browser IndexedDB mirror.'));
    };
  });
}

export async function clearBrowserLocalMirror(): Promise<void> {
  const db = await openMirrorDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(LATEST_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to clear browser IndexedDB mirror.'));
    };
  });
}
