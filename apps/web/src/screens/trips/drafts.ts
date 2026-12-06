const database = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("crusherdesk-trip-drafts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export async function tripDraft(key: string, operation: "read" | "remove" | object): Promise<unknown> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("drafts", operation === "read" ? "readonly" : "readwrite");
    const store = tx.objectStore("drafts");
    const request =
      operation === "read"
        ? store.get(key)
        : operation === "remove"
          ? store.delete(key)
          : store.put(operation, key);
    tx.oncomplete = () => {
      db.close();
      resolve(request.result);
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
  });
}
