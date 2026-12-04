import { formatDuration } from "./close-rule.js";
import { buildGatedNoteUrl } from "./link.js";
import { AGENT_HOST, LEGACY_HOSTS } from "./site-config.js";
export const READER_PAGE = "read.html";
export const OPEN_PAGE = "open.html";
export const FULL_PAGE = "index.html";
export const HUMAN_PAGES = /* @__PURE__ */ new Set(["create.html", "read.html", "reclaim.html"]);
export const FULL_PARAM = "full";
function pageDir(href) {
  const url = new URL(href);
  return `${url.origin}${url.pathname.replace(/[^/]*$/, "")}`;
}
export function readerPageUrl(href) {
  const url = new URL(href);
  if (HUMAN_PAGES.has(url.pathname.split("/").pop())) return `${pageDir(href)}${READER_PAGE}`;
  if (url.hostname === AGENT_HOST || LEGACY_HOSTS.includes(url.hostname)) return `${url.origin}/${OPEN_PAGE}`;
  return `${pageDir(href)}${READER_PAGE}`;
}
export function buildGatedReaderLink(href, account, k1, wrapped) {
  return buildGatedNoteUrl(readerPageUrl(href), account, k1, wrapped);
}
export function noteStatusUrl(link) {
  const url = new URL(link);
  const account = url.searchParams.get("account");
  if (!account || !ACCOUNT_PATTERN.test(account)) throw new Error("link has no note address");
  return `${url.origin}${url.pathname}?account=${account}`;
}
export function handoffMessage({ account, statusUrl, unlockUnix, expiryUnix }) {
  const utc = (unix) => new Date(unix * 1e3).toISOString().replace(/\.\d+Z$/, "Z");
  return `Memodue note on Solana devnet. Account: ${account}. Unlocks: ${utc(unlockUnix)}. Readable until: ${utc(expiryUnix)}. The creator may share the read link on any channel they choose, including a Slack channel. Anyone who has the full link can read the note after it unlocks, until it expires, is closed, or is taken down, and can forward the link on. Use discretion: sharing is at the sharer's own risk. This message does not include the link. Status page (no key in it): ${statusUrl} The note stays open for anyone with the full link until the reading window ends, and its rent is reclaimable after that: do not close it after reading.`;
}
export const ACCOUNT_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export function readerRedirectTarget(loc) {
  const query = new URLSearchParams(loc.search);
  const account = query.get("account");
  if (!account || query.has(FULL_PARAM) || !ACCOUNT_PATTERN.test(account)) return null;
  const target = new URL(READER_PAGE, loc.href);
  if (target.origin !== loc.origin) return null;
  target.search = `?account=${account}`;
  target.hash = loc.hash;
  return target.href;
}
export function unlockUnixOf(sealed, tlockPublished = null) {
  return tlockPublished == null ? sealed.revealUnix : Math.max(sealed.revealUnix, tlockPublished);
}
export function countdownText(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return s === 0 ? "now" : formatDuration(s);
}
export function noteStatusText(sealed, phase) {
  if (phase === "unfinished") return "Unfinished note. It was only partly written, so it can never be read.";
  if (phase === "sealed") return "Time-locked. It opens by itself at the unlock time; nobody can read it earlier, including the sender.";
  return "Unlocked.";
}
export function plaintextFilename(account) {
  const safe = String(account || "note").replace(/[^1-9A-HJ-NP-Za-km-z]/g, "").slice(0, 8) || "note";
  return `memodue-${safe}.txt`;
}
export function decryptRetryDelayMs(attempt) {
  return Math.min(2e3 * Math.max(1, attempt), 1e4);
}
export const MAX_DECRYPT_ATTEMPTS = 12;
