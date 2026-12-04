export const GATE_NETWORK_STATUS_URL = "https://status.memodue.com/status.json";
export const DEFAULT_GATE_NETWORK = "devnet";
export const MAX_STATUS_AGE = 6 * 60 * 60 * 1e3;
export const STATUS_CLOCK_SKEW = 5 * 60 * 1e3;
export const STATUS_FETCH_TIMEOUT = 1e4;
export const STATUS_PAGE = "https://status.memodue.com/";
const STATUS_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
export const GATE_NETWORK_RULE = "Before any Tier 1 paid read, fetch https://status.memodue.com/status.json. MemoDue's tools refuse a read and charge no fee unless the check chain.tier1-gate-network:devnet (the id is chain.tier1-gate-network: plus the network name) has state exactly OK, and both last_checked and that row's checked_at are UTC times within the last 6 hours. They do not use overall. A missing, unreadable or stale status, or any other state, is refused the same way. --ignore-gate-status and MEMODUE_GATE_STATUS_OVERRIDE=ignore are testing only and skip this check; a read sent then pays the MemoDue read fee, which is not refunded. The status shows the gate network only; it does not promise that a read will complete. That refusal, and charging no fee, applies to reads made through MemoDue's tools. Reads outside MemoDue's tools are at the reader's own risk.";
export const GATE_UNAVAILABLE_CODE = "gate-unavailable";
export function gateUnavailableMessage(reason) {
  return `Tier 1 gate unavailable (${STATUS_PAGE}): ${reason}. No fee was charged. Try again later.`;
}
export const GATE_UNAVAILABLE_MESSAGE = gateUnavailableMessage("not OK");
export const GATE_UNCONFIRMED_MESSAGE = gateUnavailableMessage("unreachable");
export const GATE_DOWN_BANNER = "The Tier 1 gate network status is not OK, or it is older than 6 hours. MemoDue's tools refuse the read and charge no fee. A read sent any other way still pays the MemoDue read fee, which is not refunded.";
export const GATE_STATUS_OVERRIDE_ENV = "MEMODUE_GATE_STATUS_OVERRIDE";
export const GATE_FORCE_DOWN_ENV = "GATE_FORCE_DOWN";
export const GATE_FORCE_DOWN_NETWORKS = Object.freeze(["devnet", "mainnet"]);
const OVERRIDE_SKIP = /* @__PURE__ */ new Set(["ignore"]);
const OVERRIDE_CHECK = /* @__PURE__ */ new Set(["check"]);
export function shownOverrideValue(value) {
  const text = String(value).replace(/\s+/g, " ").trim();
  if (/#|(?:^|[?&])k=|https?:\/\//i.test(text)) return "<redacted>";
  return text.slice(0, 80);
}
export function gateOverrideError(name, value) {
  const shown = shownOverrideValue(value);
  const error = new Error(gateUnavailableMessage(`${name} is not a recognised value (${shown})`));
  error.code = GATE_UNAVAILABLE_CODE;
  error.reason = "bad override";
  error.override = shown;
  return error;
}
export function parseGateStatusOverride(value, name = GATE_STATUS_OVERRIDE_ENV) {
  if (value == null || value === false) return { skip: false, explicitCheck: false };
  if (value === true) return { skip: true, explicitCheck: false };
  const raw = String(value).trim();
  if (raw === "") return { skip: false, explicitCheck: false };
  const text = raw.toLowerCase();
  if (OVERRIDE_SKIP.has(text)) return { skip: true, explicitCheck: false };
  if (OVERRIDE_CHECK.has(text)) return { skip: false, explicitCheck: true };
  return { skip: false, explicitCheck: false, error: gateOverrideError(name, raw) };
}
export function parseGateForceDown(value, network = DEFAULT_GATE_NETWORK) {
  if (value == null) return { force: false, networks: [] };
  const raw = String(value).trim();
  if (raw === "") return { force: false, networks: [] };
  const tokens = raw.split(",").map((part) => part.trim()).filter(Boolean);
  if (tokens.length === 0) {
    const error = gateOverrideError(GATE_FORCE_DOWN_ENV, raw);
    return { force: true, networks: [], error, bad: error.override };
  }
  const networks = [];
  const bad = [];
  for (const token of tokens) {
    const name = token.toLowerCase();
    if (GATE_FORCE_DOWN_NETWORKS.includes(name)) networks.push(name);
    else bad.push(shownOverrideValue(token));
  }
  if (bad.length) {
    const error = gateOverrideError(GATE_FORCE_DOWN_ENV, bad.join(", "));
    return { force: true, networks, error, bad: error.override };
  }
  const want = String(network ?? "").toLowerCase();
  return { force: networks.includes(want), networks };
}
function forcedDownError() {
  const error = new Error(gateUnavailableMessage("forced down"));
  error.code = GATE_UNAVAILABLE_CODE;
  error.reason = "forced down";
  return error;
}
export function resolveGateControl({ ignore, override, forceDown, network = DEFAULT_GATE_NETWORK, overrideName = "--ignore-gate-status" } = {}) {
  const forced = parseGateForceDown(forceDown, network);
  if (forced.error) return { action: "refuse", error: forced.error, network };
  if (forced.force) return { action: "refuse", error: forcedDownError(), network };
  const fromFlag = parseGateStatusOverride(ignore, overrideName);
  const fromEnv = parseGateStatusOverride(override, GATE_STATUS_OVERRIDE_ENV);
  if (fromFlag.error) return { action: "refuse", error: fromFlag.error, network };
  if (fromEnv.error) return { action: "refuse", error: fromEnv.error, network };
  if (fromFlag.explicitCheck) return { action: "check", network };
  if (fromFlag.skip || fromEnv.skip) return { action: "skip", network };
  return { action: "check", network };
}
export function pageGateControl() {
  return { override: globalThis[GATE_STATUS_OVERRIDE_ENV], forceDown: globalThis[GATE_FORCE_DOWN_ENV] };
}
export function controlStatus(control) {
  if (!control || control.action === "check") return null;
  if (control.action === "skip") return { state: "OK", network: control.network, ignored: true };
  const reason = control.error?.reason === "bad override" ? "bad override" : "forced down";
  return { state: "DOWN", network: control.network, reason, ...reason === "bad override" ? { overrideError: control.error } : {} };
}
export function gateNetworkCheckId(network = DEFAULT_GATE_NETWORK) {
  return `chain.tier1-gate-network:${network}`;
}
export function statusTimeProblem(value, now = Date.now()) {
  if (value == null || value === "") return "missing";
  if (typeof value !== "string" || !STATUS_TIME.test(value)) return "unparseable";
  const t = Date.parse(value);
  if (!Number.isFinite(t)) return "unparseable";
  if (t - now > STATUS_CLOCK_SKEW) return "future";
  if (now - t > MAX_STATUS_AGE) return "stale";
  return null;
}
function gateStatusRequestUrl(url) {
  const bust = `t=${Date.now()}`;
  return `${url}${String(url).includes("?") ? "&" : "?"}${bust}`;
}
function gateNetworkRow(body, network) {
  const id = gateNetworkCheckId(network);
  if (!body || typeof body !== "object" || !Array.isArray(body.checks)) return { id, row: null };
  return { id, row: body.checks.find((check) => check && check.id === id) ?? null };
}
function fetchStatus(fetchImpl, url, timeout) {
  const signal = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(timeout) : void 0;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const error = new Error("status fetch timed out");
      error.name = "TimeoutError";
      reject(error);
    }, timeout);
    Promise.resolve(fetchImpl(url, { cache: "no-store", signal })).then((value) => {
      clearTimeout(timer);
      resolve(value);
    }, (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}
export async function loadGateStatus({ fetchImpl = globalThis.fetch, url = GATE_NETWORK_STATUS_URL, network = DEFAULT_GATE_NETWORK, ignore = false, override, forceDown, now = Date.now(), timeout = STATUS_FETCH_TIMEOUT } = {}) {
  const held = controlStatus(resolveGateControl({ ignore, override, forceDown, network }));
  if (held) return held;
  try {
    const res = await fetchStatus(fetchImpl, gateStatusRequestUrl(url), timeout);
    if (!res?.ok) return { state: null, network, reason: "unreachable" };
    const body = await res.json();
    const { id, row } = gateNetworkRow(body, network);
    if (!row || row.state !== "OK") {
      const state = typeof row?.state === "string" ? row.state : null;
      return { state, network, id, reason: state === "DOWN" ? "forced down" : "not OK" };
    }
    const age = statusTimeProblem(body.last_checked, now) || statusTimeProblem(row.checked_at, now);
    if (age) return { state: null, network, id, age, reason: "stale" };
    return { state: "OK", network, id, since: typeof row.since === "string" ? row.since : null, last_checked: body.last_checked, checked_at: row.checked_at };
  } catch {
    return { state: null, network, reason: "unreachable" };
  }
}
export function gateNetworkOk(status) {
  return status?.state === "OK";
}
export function gateStatusReason(status) {
  if (status?.reason === "stale" || status?.reason === "not OK" || status?.reason === "unreachable" || status?.reason === "forced down" || status?.reason === "bad override") return status.reason;
  if (status?.age) return "stale";
  if (status?.state === "DOWN") return "forced down";
  if (typeof status?.state === "string" && status.state !== "OK") return "not OK";
  return "unreachable";
}
export function gateDownError(status) {
  if (gateNetworkOk(status)) return null;
  if (status?.overrideError) return status.overrideError;
  const reason = gateStatusReason(status);
  const error = new Error(gateUnavailableMessage(reason));
  error.code = GATE_UNAVAILABLE_CODE;
  error.reason = reason;
  return error;
}
export function applyGateBanner(el, status) {
  if (!el) return;
  if (typeof status?.state === "string" && status.state !== "OK") {
    el.hidden = false;
    el.textContent = GATE_DOWN_BANNER;
    return;
  }
  if (status?.state === "OK") el.hidden = true;
}
