import { ITERATIONS, deriveKey, isSealed, newSalt, seal, unsealWithCode } from "./vault.js";

const DB_NAME = "yogakarte";
const STORE = "state";

let session = null;
let sealedMode = false;
let queue = Promise.resolve();

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readRecord() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, "readonly").objectStore(STORE).get("db");
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

async function writeRecord(value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    if (value == null) tx.objectStore(STORE).delete("db");
    else tx.objectStore(STORE).put(value, "db");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadRecord() {
  const record = await readRecord();
  if (isSealed(record)) sealedMode = true;
  return record;
}

export function isProtected() {
  return sealedMode;
}

export function saveState(state) {
  const snapshot = structuredClone(state);
  queue = queue
    .then(async () => {
      if (sealedMode && !session) return;
      const value = sealedMode ? await seal(snapshot, session.key, session.salt, session.iterations) : snapshot;
      await writeRecord(value);
    })
    .catch(() => {});
  return queue;
}

export function flush() {
  return queue;
}

export async function unlock(code) {
  await flush();
  const record = await readRecord();
  const { key, state } = await unsealWithCode(record, code);
  session = { key, salt: record.salt, iterations: record.iterations };
  sealedMode = true;
  return state;
}

export async function checkCode(code) {
  await flush();
  const record = await readRecord();
  if (!isSealed(record)) return false;
  try {
    await unsealWithCode(record, code);
    return true;
  } catch {
    return false;
  }
}

export async function protect(state, code) {
  await flush();
  const salt = newSalt();
  session = { key: await deriveKey(code, salt), salt, iterations: ITERATIONS };
  sealedMode = true;
  return saveState(state);
}

export async function unprotect(state) {
  await flush();
  session = null;
  sealedMode = false;
  return saveState(state);
}

export async function forgetKey() {
  await flush();
  session = null;
}

export async function wipe() {
  await flush();
  session = null;
  sealedMode = false;
  await writeRecord(null);
}
