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


function safeFileName(name: string) {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'untitled';
}

async function writeNativeFile(folder: string, name: string, blob: Blob) {
  const { isTauri } = await import('@tauri-apps/api/core');
  if (isTauri()) {
    const { mkdir, writeFile } = await import('@tauri-apps/plugin-fs');
    const { BaseDirectory } = await import('@tauri-apps/api/path');
    await mkdir(folder, { baseDir: BaseDirectory.AppLocalData, recursive: true }).catch(() => undefined);
    await writeFile(`${folder}/${safeFileName(name)}`, new Uint8Array(await blob.arrayBuffer()), {
      baseDir: BaseDirectory.AppLocalData,
    });
    return;
  }

  const { Capacitor } = await import('@capacitor/core');
  if (Capacitor.isNativePlatform()) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const path = `${folder}/${safeFileName(name)}`;
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    await Filesystem.mkdir({ path: folder, directory: Directory.Data, recursive: true }).catch(() => undefined);
    await Filesystem.writeFile({ path, data: base64, directory: Directory.Data, recursive: true });
  }
}

async function initializeNativeFolders() {
  const { isTauri } = await import('@tauri-apps/api/core');
  if (isTauri()) {
    const { mkdir } = await import('@tauri-apps/plugin-fs');
    const { BaseDirectory } = await import('@tauri-apps/api/path');
    for (const folder of FOLDERS) {
      await mkdir(folder, { baseDir: BaseDirectory.AppLocalData, recursive: true }).catch(() => undefined);
    }
    return;
  }
  const { Capacitor } = await import('@capacitor/core');
  if (Capacitor.isNativePlatform()) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    for (const folder of FOLDERS) {
      await Filesystem.mkdir({ path: folder, directory: Directory.Data, recursive: true }).catch(() => undefined);
    }
  }
}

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
  await initializeNativeFolders().catch(() => undefined);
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
  try {
    const projectFolder = `Projects/${safeFileName(project.name)}_${project.id}`;
    const metadata = {
      id: project.id,
      name: project.name,
      tempo: project.tempo,
      notes: project.notes,
      savedAt: project.savedAt,
      tracks: (project.tracks as any[]).map(track => ({
        ...track,
        clips: (track.clips as any[]).map(({ audio, ...clip }) => clip),
      })),
    };
    await writeNativeFile(projectFolder, 'project.json', new Blob([JSON.stringify(metadata, null, 2)], { type: 'application/json' }));
    for (const track of project.tracks as any[]) {
      for (const clip of track.clips as any[]) {
        if (clip.audio instanceof Blob) {
          await writeNativeFile(projectFolder, `${safeFileName(track.name)}_${safeFileName(clip.name)}.wav`, clip.audio);
        }
      }
    }
  } catch {
    // IndexedDB remains the reliable cross-browser fallback if native file access is unavailable.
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
  try {
    await writeNativeFile(asset.folder, asset.name, asset.blob);
  } catch {
    // Keep the asset in IndexedDB when the host does not expose a native filesystem.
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
