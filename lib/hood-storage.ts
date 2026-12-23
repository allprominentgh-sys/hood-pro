export type HoodFolder =
  | 'Projects'
  | 'Recordings'
  | 'Live Recordings'
  | 'Audio Imports'
  | 'Exports'
  | 'MIDI'
  | 'Drum Kits'
  | 'Samples'
  | 'Backups';

export type HoodAsset = {
  id: string;
  folder: HoodFolder;
  name: string;
  blob: Blob;
  createdAt: number;
  projectName?: string;
};

export type HoodProject = {
  id: string;
  name: string;
  tempo: number;
  notes: unknown[];
  tracks: unknown[];
  savedAt: number;
};

const DB_NAME = 'hood-pro-library';
const DB_VERSION = 1;
const FOLDERS: HoodFolder[] = [
  'Projects',
  'Recordings',
  'Live Recordings',
  'Audio Imports',
  'Exports',
  'MIDI',
  'Drum Kits',
  'Samples',
  'Backups',
];

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Persistent local storage is not available in this environment.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('folders')) {
        db.createObjectStore('folders', { keyPath: 'name' });
      }
      if (!db.objectStoreNames.contains('projects')) {
        db.createObjectStore('projects', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('assets')) {
        const assets = db.createObjectStore('assets', { keyPath: 'id' });
        assets.createIndex('folder', 'folder', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open HOOD PRO storage.'));
  });
}

export async function initializeHoodLibrary() {
  const db = await openDatabase();
  try {
    const tx = db.transaction('folders', 'readwrite');
    const store = tx.objectStore('folders');
    FOLDERS.forEach(name => store.put({ name, createdAt: Date.now() }));
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function saveHoodProject(project: HoodProject) {
  const db = await openDatabase();
  try {
    const tx = db.transaction('projects', 'readwrite');
    tx.objectStore('projects').put(project);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function listHoodProjects(): Promise<HoodProject[]> {
  const db = await openDatabase();
  try {
    const tx = db.transaction('projects', 'readonly');
    const result = await new Promise<HoodProject[]>((resolve, reject) => {
      const request = tx.objectStore('projects').getAll();
      request.onsuccess = () => resolve((request.result as HoodProject[]).sort((a, b) => b.savedAt - a.savedAt));
      request.onerror = () => reject(request.error);
    });
    return result;
  } finally {
    db.close();
  }
}

export async function loadHoodProject(id: string): Promise<HoodProject | undefined> {
  const db = await openDatabase();
  try {
    const tx = db.transaction('projects', 'readonly');
    return await new Promise<HoodProject | undefined>((resolve, reject) => {
      const request = tx.objectStore('projects').get(id);
      request.onsuccess = () => resolve(request.result as HoodProject | undefined);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export async function deleteHoodProject(id: string) {
  const db = await openDatabase();
  try {
    const tx = db.transaction('projects', 'readwrite');
    tx.objectStore('projects').delete(id);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function saveHoodAsset(asset: HoodAsset) {
  const db = await openDatabase();
  try {
    const tx = db.transaction('assets', 'readwrite');
    tx.objectStore('assets').put(asset);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function listHoodAssets() {
  const db = await openDatabase();
  try {
    const tx = db.transaction('assets', 'readonly');
    return await new Promise<HoodAsset[]>((resolve, reject) => {
      const request = tx.objectStore('assets').getAll();
      request.onsuccess = () => resolve((request.result as HoodAsset[]).sort((a, b) => b.createdAt - a.createdAt));
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}
