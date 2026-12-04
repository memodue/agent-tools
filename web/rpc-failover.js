import { DEVNET_RPCS } from "./cluster.js";
export const RPC_ATTEMPT_TIMEOUT_MS = 1e4;
export const PRIMARY_RETRY_MS = 5 * 6e4;
const FAILOVER_STATUS = /* @__PURE__ */ new Set([429, 502, 503, 504]);
const BACKEND_ERROR = /^\s*"?Backend error/i;
const normalise = (url) => {
  try {
    const u = new URL(String(url));
    return `${u.origin}${u.pathname}`.replace(/\/$/, "");
  } catch {
    return String(url);
  }
};
export function createFailoverFetch({ urls = DEVNET_RPCS, fetchImpl = (...args) => globalThis.fetch(...args), timeoutMs = RPC_ATTEMPT_TIMEOUT_MS, primaryRetryMs = PRIMARY_RETRY_MS, now = () => Date.now(), onFailover = null } = {}) {
  const list = [...new Set(urls.map(normalise))];
  let preferred = 0;
  let preferredSince = 0;
  let lastUrl = list[0];
  const downSince = /* @__PURE__ */ new Map();
  const isDown = (url) => now() - (downSince.get(url) ?? -Infinity) < primaryRetryMs;
  const run = (timeoutMs2) => async (input, init = {}) => {
    const target = normalise(typeof input === "string" ? input : input?.url ?? input);
    if (!list.includes(target)) return fetchImpl(input, init);
    if (preferred !== 0 && now() - preferredSince >= primaryRetryMs) preferred = 0;
    const all = [...list.slice(preferred), ...list.slice(0, preferred)];
    const up = all.filter((url) => !isDown(url));
    const order = up.length ? up : all;
    const outer = init.signal ?? null;
    let lastError = null;
    let answered = null;
    for (let i = 0; i < order.length; i++) {
      const url = order[i];
      const last = i === order.length - 1;
      const controller = new AbortController();
      const abort = () => controller.abort(outer?.reason);
      if (outer) {
        if (outer.aborted) abort();
        else outer.addEventListener("abort", abort, { once: true });
      }
      const timer = setTimeout(() => controller.abort(new Error(`RPC timed out after ${timeoutMs2} ms`)), timeoutMs2);
      lastUrl = url;
      try {
        let res = await fetchImpl(url, { ...init, signal: controller.signal });
        if (res.ok) {
          const text = await res.clone().text();
          if (BACKEND_ERROR.test(text)) res = new Response(text, { status: 429, statusText: "Backend error" });
        }
        if (res.status >= 502 && res.status <= 504) downSince.set(url, now());
        if (!last && FAILOVER_STATUS.has(res.status)) {
          lastError = new Error(`RPC HTTP ${res.status}`);
          answered = res;
          continue;
        }
        const index = list.indexOf(url);
        if (index !== preferred) {
          preferred = index;
          preferredSince = now();
          if (onFailover) onFailover({ url, index, error: lastError });
        }
        return res;
      } catch (error) {
        if (outer?.aborted) throw error;
        lastError = error;
        downSince.set(url, now());
      } finally {
        clearTimeout(timer);
        if (outer) outer.removeEventListener("abort", abort);
      }
    }
    if (answered) return answered;
    throw lastError ?? new Error("no devnet RPC answered");
  };
  const failoverFetch = run(timeoutMs);
  failoverFetch.preferredUrl = () => list[preferred];
  failoverFetch.lastUrl = () => lastUrl;
  failoverFetch.withTimeout = (ms) => Object.assign(run(ms), { preferredUrl: failoverFetch.preferredUrl, lastUrl: failoverFetch.lastUrl });
  return failoverFetch;
}
export const devnetFetch = createFailoverFetch();
export const READ_RETRY_DELAYS_MS = Object.freeze([600, 1200, 2400, 4800]);
export function createReadFetch({ fetchImpl = devnetFetch, delays = READ_RETRY_DELAYS_MS, maxWaitMs = 1e4, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  return async (input, init = {}) => {
    for (let attempt = 0; ; attempt++) {
      const res = await fetchImpl(input, init);
      if (res.status !== 429 && res.status !== 503 || attempt >= delays.length) return res;
      const after = Number(res.headers?.get?.("retry-after"));
      await wait(Number.isFinite(after) && after > 0 ? Math.min(after * 1e3, maxWaitMs) : delays[attempt]);
    }
  };
}
export const devnetReadFetch = createReadFetch();
export const FEE_READ_TIMEOUT_MS = 4e3;
export const devnetFeeFetch = createReadFetch({ fetchImpl: devnetFetch.withTimeout(FEE_READ_TIMEOUT_MS), delays: [1e3], maxWaitMs: 1e3 });
