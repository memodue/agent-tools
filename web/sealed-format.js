import { b64urlToBytes, bytesToB64url } from "./crypto.js";
import { decodeBase58Pubkey } from "./codec.js";
export const SEALED_FORMAT_LEGACY = 1;
export const SEALED_FORMAT_2 = 2;
export const IV_MARKER = Object.freeze([77, 68, 83, 50]);
export const HEADER_MAGIC = "MDSEAL/";
export const REVISION_BASE = 2;
export const REVISION_FILL = 3;
export const REGION_MIN_BYTES = 256;
export const FILL_MARKER = 128;
export const HEADER_LEN = 101;
export const BINDING_OFFSET = 11;
export const SALT_OFFSET = 57;
export const BINDING_DOMAIN = "memodue/key-commit/v1";
export const WORDING_HASH_DOMAIN = "memodue/wording-hash/v1";
export const MAX_FORMAT2_TEXT_BYTES = 4096 - HEADER_LEN;
export const MAX_FORMAT2_INNER_BYTES = HEADER_LEN + MAX_FORMAT2_TEXT_BYTES + 1;
const enc = new TextEncoder();
const dec = new TextDecoder("utf-8");
const subtleOf = (s) => s ?? globalThis.crypto.subtle;
const prefixFor = (revision) => `${HEADER_MAGIC}${revision} c=`;
export class SealedFormatError extends Error {
  constructor(message) {
    super(message);
    this.code = "SEALED_FORMAT_INVALID";
  }
}
export class KeyBindingError extends Error {
  constructor(message) {
    super(message);
    this.code = "SEALED_BINDING_MISMATCH";
  }
}
const b64url = (bytes) => bytesToB64url(bytes);
function fromB64url32(text) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(text)) throw new Error("bad sealed header field");
  const out = b64urlToBytes(text);
  if (out.length !== 32 || b64url(out) !== text) throw new Error("bad sealed header field");
  return out;
}
function toHex(bytes) {
  let s = "";
  for (const b of bytes) s += (b < 16 ? "0" : "") + b.toString(16);
  return s;
}
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
function bytes32(v, what) {
  const b = v instanceof Uint8Array ? v : typeof v === "string" ? decodeBase58Pubkey(v) : v?.toBytes ? v.toBytes() : null;
  if (!b || b.length !== 32) throw new Error(`${what} must be 32 bytes`);
  return b;
}
function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
export function markedIv(random = globalThis.crypto.getRandomValues(new Uint8Array(8))) {
  if (!(random instanceof Uint8Array) || random.length !== 8) throw new Error("need 8 random IV bytes");
  return concat(Uint8Array.from(IV_MARKER), random);
}
export function isMarkedIv(iv) {
  return iv instanceof Uint8Array && iv.length === 12 && IV_MARKER.every((b, i) => iv[i] === b);
}
export async function keyBinding(key, note, iv, subtle) {
  const k = bytes32(key, "key");
  if (!(iv instanceof Uint8Array) || iv.length !== 12) throw new Error("IV must be 12 bytes");
  const s = subtleOf(subtle);
  const hk = await s.importKey("raw", k, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const msg = concat(enc.encode(BINDING_DOMAIN), Uint8Array.of(0), bytes32(note, "note address"), iv);
  return new Uint8Array(await s.sign("HMAC", hk, msg));
}
export async function wordingHash(salt, text, subtle) {
  const s = subtleOf(subtle);
  const input = concat(enc.encode(WORDING_HASH_DOMAIN), Uint8Array.of(0), bytes32(salt, "salt"), enc.encode(text));
  return toHex(new Uint8Array(await s.digest("SHA-256", input)));
}
export async function verifyWordingHash({ text, salt, expected, subtle }) {
  const s = typeof salt === "string" ? fromB64url32(salt) : salt;
  return await wordingHash(s, text, subtle) === String(expected).toLowerCase();
}
export function fillRegion(textBytes) {
  if (!(textBytes instanceof Uint8Array) || !textBytes.length) throw new Error("note is empty");
  const out = new Uint8Array(Math.max(REGION_MIN_BYTES, textBytes.length + 1));
  out.set(textBytes, 0);
  out[textBytes.length] = FILL_MARKER;
  return out;
}
export function stripRegion(region) {
  const bad = () => new SealedFormatError("the note's sealed format is invalid; no text was released");
  if (!(region instanceof Uint8Array) || region.length < REGION_MIN_BYTES) throw bad();
  let i = region.length - 1;
  while (i >= 0 && region[i] === 0) i--;
  if (i < 1 || region[i] !== FILL_MARKER) throw bad();
  if (region.length !== Math.max(REGION_MIN_BYTES, i + 1)) throw bad();
  return region.slice(0, i);
}
function checkText(text) {
  if (typeof text !== "string" || !text.length) throw new Error("note is empty");
  const bytes = enc.encode(text);
  if (bytes.length > MAX_FORMAT2_TEXT_BYTES) throw new Error(`a sealed format 2 note holds at most ${MAX_FORMAT2_TEXT_BYTES} UTF-8 bytes`);
  return bytes;
}
export function buildSealed({ binding, salt, text, revision = REVISION_FILL }) {
  if (revision !== REVISION_BASE && revision !== REVISION_FILL) throw new Error("unknown sealed format revision");
  const textBytes = checkText(text);
  const head = enc.encode(`${prefixFor(revision)}${b64url(bytes32(binding, "binding"))} s=${b64url(bytes32(salt, "salt"))}
`);
  if (head.length !== HEADER_LEN) throw new Error("sealed header length");
  return concat(head, revision === REVISION_FILL ? fillRegion(textBytes) : textBytes);
}
export function parseSealedHeader(b) {
  if (!(b instanceof Uint8Array) || b.length < HEADER_LEN) throw new Error("not a sealed format 2 note");
  const head = String.fromCharCode(...b.subarray(0, HEADER_LEN));
  const revision = head.startsWith(prefixFor(REVISION_BASE)) ? REVISION_BASE : head.startsWith(prefixFor(REVISION_FILL)) ? REVISION_FILL : 0;
  if (!revision || head.slice(54, 57) !== " s=" || head[100] !== "\n") throw new Error("not a sealed format 2 note");
  return { revision, binding: fromB64url32(head.slice(BINDING_OFFSET, 54)), salt: fromB64url32(head.slice(SALT_OFFSET, 100)) };
}
export async function precheckKeyBinding({ aes, key, iv, note, subtle }) {
  const s = subtleOf(subtle);
  if (!(aes instanceof Uint8Array) || aes.length < HEADER_LEN + 16) throw new KeyBindingError("the note is too short for sealed format 2");
  const ctrKey = await s.importKey("raw", bytes32(key, "key"), { name: "AES-CTR" }, false, ["decrypt"]);
  const counter = concat(iv, Uint8Array.of(0, 0, 0, 2));
  const head = new Uint8Array(await s.decrypt({ name: "AES-CTR", counter, length: 32 }, ctrKey, aes.subarray(0, HEADER_LEN)));
  let parsed;
  try {
    parsed = parseSealedHeader(head);
  } catch {
    throw new KeyBindingError("this key does not open the note (key binding check failed)");
  }
  if (!constantTimeEqual(parsed.binding, await keyBinding(key, note, iv, s))) throw new KeyBindingError("the note's key binding does not match this key");
  return true;
}
export async function openSealed({ inner, key, iv, note, subtle }) {
  let header;
  try {
    if (!(inner instanceof Uint8Array) || inner.length <= HEADER_LEN) throw new Error("short");
    header = parseSealedHeader(inner);
  } catch {
    throw new KeyBindingError("the note is marked sealed format 2 but has no valid header");
  }
  if (!constantTimeEqual(header.binding, await keyBinding(key, note, iv, subtle))) throw new KeyBindingError("the note's key binding does not match this key");
  const region = inner.subarray(HEADER_LEN);
  const text = dec.decode(header.revision === REVISION_FILL ? stripRegion(region) : region);
  return { text, sealFormat: SEALED_FORMAT_2, revision: header.revision, bindingChecked: true, wordingSalt: b64url(header.salt), wordingHash: await wordingHash(header.salt, text, subtle) };
}
export async function gcmDecryptBytes(aes, key, iv, subtle) {
  const s = subtleOf(subtle);
  const k = await s.importKey("raw", bytes32(key, "key"), { name: "AES-GCM" }, false, ["decrypt"]);
  return new Uint8Array(await s.decrypt({ name: "AES-GCM", iv, tagLength: 128 }, k, aes));
}
export async function openFormat2Inner({ aes, key, iv, note, subtle }) {
  if (note == null) throw new KeyBindingError("a sealed format 2 note needs its address for the key binding check");
  await precheckKeyBinding({ aes, key, iv, note, subtle });
  return openSealed({ inner: await gcmDecryptBytes(aes, key, iv, subtle), key, iv, note, subtle });
}
export function format2InnerLen(n) {
  return HEADER_LEN + Math.max(REGION_MIN_BYTES, n + 1);
}
