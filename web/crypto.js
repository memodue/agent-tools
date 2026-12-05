import { IV_LEN, MAX_PLAINTEXT_BYTES, MAX_SEALED_INNER_BYTES } from "./codec.js";
export const KEY_LEN = 32;
export function bytesToB64url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}
export function b64urlToBytes(text) {
  if (typeof text !== "string" || text.length === 0 || !/^[A-Za-z0-9_-]+$/.test(text)) {
    throw new Error("bad key encoding");
  }
  const padded = text + "=".repeat((4 - text.length % 4) % 4);
  const binary = atob(padded.replaceAll("-", "+").replaceAll("_", "/"));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
export async function generateRawKey() {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key));
  if (raw.length !== KEY_LEN) throw new Error("key must be 32 bytes");
  return raw;
}
export function randomIv() {
  const iv = crypto.getRandomValues(new Uint8Array(IV_LEN));
  if (iv.length !== IV_LEN) throw new Error("IV must be 12 bytes");
  return iv;
}
async function importKey(rawKey, usages) {
  if (!(rawKey instanceof Uint8Array) || rawKey.length !== KEY_LEN) {
    throw new Error("key must be 32 bytes");
  }
  return crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, usages);
}
export async function encryptNote(plaintext, rawKey, iv = randomIv()) {
  const isBytes = plaintext instanceof Uint8Array;
  if (!isBytes && typeof plaintext !== "string" || plaintext.length === 0) {
    throw new Error("note is empty");
  }
  const encoded = isBytes ? plaintext : new TextEncoder().encode(plaintext);
  if (encoded.length > (isBytes ? MAX_SEALED_INNER_BYTES : MAX_PLAINTEXT_BYTES)) {
    throw new Error("note is too long");
  }
  if (!(iv instanceof Uint8Array) || iv.length !== IV_LEN) {
    throw new Error("IV must be 12 bytes");
  }
  const key = await importKey(rawKey, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, tagLength: 128 }, key, encoded));
  return { iv, ciphertext };
}
export async function decryptNote(ciphertext, rawKey, iv) {
  if (!(ciphertext instanceof Uint8Array) || !(iv instanceof Uint8Array) || iv.length !== IV_LEN) {
    throw new Error("bad ciphertext");
  }
  const key = await importKey(rawKey, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv, tagLength: 128 }, key, ciphertext);
  return new TextDecoder().decode(plain);
}
