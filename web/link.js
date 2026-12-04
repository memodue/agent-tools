import { KEY_LEN, b64urlToBytes, bytesToB64url } from "./crypto.js";
const FORBIDDEN_QUERY = /* @__PURE__ */ new Set(["k", "key", "secret", "privatekey", "rawkey"]);
export function buildNoteUrl(pageUrl, accountBase58, rawKey) {
  if (typeof accountBase58 !== "string" || accountBase58.length < 32) {
    throw new Error("account address missing");
  }
  if (!(rawKey instanceof Uint8Array) || rawKey.length !== KEY_LEN) {
    throw new Error("key must be 32 bytes");
  }
  const page = new URL(pageUrl);
  page.search = "";
  page.hash = "";
  const key = bytesToB64url(rawKey);
  const link = `${page.origin}${page.pathname}?account=${encodeURIComponent(accountBase58)}#k=${key}`;
  const check = new URL(link);
  if (check.hash !== `#k=${key}`) {
    throw new Error("key must stay in the fragment");
  }
  const query = check.search.toLowerCase();
  if (query.includes(key.toLowerCase()) || [...check.searchParams.keys()].some((name) => FORBIDDEN_QUERY.has(name.toLowerCase()))) {
    throw new Error("refusing to place the key in the query string");
  }
  return link;
}
export function parseNoteUrl(href) {
  const url = new URL(href);
  for (const name of url.searchParams.keys()) {
    if (FORBIDDEN_QUERY.has(name.toLowerCase())) {
      throw new Error("refusing key material in the query string");
    }
  }
  const account = url.searchParams.get("account");
  if (!url.hash) return { account, rawKey: null, wrapped: null, reader: null };
  if (!url.hash.startsWith("#k=")) {
    throw new Error("fragment must be the key and nothing else");
  }
  const match = GATED_FRAGMENT.exec(url.hash);
  if (url.hash.includes("&") && !match) throw new Error("fragment must be the key and nothing else");
  const rawKey = b64urlToBytes(match ? match[1] : url.hash.slice(3));
  if (rawKey.length !== KEY_LEN) throw new Error("key must be 32 bytes");
  if (!match) return { account, rawKey, wrapped: null, reader: null };
  const wrapped = b64urlToBytes(match[2]);
  if (wrapped.length < MIN_WRAPPED || wrapped.length > MAX_WRAPPED) throw new Error("gate key part has the wrong size");
  return { account, rawKey, wrapped, reader: match[3] || null };
}
const GATED_FRAGMENT = /^#k=([A-Za-z0-9_-]+)&g=([A-Za-z0-9_-]+)(?:&r=([1-9A-HJ-NP-Za-km-z]{32,44}))?$/;
const MIN_WRAPPED = 48;
const MAX_WRAPPED = 512;
export function buildGatedNoteUrl(pageUrl, accountBase58, k1, wrapped) {
  const base = buildNoteUrl(pageUrl, accountBase58, k1);
  if (!(wrapped instanceof Uint8Array) || wrapped.length < MIN_WRAPPED || wrapped.length > MAX_WRAPPED) {
    throw new Error("gate key part has the wrong size");
  }
  const link = `${base}&g=${bytesToB64url(wrapped)}`;
  const parsed = parseNoteUrl(link);
  if (!parsed.wrapped || new URL(link).search.includes("g=")) throw new Error("gate key part must stay in the fragment");
  return link;
}
