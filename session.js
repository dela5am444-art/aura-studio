"use strict";

const StudioSession = (() => {
  let opening;

  function connect() {
    return opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open("aura-studio", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("session");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("El almacenamiento local está ocupado."));
    });
  }

  async function read() {
    const db = await connect();
    const transaction = db.transaction("session", "readonly");
    const store = transaction.objectStore("session");
    const session = store.get("state");
    const imported = store.get("imported");
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve({ state: session.result, imported: imported.result });
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async function write(state, imported) {
    const snapshot = structuredClone(state);
    const db = await connect();
    const transaction = db.transaction("session", "readwrite");
    const store = transaction.objectStore("session");
    store.put(snapshot, "state");
    if (imported) store.put(imported, "imported");
    return new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
    });
  }

  async function lab(key, value) {
    const db = await connect();
    const write = value !== undefined;
    const transaction = db.transaction("session", write ? "readwrite" : "readonly");
    const store = transaction.objectStore("session");
    const request = write ? store.put(value, "lab:" + key) : store.get("lab:" + key);
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  }
  return { read, write, lab };
})();
