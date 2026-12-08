export const ITERATIONS = 250000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function isSealed(record) {
  return Boolean(record && record.sealed === true);
}

export function isValidCode(code) {
  return /^[0-9]{6}$/.test(String(code || ""));
}

export function newSalt() {
  return crypto.getRandomValues(new Uint8Array(16));
}

export async function deriveKey(code, salt, iterations = ITERATIONS) {
  const base = await crypto.subtle.importKey("raw", encoder.encode(code), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function seal(state, key, salt, iterations = ITERATIONS) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(state)));
  return { sealed: true, version: 1, iterations, salt, iv, data: new Uint8Array(data) };
}

export async function unseal(record, key) {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: record.iv }, key, record.data);
  return JSON.parse(decoder.decode(plain));
}

export async function unsealWithCode(record, code) {
  const key = await deriveKey(code, record.salt, record.iterations);
  return { key, state: await unseal(record, key) };
}
