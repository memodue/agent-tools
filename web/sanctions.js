export const SANCTIONS_LIST_PATH = "./sanctions/solana.json";
export const SANCTIONS_SCHEMA = 1;
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export function decodeBase58(text) {
  if (typeof text !== "string" || !/^[1-9A-HJ-NP-Za-km-z]*$/.test(text)) return null;
  let num = 0n;
  for (const ch of text) num = num * 58n + BigInt(BASE58_ALPHABET.indexOf(ch));
  const bytes = [];
  while (num > 0n) {
    bytes.unshift(Number(num & 0xffn));
    num >>= 8n;
  }
  for (const ch of text) {
    if (ch !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}
export function isSolanaAddress(text) {
  if (typeof text !== "string" || !BASE58_RE.test(text)) return false;
  const bytes = decodeBase58(text);
  return Boolean(bytes && bytes.length === 32);
}
export function addressText(value) {
  if (value == null) return null;
  if (typeof value === "string") return value.trim();
  if (typeof value.toBase58 === "function") return value.toBase58();
  if (typeof value.publicKey === "object" && value.publicKey && typeof value.publicKey.toBase58 === "function") {
    return value.publicKey.toBase58();
  }
  if (value instanceof Uint8Array && value.length === 32) {
    let num = 0n;
    for (const b of value) num = (num << 8n) + BigInt(b);
    let out = "";
    while (num > 0n) {
      out = BASE58_ALPHABET[Number(num % 58n)] + out;
      num /= 58n;
    }
    for (const b of value) {
      if (b !== 0) break;
      out = `1${out}`;
    }
    return out;
  }
  return String(value).trim();
}
export function indexSanctionsList(list) {
  if (!list || typeof list !== "object") throw new Error("sanctions list: not an object");
  if (list.schema !== SANCTIONS_SCHEMA) throw new Error(`sanctions list: unsupported schema ${list.schema}`);
  if (typeof list.list_id !== "string" || !list.list_id) throw new Error("sanctions list: missing list_id");
  if (!Array.isArray(list.addresses)) throw new Error("sanctions list: missing addresses");
  if (list.count !== list.addresses.length) throw new Error("sanctions list: count does not match addresses");
  const set = /* @__PURE__ */ new Map();
  for (const entry of list.addresses) {
    const address = entry && entry.address;
    if (!isSolanaAddress(address)) throw new Error(`sanctions list: invalid address ${address}`);
    set.set(address, entry);
  }
  const meta = { listId: list.list_id, name: list.name || list.list_id, version: list.version, publishDate: list.publish_date, fetchedAt: list.fetched_at, source: list.source, sourceUrl: list.source_url, count: list.count };
  return { meta, set };
}
export function findSanctioned(index, parties) {
  for (const party of parties) {
    if (!party || party.address == null) continue;
    const address = addressText(party.address);
    const entry = index.set.get(address);
    if (entry) return { role: party.role || "address", address, entry, meta: index.meta };
  }
  return null;
}
export class SanctionsRefusal extends Error {
  constructor(match) {
    super(refusalText(match));
    this.name = "SanctionsRefusal";
    this.code = "SANCTIONS_MATCH";
    this.role = match.role;
    this.address = match.address;
    this.listId = match.meta.listId;
  }
}
const ROLE_TEXT = { wallet: "The connected wallet", creator: "This note's creator", closer: "The connected wallet", new_address: "The new address" };
export function refusalText(match) {
  const who = ROLE_TEXT[match.role] || "An address in this transaction";
  const list = `${match.meta.name}${match.meta.publishDate ? `, list of ${match.meta.publishDate}` : ""}`;
  return `${who} (${match.address}) matches an entry on a public sanctions list (${list}). MemoDue can't build this transaction for it. Nothing was signed or sent.`;
}
let cached = null;
async function readListText(url) {
  if (url.protocol === "file:") {
    const { readFile } = await import("node:fs/promises");
    return readFile(url, "utf8");
  }
  const response = await fetch(url, { cache: "no-cache", credentials: "same-origin" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}
export function sanctionsListUrl() {
  return new URL(SANCTIONS_LIST_PATH, import.meta.url);
}
export function loadSanctionsList() {
  if (!cached) {
    cached = readListText(sanctionsListUrl()).then((text) => indexSanctionsList(JSON.parse(text))).catch((error) => {
      cached = null;
      throw new Error(`Could not load the sanctions list (${error.message}). Nothing was signed or sent; try again.`);
    });
  }
  return cached;
}
export function setSanctionsListForTests(list) {
  cached = list == null ? null : Promise.resolve(indexSanctionsList(list));
}
export async function refuseIfSanctioned(parties) {
  const index = await loadSanctionsList();
  const match = findSanctioned(index, parties);
  if (match) throw new SanctionsRefusal(match);
  return index.meta;
}
export function isSanctionsRefusal(error) {
  return Boolean(error && error.code === "SANCTIONS_MATCH");
}
export function mountSanctionsScreen({ onChange } = {}) {
  let index = null;
  let status = "loading";
  let error = null;
  const emit = () => onChange && onChange({ status, error, index });
  loadSanctionsList().then((loaded) => {
    index = loaded;
    status = "ready";
    error = null;
    emit();
  }, (err) => {
    index = null;
    status = "error";
    error = err;
    emit();
  });
  return { get status() {
    return status;
  }, get error() {
    return error;
  }, sanctioned(address) {
    if (status !== "ready" || !index) return { unavailable: true, loading: status === "loading" };
    return findSanctioned(index, [{ role: "new_address", address }]);
  }, bannerText() {
    if (status !== "error") return null;
    return "The sanctions list could not be loaded or parsed, so a new address cannot be checked. Nothing was signed or sent. Reload the page to try again.";
  } };
}
export function applySanctionsBanner(el, screen) {
  if (!el) return;
  const text = screen.bannerText();
  el.hidden = !text;
  el.textContent = text || "";
}
