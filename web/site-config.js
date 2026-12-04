import { ACTIVE_NETWORK } from "./network-config.js";
export const CANONICAL_HOST = ACTIVE_NETWORK.site.canonicalHost;
export const CANONICAL_ORIGIN = `https://${CANONICAL_HOST}`;
export const FALLBACK_HOSTS = ACTIVE_NETWORK.site.fallbackHosts;
export const FALLBACK_ORIGINS = Object.freeze(FALLBACK_HOSTS.map((h) => `https://${h}`));
export const CANONICAL_PAGE = `${CANONICAL_ORIGIN}/index.html`;
export const FALLBACK_PAGE = FALLBACK_ORIGINS.length ? `${FALLBACK_ORIGINS[0]}/index.html` : null;
export const AGENT_HOST = ACTIVE_NETWORK.site.agentHost;
export const AGENT_ORIGIN = `https://${AGENT_HOST}`;
export const AGENT_PAGE = `${AGENT_ORIGIN}/index.html`;
export const LEGACY_HOSTS = ACTIVE_NETWORK.site.legacyHosts ?? Object.freeze([]);
export const CANONICAL_LINKS = true;
export const REDIRECT_FALLBACK_TO_CANONICAL = false;
export const SECURITY_EMAIL = "security@memodue.com";
export const ABUSE_EMAIL = "abuse@memodue.com";
const LOCAL_HOSTS = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
export function isLocalHost(hostname) {
  return LOCAL_HOSTS.has(String(hostname).toLowerCase());
}
export function hostKind(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return "unknown";
  }
  const host = url.hostname.toLowerCase();
  if (isLocalHost(host)) return "local";
  if (url.protocol !== "https:" || url.port) return "unknown";
  if (host === CANONICAL_HOST) return "canonical";
  if (FALLBACK_HOSTS.includes(host)) return "fallback";
  if (host === AGENT_HOST) return "agent";
  if (LEGACY_HOSTS.includes(host)) return "agent";
  return "unknown";
}
export function siteLinkBase(href, { canonicalLinks = CANONICAL_LINKS } = {}) {
  const url = new URL(href);
  if (!canonicalLinks || isLocalHost(url.hostname)) return `${url.origin}${url.pathname}`;
  return `${CANONICAL_ORIGIN}${url.pathname}`;
}
export function canonicalRedirectTarget(href, { enabled = REDIRECT_FALLBACK_TO_CANONICAL } = {}) {
  if (!enabled || hostKind(href) !== "fallback") return null;
  const url = new URL(href);
  const target = new URL(`${url.pathname}${url.search}${url.hash}`, CANONICAL_ORIGIN);
  return target.origin === CANONICAL_ORIGIN ? target.href : null;
}
export function hostWarning(href) {
  const kind = hostKind(href);
  if (kind === "canonical" || kind === "local") return null;
  if (kind === "fallback") {
    return { level: "info", text: `You are on MemoDue's backup address (${new URL(href).hostname}). The official address is ${CANONICAL_HOST}.` };
  }
  let host = "this address";
  try {
    host = new URL(href).host || host;
  } catch {
  }
  return { level: "danger", text: `Warning: ${host} is not an official MemoDue address. A copied page can steal the key in a note link. Only open note links on https://${CANONICAL_HOST}${FALLBACK_HOSTS.length ? ` (or the backup ${FALLBACK_HOSTS[0]})` : ""}.` };
}
export function pageOverrideWarning(page) {
  if (!page) return null;
  const kind = hostKind(page);
  if (kind === "canonical" || kind === "fallback" || kind === "agent" || kind === "local") return null;
  let shown = "(unparseable URL)";
  try {
    shown = new URL(page).origin;
  } catch {
  }
  return `MEMODUE_PAGE host ${shown} is not the official MemoDue site (${[CANONICAL_ORIGIN, ...FALLBACK_ORIGINS, AGENT_ORIGIN].join(", ")}). Note links will open there: that host's page sees the note key.`;
}
