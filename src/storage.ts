export function readStorage(key: string, storage: Storage = localStorage): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string, storage: Storage = localStorage): boolean {
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function readStorageJson(key: string, storage: Storage = localStorage): unknown {
  const raw = readStorage(key, storage);
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function removeStorage(key: string, storage: Storage = localStorage): void {
  try {
    storage.removeItem(key);
  } catch {
    /* Ignore storage failures. */
  }
}
