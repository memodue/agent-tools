import { readFileSync } from "node:fs";
import * as web3 from "@solana/web3.js";
import { confirmSignature, creatorCloseSealedAccount, fetchSealedAccount, isAccountNotFound, keeperCloseSealedAccount, writeGatedAccount } from "../web/chain.js";
import { alignToQuicknetGrid, decodeAccount, decodeOwnedNote, INCOMPLETE_REFUND_DELAY, tombstoneAddress } from "../web/codec.js";
import { decodeLegacyGateNote, decodeLegacyNote } from "../web/legacy-notes.js";
import { createProgramId, LEGACY_PROGRAM_IDS, PROGRAM_ID } from "../web/program-id.js";
import { AGENT_ORIGIN, AGENT_PAGE, FALLBACK_PAGE, isLocalHost, pageOverrideWarning } from "../web/site-config.js";
import { GATE_NETWORK_STATUS_URL, gateDownError, gateNetworkOk, loadGateStatus } from "../web/gate-status.js";
import { gateEnabled, PRODUCTION_GATES } from "../web/gate-config.js";
import { CLASS_AGENT, CLASS_HUMAN, CLASS_NAMES, combineKeys, decodeGateNote, tier1Caps } from "../web/gate-core.js";
import { clampUnlock, createGatedNote, fetchFeeTable, planExpiry, refusePlan, tierPrice, tierRuleText } from "../web/gate-create.js";
import { fetchNoteAccount, fetchRetired, gateComplianceFor, gateFor, gatedReaderState, gateRefusalText, TIER_NAME, UNSUPPORTED_NOTE_TEXT } from "../web/gate-read.js";
import { parseNoteUrl } from "../web/link.js";
import { assertKeepOpenAllowsClose, closeSplit } from "../web/close-rule.js";
import { handoffMessage, noteStatusUrl } from "../web/reader-core.js";
import { openHybridNote, sealNote } from "../web/tlock.js";
import { format2InnerLen, MAX_FORMAT2_TEXT_BYTES, SEALED_FORMAT_2, SEALED_FORMAT_LEGACY } from "../web/sealed-format.js";
import { assertReadFeeWithinCap, chainRentLamports, DEFAULT_MAX_READ_LAMPORTS, READ_RENT_ACCOUNT_LEN, RENT_ESTIMATE_LAMPORTS, TIER1_GATE_FEE_NOTE, WALLET_RENT_EXEMPT_LAMPORTS } from "../web/read-rent.js";
import { DEFAULT_GATE_CALLBACK_TIMEOUT_MS, gateCallbackWaitMs } from "../web/gate-clients.js";
import { decodeComputationAccount, derivedComputationAddress, readRecoveryPlan, reclaimExpiredComputationFeeIx } from "../web/read-recover.js";
import { agentGateControl, closeAgentRpc, connectAgentRpc } from "./rpc.mjs";
export { closeAgentRpc };
export const TIERS = Object.freeze(["tier1"]);
export const DEFAULT_TIER = "tier1";
const TIER_ERROR = 'tier must be "tier1" (Tier 1, default)';
export const TIER1_READ_COST_LAMPORTS = 1e5;
export const READ_RENT_LAMPORTS_AT_WRITING = RENT_ESTIMATE_LAMPORTS;
export const PUBLIC_DEVNET_PAGE = AGENT_PAGE;
export { FALLBACK_PAGE };
function refusePage(message) {
  const error = new Error(message);
  error.code = "bad-page";
  throw error;
}
export function checkAgentPage(page) {
  const problem = pageOverrideWarning(page);
  if (problem) refusePage(`refusing ${problem}`);
  const url = new URL(page);
  if (url.username || url.password || !["http:", "https:"].includes(url.protocol)) refusePage("refusing MEMODUE_PAGE: use an official HTTPS host or a local HTTP(S) host without credentials");
  return page;
}
export const DEFAULT_PAGE = checkAgentPage(process.env.MEMODUE_PAGE || PUBLIC_DEVNET_PAGE);
function isLocalUrl(href) {
  try {
    const u = new URL(String(href));
    return (u.protocol === "http:" || u.protocol === "https:") && isLocalHost(u.hostname) && !u.username && !u.password;
  } catch {
    return false;
  }
}
export const TOMBSTONE_COST_LAMPORTS_AT_WRITING = 650240;
export const MIN_AGENT_UNLOCK_SECS = 60;
export const SHORT_NOTE_PLAINTEXT = "meet at 10:00";
export const SHORT_NOTE_PLAINTEXT_BYTES = new TextEncoder().encode(SHORT_NOTE_PLAINTEXT).length;
export const SHORT_NOTE_ACCOUNT_LEN = 481;
export function noteAccountLen(plaintextBytes, { sealFormat = SEALED_FORMAT_LEGACY } = {}) {
  const n = Number(plaintextBytes);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error("plaintext byte length must be a positive integer");
  const inner = sealFormat === SEALED_FORMAT_2 ? format2InnerLen(n) : n;
  return SHORT_NOTE_ACCOUNT_LEN + (inner - SHORT_NOTE_PLAINTEXT_BYTES);
}
export function rentPerByteLamports(rent) {
  const shortNote = rent?.shortNoteRentLamports;
  const tomb = rent?.tombstoneLamports;
  if (!Number.isSafeInteger(shortNote) || !Number.isSafeInteger(tomb) || shortNote < tomb) return null;
  if (Number.isSafeInteger(rent.rentPerByteLamports) && rent.rentPerByteLamports >= 0) return rent.rentPerByteLamports;
  return Math.floor((shortNote - tomb) / SHORT_NOTE_ACCOUNT_LEN);
}
export function noteRentLamports(plaintextBytes, rent, opts = {}) {
  const per = rentPerByteLamports(rent);
  if (per == null || !Number.isSafeInteger(rent.tombstoneLamports)) return null;
  return rent.tombstoneLamports + per * noteAccountLen(plaintextBytes, opts);
}
export const SHORT_NOTE_RENT_LAMPORTS_AT_WRITING = 3204e3;
export const CREATE_TX_LAMPORTS_AT_WRITING = 1e4;
const RENT_FALLBACK = Object.freeze({ source: "fallback", readRentLamports: READ_RENT_LAMPORTS_AT_WRITING, tombstoneLamports: TOMBSTONE_COST_LAMPORTS_AT_WRITING, shortNoteRentLamports: SHORT_NOTE_RENT_LAMPORTS_AT_WRITING });
export const RENT_SOURCE_TEXT = Object.freeze({ chain: "Solana rent read from chain now (rent-exempt minimum for each account size). The network sets it and it changes with the network's rent rate; it is not a MemoDue fee.", fallback: "Solana rent could not be read from chain: these rent figures are fallbacks, an upper bound at the time of writing, not current values. Run quote again for the current rent." });
export async function networkRent(connection) {
  const [read, tomb, shortNote, plusOne] = await Promise.all([chainRentLamports(connection, READ_RENT_ACCOUNT_LEN), chainRentLamports(connection, 0), chainRentLamports(connection, SHORT_NOTE_ACCOUNT_LEN), chainRentLamports(connection, SHORT_NOTE_ACCOUNT_LEN + 1)]);
  if (read == null || tomb == null || shortNote == null) return RENT_FALLBACK;
  const perByte = plusOne != null ? plusOne - shortNote : Math.floor((shortNote - tomb) / SHORT_NOTE_ACCOUNT_LEN);
  return { source: "chain", readRentLamports: read, tombstoneLamports: tomb, shortNoteRentLamports: shortNote, rentPerByteLamports: perByte };
}
export function quickStartLamports(createFee, readFee, rent = RENT_FALLBACK) {
  if (createFee == null || readFee == null) return null;
  const createSide = Number(createFee) + rent.shortNoteRentLamports + CREATE_TX_LAMPORTS_AT_WRITING;
  const readSide = Number(readFee) + rent.readRentLamports + TIER1_READ_COST_LAMPORTS + WALLET_RENT_EXEMPT_LAMPORTS;
  return createSide + readSide;
}
function pendingForJson(claim) {
  if (!claim || typeof claim !== "object") return null;
  const computation = typeof claim.computation === "string" ? claim.computation : claim.computation?.toBase58?.() ?? null;
  return { reader: claim.reader != null ? String(claim.reader) : null, computationOffset: claim.computationOffset != null ? String(claim.computationOffset) : null, computation, rentLamports: claim.rentLamports ?? null };
}
export function gateTimeoutBody(info = {}) {
  const pending = pendingForJson(info.pendingClaim);
  const computation = (typeof info.computation === "string" ? info.computation : info.computation?.toBase58?.()) ?? pending?.computation ?? null;
  const signature = info.queueSig ?? info.queueSignature ?? info.signature ?? null;
  const where = [signature ? `Queue signature ${signature}.` : null, computation ? `Computation account ${computation}.` : null].filter(Boolean).join(" ");
  const reclaim = computation ? `Check that signature on chain without paying again. Reclaim the Solana rent later with claim-rent --computation ${computation} (MCP memodue_claim_rent). That claim does not pay the read fee again.` : "Check the queue signature on chain without paying again, then run claim-rent (MCP memodue_claim_rent). That claim does not pay the read fee again.";
  const reason = `The read was PAID and is pending (paid and queued). No gate callback arrived in time. ${where} A repeat read pays the MemoDue read fee again. This payment cannot be resumed into plaintext. ${reclaim} The MemoDue read fee is not refundable this way. The network fee is about 5,000 lamports, paid by --fee-payer or the default keypair; the original payer still receives the reclaimed lamports.`.replace(/ +/g, " ").trim();
  return { ok: false, phase: "gate-timeout", error: "gate-timeout", paid: true, pending: true, queued: true, repeatReadPaysAgain: true, canResumePlaintext: false, reason, computation, signature, queueSignature: signature, pendingRentClaim: pending };
}
export { DEFAULT_GATE_CALLBACK_TIMEOUT_MS };
export function gateCallbackTimeoutMs(env = process.env) {
  const raw = env?.MEMODUE_GATE_TIMEOUT_MS;
  if (raw == null || String(raw).trim() === "") return DEFAULT_GATE_CALLBACK_TIMEOUT_MS;
  const text = String(raw).trim();
  let ms;
  if (/^\d+$/.test(text)) ms = Number(text);
  else if (/^\d+(?:\.\d+)?\s*[smhd]$/i.test(text)) ms = parseDuration(text) * 1e3;
  else throw new Error("MEMODUE_GATE_TIMEOUT_MS must be milliseconds (for example 180000) or a duration (for example 180s)");
  return gateCallbackWaitMs(ms);
}
export function agentProgramId(override = process.env.MEMODUE_PROGRAM_ID, { rpcUrl = process.env.MEMODUE_RPC_URL } = {}) {
  const id = createProgramId(override || null);
  if (id !== PROGRAM_ID && !isLocalUrl(rpcUrl)) throw new Error(`refusing MEMODUE_PROGRAM_ID ${id}: another create program is allowed only with a local RPC (MEMODUE_RPC_URL on localhost); unset it to use ${PROGRAM_ID}`);
  return id;
}
export function parseDuration(text) {
  if (typeof text === "number") return text;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(s|m|h|d)?\s*$/i.exec(String(text ?? ""));
  if (!m) throw new Error(`bad duration "${text}" (use e.g. 90s, 30m, 2h, 1d)`);
  return Math.round(Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[(m[2] ?? "s").toLowerCase()]);
}
export function loadKeypair(path) {
  return web3.Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
}
export async function loadAgentGateConfig({ configPath = process.env.MEMODUE_GATE_CONFIG, demoUrl = process.env.MEMODUE_GATE_DEMO } = {}) {
  let raw = { tier1: PRODUCTION_GATES.tier1, testGate: null };
  let source = "production";
  if (configPath) {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(String(configPath)) && !String(configPath).startsWith("file:")) throw new Error("refusing MEMODUE_GATE_CONFIG: use a local file path or file: URL");
    const file = String(configPath).startsWith("file:") ? new URL(configPath) : configPath;
    if (file instanceof URL && file.hostname && file.hostname !== "localhost") throw new Error("refusing MEMODUE_GATE_CONFIG: only local files are allowed");
    raw = JSON.parse(readFileSync(file, "utf8"));
    source = configPath;
  } else if (demoUrl) {
    if (!isLocalUrl(demoUrl)) throw new Error("refusing MEMODUE_GATE_DEMO: only a local demo server (http://localhost or 127.0.0.1) is allowed; unset it for real devnet notes");
    const origin = new URL(demoUrl).origin;
    const r = await fetch(`${origin}/gate-demo/config.json`, { redirect: "error" });
    if (!r.ok) throw new Error(`no gate demo at ${origin}`);
    raw = await r.json();
    source = `demo ${origin}`;
  }
  const pageHref = checkAgentPage(demoUrl && !configPath ? `${new URL(demoUrl).origin}/index.html` : raw.pageHref ?? DEFAULT_PAGE);
  return { flags: { tierChoice: true, tier1: Boolean(raw.tier1) }, tier1: raw.tier1 ?? null, testGate: raw.testGate ?? null, demo: source !== "production", source, pageHref };
}
export function agentWriter(writer = "program", gateConfig) {
  if (writer === "program") return writer;
  if (writer !== "tier1-standin" || !gateConfig?.demo) throw new Error("refusing MEMODUE_WRITER: stand-in writers require a local demo gate config (MEMODUE_GATE_CONFIG file / local MEMODUE_GATE_DEMO)");
  return writer;
}
function checkTier(tier = DEFAULT_TIER) {
  if (!TIERS.includes(tier)) throw new Error(TIER_ERROR);
  return tier;
}
function capsOf(feeTable) {
  const { maxUnlockSecs, maxGraceSecs, maxExpirySecs, minLockSecs, minGraceSecs } = tier1Caps(feeTable);
  return { maxUnlockAfterCreateSecs: maxUnlockSecs, maxExpiryAfterUnlockSecs: maxGraceSecs, maxExpiryAfterCreateSecs: maxExpirySecs, minLockAfterCreateSecs: minLockSecs, minGraceAfterUnlockSecs: minGraceSecs, fromChain: Boolean(feeTable) };
}
function notConfigured(tier) {
  return new Error(`the ${tier} gate is not configured (this gate config has no Tier 1 settings; tier1 (Tier 1) is on by default on devnet)`);
}
export function keypairWallet(keypair) {
  return { publicKey: keypair.publicKey, connect: async () => ({ publicKey: keypair.publicKey }), signTransaction: async (tx) => {
    tx.partialSign(keypair);
    return tx;
  } };
}
export async function claimReadRent({ gateConfig, readerKeypair = null, payer = null, feePayer = null, claims = [], computation = null, connection = null, rpcUrl = null, deps = {} }) {
  const walletKey = readerKeypair ?? payer;
  if (!walletKey) throw new Error("claiming read rent needs the reader keypair (MEMODUE_READER_KEYPAIR or MEMODUE_KEYPAIR)");
  if (!gateConfig?.tier1) throw notConfigured("tier1");
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const every = deps.prepareEveryMs ?? 1e4;
  const started = now();
  let sent = false;
  const userOnSent = deps.onSent;
  const onSent = (info) => {
    sent = true;
    if (typeof userOnSent === "function") userOnSent(info);
  };
  const announcePrepare = (elapsedMs) => {
    if (typeof deps.onPrepareWait === "function") deps.onPrepareWait({ op: "claim-rent", elapsedMs });
  };
  announcePrepare(0);
  const withPreparePulse = async (promise) => {
    if (typeof deps.onPrepareWait !== "function") return promise;
    const done = Promise.resolve(promise);
    let settled = false;
    const finished = done.finally(() => {
      settled = true;
    });
    while (!settled && !sent) {
      await Promise.race([finished, wait(every)]);
      if (!settled && !sent) announcePrepare(now() - started);
    }
    return finished;
  };
  return withPreparePulse(claimReadRentBody({ gateConfig, walletKey, payer, feePayer, claims, computation, connection, rpcUrl, deps: { ...deps, onSent } }));
}
async function claimReadRentBody({ gateConfig, walletKey, payer, feePayer, claims, computation, connection, rpcUrl, deps }) {
  const conn = connection ?? (await connectAgentRpc({ rpcUrl, web3 })).connection;
  const clients = deps.gateClients ?? await import("../web/gate-clients.js");
  const reader = walletKey.publicKey.toBase58();
  const found = await clients.tier1PendingClaims(gateConfig.tier1, { web3, connection: conn, reader });
  const all = new Map([...claims, ...found].filter((c) => c?.reader === reader).map((c) => [String(c.computationOffset), c]));
  let pending = [...all.values()];
  const empty = { claimed: [], failed: [], waiting: [], lamports: 0 };
  if (computation) {
    pending = pending.filter((c) => c.computation === computation);
    if (!pending.length) return { ...empty, failed: [{ computation, error: "no unclaimed read rent for this wallet at that computation account (still pending, already claimed, or another wallet). Nothing was sent." }] };
  }
  const currentSlot = typeof conn.getSlot === "function" ? await conn.getSlot("confirmed") : null;
  const out = { ...empty };
  for (const c of pending) {
    const info = typeof conn.getAccountInfo === "function" ? await conn.getAccountInfo(new web3.PublicKey(c.computation), "confirmed").catch(() => void 0) : void 0;
    if (info === null) continue;
    if (!info?.data) {
      out.failed.push({ computation: c.computation, error: "could not read the computation account. Nothing was sent." });
      continue;
    }
    const decoded = decodeComputationAccount(info.data);
    if (!decoded) {
      out.failed.push({ computation: c.computation, error: "not a computation account. Nothing was sent." });
      continue;
    }
    if (decoded.payer !== reader) {
      out.failed.push({ computation: c.computation, error: "the original payer must sign this reclaim. Nothing was sent." });
      continue;
    }
    const plan = readRecoveryPlan({ status: decoded.status, slot: decoded.slot, currentSlot });
    if (plan.action === "wait") {
      out.waiting.push({ computation: c.computation, status: "queued", tryAfterSlot: plan.readySlot, message: plan.message });
      continue;
    }
    if (plan.action === "unknown") {
      out.failed.push({ computation: c.computation, error: plan.message });
      continue;
    }
    if (plan.action === "reclaim-expired") {
      const spec = { gateProgramId: gateConfig.tier1.programId, clusterOffset: gateConfig.tier1.clusterOffset, computationOffset: c.computationOffset };
      const derived = derivedComputationAddress(spec);
      if (derived !== c.computation) {
        out.failed.push({ computation: c.computation, error: `derived computation ${derived} does not match this account. Nothing was sent.` });
        continue;
      }
      const feeKey = feePayer ?? payer ?? walletKey;
      const ix = reclaimExpiredComputationFeeIx({ ...spec, reader });
      const sent = await (deps.sendTransaction ?? ((instruction, meta) => sendRecoverIx(conn, meta.authority, meta.feePayer, instruction, deps.onConfirmWait ?? deps.onWait ?? null, deps.onSent)))(ix, { authority: walletKey, feePayer: feeKey });
      if (sent.ok && sent.sig) {
        out.claimed.push({ computation: c.computation, signature: sent.sig, instruction: "reclaim-expired" });
        out.lamports += c.rentLamports ?? 0;
      } else out.failed.push({ computation: c.computation, error: sent.error ?? "declined" });
      continue;
    }
    const r = await clients.tier1Reclaim(gateConfig.tier1, { wallet: keypairWallet(walletKey), web3, connection: conn, reclaim: c, onSent: deps.onSent, onWait: deps.onConfirmWait ?? deps.onWait ?? null });
    if (r.ok && r.sig) {
      out.claimed.push({ computation: c.computation, signature: r.sig, instruction: "claim-rent" });
      out.lamports += c.rentLamports ?? 0;
    } else if (!r.ok) out.failed.push({ computation: c.computation, error: r.error ?? "declined" });
  }
  return out;
}
async function sendRecoverIx(connection, authority, feePayer, ix, onWait = null, onSent = null) {
  try {
    const fresh = await connection.getLatestBlockhash("confirmed");
    const tx = new web3.Transaction({ feePayer: feePayer.publicKey, blockhash: fresh.blockhash, lastValidBlockHeight: fresh.lastValidBlockHeight });
    tx.add(ix);
    const signers = authority.publicKey.equals(feePayer.publicKey) ? [authority] : [feePayer, authority];
    tx.partialSign(...signers);
    const sig = await connection.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed" });
    if (sig && onSent) onSent({ signature: sig, op: "claim-rent" });
    const conf = await confirmSignature(connection, { signature: sig, lastValidBlockHeight: fresh.lastValidBlockHeight }, { onWait });
    return conf.value?.err ? { ok: false, error: JSON.stringify(conf.value.err) } : { ok: true, sig };
  } catch (error) {
    return { ok: false, error: String(error?.message || error).slice(0, 200) };
  }
}
function agentRuleText(feeTable, rent = RENT_FALLBACK) {
  const fee = feeTable?.readFee != null ? `the MemoDue read fee of ${feeTable.readFee.toLocaleString("en-US")} lamports` : "the MemoDue read fee (null until it can be read from chain; reads are then refused)";
  return tierRuleText(feeTable).replace(/ Each reader connects .*$/, ` Each read is a Solana transaction paid by the reader's own keypair: ${fee} plus up to about ${TIER1_READ_COST_LAMPORTS.toLocaleString("en-US")} lamports of network and gate fees (0.0001 devnet SOL). It also holds about ${(rent.readRentLamports / 1e9).toFixed(4)} SOL of Solana rent (${rent.readRentLamports.toLocaleString("en-US")} lamports, ${rent.source === "chain" ? "read from chain now; set by the network" : "fallback upper bound, not read from chain"}), claimed back in full after the read. ${TIER1_GATE_FEE_NOTE}`);
}
function agentRefusalText(result, tier) {
  if (result.gate?.name === "BadBlockedAccount") return `The ${tier} gate refused this read (BadBlockedAccount, 6015): the blocked-wallet account sent with the read is not the one for this note's program. Check MEMODUE_GATE_CONFIG (or unset it to use the defaults) and retry; nothing was signed or paid.`;
  return gateRefusalText(result, tier);
}
export const READS_UNAVAILABLE_WARNING = "Warning: the Tier 1 gate network status is not OK. A note created now may not be readable within its reading window. The create fee is not refunded.";
async function readsUnavailableWarning(deps = {}) {
  const status = deps.gateStatus ?? await loadGateStatus({ fetchImpl: deps.fetchGateStatus, url: deps.gateStatusUrl ?? GATE_NETWORK_STATUS_URL, network: deps.network, now: deps.now, timeout: deps.timeout });
  if (gateNetworkOk(status)) return void 0;
  if (typeof deps.onGateWarning === "function") deps.onGateWarning(READS_UNAVAILABLE_WARNING);
  return READS_UNAVAILABLE_WARNING;
}
export async function quote({ tier = DEFAULT_TIER, klass = "agent", connection = null, rpcUrl = null, programId = null, deps = {}, text = null, sealFormat = SEALED_FORMAT_LEGACY } = {}) {
  checkTier(tier);
  const k = klass === "human" ? CLASS_HUMAN : CLASS_AGENT;
  const pid = agentProgramId(programId ?? void 0, rpcUrl ? { rpcUrl } : void 0);
  const conn = connection ?? (await connectAgentRpc({ rpcUrl, web3 })).connection;
  const feeTable = await fetchFeeTable({ web3, connection: conn, programId: pid });
  const price = tierPrice(feeTable);
  const warning = await readsUnavailableWarning(deps);
  const rent = await networkRent(conn);
  const tombText = rent.source === "chain" ? "read from chain now" : "fallback, not read from chain";
  const priced = { tier, gate: TIER_NAME, class: CLASS_NAMES[k], feeLamports: price.lamports, feeSol: price.lamports == null ? null : price.lamports / 1e9, draftPrice: price.draft, rentReturnedOnClose: true, rentOnClose: `the note's Solana rent goes back to the creator's wallet on close, less the permanent tombstone (${rent.tombstoneLamports.toLocaleString("en-US")} lamports, ${tombText}; set by the network's rent rate; never refunded)`, rentSource: rent.source, rentNote: RENT_SOURCE_TEXT[rent.source], tombstoneLamports: rent.tombstoneLamports, shortNoteRentLamports: rent.shortNoteRentLamports, rules: agentRuleText(feeTable, rent), caps: capsOf(feeTable), readCostLamports: TIER1_READ_COST_LAMPORTS, readPaidBy: "the reader's wallet (each read is a Solana transaction)", readFeeLamports: feeTable ? feeTable.readFee : null, readRentLamports: rent.readRentLamports, maxReadFeeLamports: DEFAULT_MAX_READ_LAMPORTS, quickStartLamports: quickStartLamports(price.lamports, feeTable ? feeTable.readFee : null, rent), createTxLamports: CREATE_TX_LAMPORTS_AT_WRITING, shortNoteAccountLen: SHORT_NOTE_ACCOUNT_LEN, shortNotePlaintextBytes: SHORT_NOTE_PLAINTEXT_BYTES, rentPerByteLamports: rentPerByteLamports(rent), programId: pid };
  if (typeof text === "string" && text.length) {
    const textBytes = new TextEncoder().encode(text).length;
    const textNoteAccountLen = noteAccountLen(textBytes, { sealFormat });
    let textNoteRentLamports = rent.source === "chain" ? await chainRentLamports(conn, textNoteAccountLen) : null;
    if (textNoteRentLamports == null) textNoteRentLamports = noteRentLamports(textBytes, rent, { sealFormat });
    Object.assign(priced, { textBytes, textNoteAccountLen, textNoteRentLamports });
  }
  return warning ? { ...priced, warning } : priced;
}
export async function createAgentNote({ text, tier = DEFAULT_TIER, unlockIn = null, unlockAt = null, readable = "24h", reader = null, allowEarlyClose = false, payer, gateConfig, sealFormat = SEALED_FORMAT_LEGACY, publishWordingHash = false, klass = "agent", writer = "program", pageHref = gateConfig?.pageHref ?? DEFAULT_PAGE, connection = null, rpcUrl = null, deps = {}, maxFeeLamports = null, programId = null }) {
  checkTier(tier);
  const pid = agentProgramId(programId ?? void 0, rpcUrl ? { rpcUrl } : void 0);
  checkAgentPage(pageHref);
  agentWriter(writer, gateConfig);
  if (typeof text !== "string" || !text.length) throw new Error("text is required");
  if (new TextEncoder().encode(text).length > 4096) throw new Error("text is longer than 4096 bytes");
  if (sealFormat !== SEALED_FORMAT_LEGACY && sealFormat !== SEALED_FORMAT_2) throw new Error("sealFormat must be 1 or 2");
  const format2 = sealFormat === SEALED_FORMAT_2 || publishWordingHash === true;
  if (format2 && new TextEncoder().encode(text).length > MAX_FORMAT2_TEXT_BYTES) throw new Error(`a sealed format 2 note holds at most ${MAX_FORMAT2_TEXT_BYTES} UTF-8 bytes`);
  if (!gateEnabled(gateConfig)) throw notConfigured(tier);
  const readableSecs = parseDuration(readable);
  const durationSecs = unlockAt == null ? parseDuration(unlockIn ?? "5m") : null;
  const absoluteUnix = unlockAt != null ? Math.floor(new Date(unlockAt).getTime() / 1e3) : null;
  const conn = connection ?? (await connectAgentRpc({ rpcUrl, web3 })).connection;
  const feeTable = deps.feeTable !== void 0 ? deps.feeTable : await fetchFeeTable({ web3, connection: conn, programId: pid });
  const nowUnix = Math.floor(Date.now() / 1e3);
  let requestedUnix = absoluteUnix ?? nowUnix + durationSecs;
  const minLock = tier1Caps(feeTable).minLockSecs;
  if (!Number.isFinite(requestedUnix) || requestedUnix < nowUnix + minLock) {
    const error = new Error(`unlock must be at least ${minLock} s in the future (the on-chain minimum lock; the floor is 10 s). A shorter time is refused (UNLOCK_TOO_SOON) and nothing is paid.`);
    error.code = "UNLOCK_TOO_SOON";
    throw error;
  }
  const classId = klass === "human" ? CLASS_HUMAN : CLASS_AGENT;
  const maxFee = maxFeeOf(maxFeeLamports, tierPrice(feeTable).lamports);
  const askedUnix = requestedUnix;
  const clampedUnix = clampUnlock({ requestedUnix, nowUnix, feeTable });
  const liftedForClock = clampedUnix > askedUnix;
  requestedUnix = alignToQuicknetGrid(clampedUnix);
  const pre = planExpiry({ revealUnix: requestedUnix, readableSecs, nowUnix, feeTable });
  if (!pre.ok) refusePlan(pre);
  const warning = await readsUnavailableWarning(deps);
  let write = deps.writeGatedAccount ?? writeGatedAccount;
  let note;
  let standinSeed = null;
  if (writer === "tier1-standin" && !deps.writeGatedAccount) {
    if (!gateConfig.testGate?.programId) throw new Error("tier1-standin needs testGate in the gate config (local demo only)");
    const { standinTools } = await import("../scripts/gate-demo/tier1-standin.mjs");
    const made = standinTools({ web3, connection: conn, authority: payer, programId: gateConfig.testGate.programId }).newNote();
    write = made.writeGatedAccount;
    note = made.note;
    standinSeed = made.seed.toString("hex");
  }
  const wrapK2 = deps.wrapK2 ?? (await import("../web/gate-clients.js")).wrapK2;
  const result = await createGatedNote({ web3, connection: conn, payer, gateConfig, klass: classId, text, requestedUnix, readableSecs, reader, allowEarlyClose, nowUnix, feeTable, pageHref, sealNote: deps.sealNote ?? sealNote, wrapK2, writeGatedAccount: write, ...note ? { note } : {}, maxFeeLamports: maxFee, ...pid !== PROGRAM_ID ? { programId: pid } : {}, onSent: deps.onSent ?? null, onWait: deps.onConfirmWait ?? deps.onWait ?? null, ...format2 ? { sealFormat: SEALED_FORMAT_2, publishWordingHash: publishWordingHash === true } : {} });
  const statusUrl = noteStatusUrl(result.link);
  return { account: result.account, link: result.link, statusUrl, handoff: { message: handoffMessage({ account: result.account, statusUrl, unlockUnix: result.revealUnix, expiryUnix: result.expiryUnix }), note: "The creator may share the read link on any channel they choose, including a Slack channel. Anyone who has the full link can read the note after it unlocks, until it expires, is closed, or is taken down, and can forward the link on. Use discretion: sharing is at the sharer's own risk. The link holds part of the key. The status URL and this message hold no key." }, tier, gate: TIER_NAME, class: klass === "human" ? "HUMAN" : "AGENT", unlockUnix: result.revealUnix, expiryUnix: result.expiryUnix, clampedToCap: result.clamped, liftedForClock, round: result.round, signatures: result.signatures, standin: standinSeed ? { kind: "tier1", seed: standinSeed } : result.standin ?? null, maxFeeLamports: maxFee == null ? null : String(maxFee), programId: result.programId ?? pid, ...format2 ? { sealFormat: SEALED_FORMAT_2 } : {}, ...result.wordingHash ? { wordingHash: result.wordingHash } : {}, ...warning ? { warning } : {} };
}
export function maxFeeOf(requested, currentFee) {
  if (requested == null || requested === "") return currentFee ?? null;
  if (!/^\d{1,20}$/.test(String(requested))) throw new Error("max fee must be a whole number of lamports");
  const max = BigInt(requested);
  if (max > (1n << 64n) - 1n) throw new Error("max fee is out of range");
  if (currentFee != null && BigInt(currentFee) > max) {
    const error = new Error(`create fee is ${currentFee} lamports, above your max fee of ${max} lamports; nothing was sent`);
    error.code = "FEE_ABOVE_MAX";
    throw error;
  }
  return max;
}
function noteSummary(raw) {
  let gateNote;
  try {
    gateNote = raw.legacy ? decodeLegacyGateNote(raw.data) : decodeGateNote(raw.data);
  } catch {
    return null;
  }
  const g = gateNote.gate;
  return { tier: TIER_NAME, legacy: Boolean(raw.legacy), class: CLASS_NAMES[g.class], complete: gateNote.complete, unlockUnix: gateNote.revealUnix, expiryUnix: g.expiryUnix || null, takedown: ["none", "pending", "final"][g.takedown], readerBound: g.readerBound, createdUnix: g.createdUnix, allowEarlyClose: raw.legacy ? null : Boolean(g.allowEarlyClose) };
}
function readEnabled(raw, gateConfig) {
  return raw.legacy ? Boolean(gateFor(raw, gateConfig) && gateConfig?.flags?.tier1) : gateEnabled(gateConfig);
}
export const PHASES = Object.freeze(["waiting", "readable", "expired", "closed", "missing", "taken-down", "suspended", "unfinished", "unsupported", "unreadable", "no-key", "gate-off", "needs-wallet", "needs-sol", "needs-reader-wallet", "gate-refused", "gate-timeout"]);
export const DEPRECATED_PHASES = Object.freeze({ "before-unlock": Object.freeze(["waiting"]), "closed-or-missing": Object.freeze(["closed", "missing"]) });
const isoUtc = (unix) => Number.isFinite(unix) && unix > 0 ? new Date(unix * 1e3).toISOString().replace(/\.\d+Z$/, "Z") : null;
async function absentNotePhase(conn, account, programId) {
  const tomb = tombstoneAddress(web3, new web3.PublicKey(account), new web3.PublicKey(programId ?? PROGRAM_ID));
  const info = await conn.getAccountInfo(tomb, "confirmed");
  return info ? { phase: "closed", phaseDeprecated: "closed-or-missing", reason: "this note was closed (its tombstone exists); it can no longer be read" } : { phase: "missing", phaseDeprecated: "closed-or-missing", reason: "no note at this address and no sign of one ever closed here (never created)" };
}
const CLOSE_RULE_DEFAULT = "Nobody, including the creator, can close this note before its reading window ends (its expiry). After that, anyone can close it. When it is closed, the rent, minus the tombstone, goes back to the creator.";
const CLOSE_RULE_EARLY = "Anyone can close this note from its unlock time. When it is closed, the rent, minus the tombstone, goes back to the creator.";
const CLOSE_RULE_FINAL = "This note has a final takedown, so anyone can close it now. When it is closed, the rent, minus the tombstone, goes back to the creator.";
const CLOSE_RULE_UNFINISHED = "This unfinished note can be closed by the creator at any time, and by anyone from 24 hours after its unlock time. When it is closed, the rent, minus the tombstone, goes back to the creator.";
const CLOSE_RULE_LEGACY = "A note on a previous program is read only in these tools and cannot be closed here.";
export function statusTimeline(summary, nowUnix) {
  const { unlockUnix, expiryUnix, createdUnix, allowEarlyClose, legacy, complete, takedown } = summary;
  const finalTakedown = takedown === "final";
  const unfinished = complete === false;
  let closableFromUnix = null;
  let closeRule = CLOSE_RULE_LEGACY;
  if (!legacy) {
    if (finalTakedown) {
      closableFromUnix = null;
      closeRule = CLOSE_RULE_FINAL;
    } else if (unfinished) {
      closableFromUnix = unlockUnix + INCOMPLETE_REFUND_DELAY;
      closeRule = CLOSE_RULE_UNFINISHED;
    } else if (allowEarlyClose) {
      closableFromUnix = unlockUnix;
      closeRule = CLOSE_RULE_EARLY;
    } else {
      closableFromUnix = expiryUnix || unlockUnix;
      closeRule = CLOSE_RULE_DEFAULT;
    }
  }
  return { createdAt: isoUtc(createdUnix), unlockAt: isoUtc(unlockUnix), expiryAt: isoUtc(expiryUnix), readWindowSecs: expiryUnix ? expiryUnix - unlockUnix : null, secondsToUnlock: unlockUnix > nowUnix ? unlockUnix - nowUnix : null, secondsToExpiry: expiryUnix && expiryUnix > nowUnix ? expiryUnix - nowUnix : null, closableFromUnix, closableFrom: isoUtc(closableFromUnix), closableNow: legacy ? false : finalTakedown || closableFromUnix != null && nowUnix >= closableFromUnix, closeRule, serverNowUnix: nowUnix, serverNow: isoUtc(nowUnix) };
}
export async function noteStatus({ account, gateConfig, connection = null, rpcUrl = null, programId = null, nowUnix = Math.floor(Date.now() / 1e3) }) {
  const conn = connection ?? (await connectAgentRpc({ rpcUrl, web3 })).connection;
  let raw;
  try {
    raw = await fetchNoteAccount({ web3, connection: conn, account, testGate: gateConfig?.testGate ?? null });
  } catch (error) {
    if (isAccountNotFound(error)) {
      const { phase, phaseDeprecated, reason } = await absentNotePhase(conn, account, programId);
      return { account, exists: false, phase, phaseDeprecated, text: reason, serverNowUnix: nowUnix, serverNow: isoUtc(nowUnix) };
    }
    throw error;
  }
  const program = { programId: raw.owner };
  const summary = noteSummary(raw);
  if (!summary) return { account, exists: true, ...program, phase: "unsupported", text: UNSUPPORTED_NOTE_TEXT, serverNowUnix: nowUnix, serverNow: isoUtc(nowUnix) };
  const retired = await fetchRetired({ web3, connection: conn, testGate: gateConfig?.testGate ?? null, standIn: raw.standIn === "tier1", programId: raw.owner, legacy: Boolean(raw.legacy) });
  const state = gatedReaderState({ raw, retired, nowUnix, enabled: readEnabled(raw, gateConfig), hasK1: true, hasWrapped: true, formatTime: (u) => new Date(u * 1e3).toISOString() });
  return { account, exists: true, ...program, ...summary, phase: state.phase === "ask-gate" ? "readable" : state.phase, text: state.text, demoStandin: raw.demo, ...statusTimeline(summary, nowUnix) };
}
export async function readNote(options) {
  return refusalShape(await readNoteResult(options));
}
export function refusalShape(result) {
  if (!result || result.ok !== false) return result;
  const { ok, error, message, phase, reason, ...rest } = result;
  return { ok: false, error: error ?? phase ?? "refused", message: message ?? reason, ...phase ? { phase } : {}, reason: reason ?? message, ...rest };
}
async function readNoteResult({ link, gateConfig, readerKeypair = null, payer = null, connection = null, rpcUrl = null, programId = null, nowUnix = Math.floor(Date.now() / 1e3), claimRent = false, maxFee = null, deps = {} }) {
  const parsed = parseNoteUrl(link);
  if (!parsed.account) throw new Error("link has no account");
  const conn = connection ?? (await connectAgentRpc({ rpcUrl, web3 })).connection;
  let raw;
  try {
    raw = await fetchNoteAccount({ web3, connection: conn, account: parsed.account, testGate: gateConfig?.testGate ?? null });
  } catch (error) {
    if (isAccountNotFound(error)) {
      const { phase, phaseDeprecated, reason } = await absentNotePhase(conn, parsed.account, programId);
      return { ok: false, phase, phaseDeprecated, reason };
    }
    throw error;
  }
  const retired = await fetchRetired({ web3, connection: conn, testGate: gateConfig?.testGate ?? null, standIn: raw.standIn === "tier1", programId: raw.owner, legacy: Boolean(raw.legacy) });
  const state = gatedReaderState({ raw, retired, nowUnix, enabled: readEnabled(raw, gateConfig), hasK1: Boolean(parsed.rawKey), hasWrapped: Boolean(parsed.wrapped), formatTime: (u) => new Date(u * 1e3).toISOString() });
  if (state.phase !== "ask-gate") {
    return { ok: false, phase: state.phase, reason: state.text, unlockUnix: state.revealUnix, expiryUnix: state.expiryUnix };
  }
  const gate = gateFor(raw, gateConfig);
  const requestK2 = deps.requestK2 ?? (await import("../web/gate-clients.js")).requestK2;
  const walletKey = readerKeypair ?? payer;
  if (state.readerBound) {
    const bound = parsed.reader;
    const signer = walletKey?.publicKey?.toBase58?.() ?? null;
    if (!bound || signer !== bound) {
      return { ok: false, phase: "needs-reader-wallet", error: "needs-reader-wallet", reason: bound ? "This note is bound to another wallet. Use that wallet. Nothing was signed or paid." : "This note is bound to one wallet, and this link does not name it. Nothing was signed or paid." };
    }
  }
  const feeTable = deps.feeTable !== void 0 ? deps.feeTable : await fetchFeeTable({ web3, connection: conn, programId: raw.owner });
  if (feeTable?.readFee != null) assertReadFeeWithinCap(feeTable.readFee, await chainRentLamports(conn, READ_RENT_ACCOUNT_LEN) ?? READ_RENT_LAMPORTS_AT_WRITING, maxFee);
  const control = agentGateControl(deps.env ?? process.env, { ignore: deps.ignoreGateStatus, override: deps.gateStatusOverride, forceDown: deps.gateForceDown, network: deps.network });
  if (control.action === "refuse") throw control.error;
  const status = control.action === "skip" ? { state: "OK", network: control.network, ignored: true } : deps.gateStatus ?? await loadGateStatus({ fetchImpl: deps.fetchGateStatus, url: deps.gateStatusUrl ?? GATE_NETWORK_STATUS_URL, network: deps.network ?? control.network, now: deps.now, timeout: deps.timeout });
  const blocked = gateDownError(status);
  if (blocked) throw blocked;
  const timeoutMs = deps.gateTimeoutMs != null && deps.gateTimeoutMs !== "" ? gateCallbackTimeoutMs({ MEMODUE_GATE_TIMEOUT_MS: deps.gateTimeoutMs }) : gateCallbackTimeoutMs(deps.env ?? process.env);
  const args = { note: parsed.account, wrapped: parsed.wrapped, readerBound: state.readerBound, compliance: gateComplianceFor(web3, raw, gateConfig), wallet: walletKey ? keypairWallet(walletKey) : null, web3, connection: conn, maxFee, timeoutMs };
  let result;
  try {
    result = await requestK2(gate, args);
  } catch (error) {
    if (error?.code === "gate-timeout" || /no gate callback in time/.test(String(error?.message ?? ""))) {
      const computation = typeof error.computation === "string" ? error.computation : error.computation?.toBase58?.() ?? error.pendingClaim?.computation ?? null;
      return gateTimeoutBody({ computation, pendingClaim: error.pendingClaim ?? null, queueSig: error.queueSig ?? null });
    }
    throw error;
  }
  if (result.feeAboveMax) {
    const error = new Error(result.reason ?? "read fee plus rent is above your max fee. Nothing was signed or paid.");
    error.code = "FEE_ABOVE_MAX";
    throw error;
  }
  if (result.gateTimeout) return gateTimeoutBody(result.gateTimeout);
  if (result.needsWallet) return { ok: false, phase: "needs-wallet", reason: "Tier 1 reads are paid by your wallet: set MEMODUE_READER_KEYPAIR (or MEMODUE_KEYPAIR)" };
  if (result.noFunds) return { ok: false, phase: "needs-sol", reason: gateRefusalText(result, state.tier), balanceLamports: result.noFunds.balance, neededLamports: result.noFunds.needed };
  if (!result.k2) return { ok: false, phase: "gate-refused", reason: agentRefusalText(result, state.tier), limited: Boolean(result.limited), ...result.gate ? { gateError: result.gate.name } : {} };
  const key = await combineKeys(parsed.rawKey, result.k2, parsed.account);
  const pending = result.pendingClaim ? { ...result.pendingClaim, computationOffset: String(result.pendingClaim.computationOffset) } : null;
  const gateInfo = { tier: state.tier, retired: Boolean(result.retired), readerBound: state.readerBound, reader: result.reader, costLamports: result.costLamports, netCostLamports: result.costLamports != null && pending?.rentLamports != null ? result.costLamports - pending.rentLamports : null, readFeeLamports: result.readFeeLamports ?? null, timing: result.timing, signatures: result.signatures, pendingRentClaim: pending };
  if (claimRent && pending) gateInfo.rentClaim = await claimReadRent({ gateConfig, readerKeypair: walletKey, claims: [pending], connection: conn, deps }).catch((e) => ({ error: String(e?.message || e).slice(0, 200) }));
  let sealed;
  try {
    sealed = raw.demo ? decodeAccount(raw.data) : raw.legacy ? decodeLegacyNote(raw.data) : decodeOwnedNote(raw.owner, raw.data);
  } catch {
    return { ok: false, phase: "unfinished", reason: "partly written note; it can never be read" };
  }
  if (sealed.complete === false) return { ok: false, phase: "unfinished", reason: "partly written note; it can never be read" };
  let opened;
  try {
    opened = await openHybridNote({ ciphertext: sealed.ciphertext, iv: sealed.iv, rawKey: key, revealUnix: sealed.revealUnix, nowUnix, note: parsed.account });
  } catch (error) {
    if (error?.code === "SEALED_FORMAT_INVALID") return { ok: false, phase: "unreadable", error: "sealed-format-invalid", reason: `${error.message}.`, gate: gateInfo };
    if (error?.code === "SEALED_BINDING_MISMATCH") return { ok: false, phase: "unreadable", error: "key-binding-mismatch", reason: `${error.message}. The key in this link does not match the note; no text was released.`, gate: gateInfo };
    throw error;
  }
  if (opened.status !== "revealed") return { ok: false, phase: "waiting", phaseDeprecated: "before-unlock", reason: "the drand round is not published yet", unlockUnix: opened.openAt ?? sealed.revealUnix };
  return { ok: true, account: parsed.account, plaintext: opened.plaintext, ...opened.sealed ? { sealed: opened.sealed } : {}, gate: gateInfo, programId: raw.owner, legacy: Boolean(raw.legacy), class: CLASS_NAMES[sealed.gate.class], expiryUnix: sealed.gate.expiryUnix || null };
}
export async function closeNote({ account, payer, connection = null, rpcUrl = null, nowUnix = Math.floor(Date.now() / 1e3), deps = {} }) {
  if (!account) throw new Error("account is required");
  if (!payer) throw new Error("close needs the creator keypair (MEMODUE_KEYPAIR), or any wallet keypair for a note created with allow-early-close");
  const conn = connection ?? (await connectAgentRpc({ rpcUrl, web3 })).connection;
  const close = deps.creatorCloseSealedAccount ?? creatorCloseSealedAccount;
  if (!deps.creatorCloseSealedAccount) {
    const decoded = await fetchSealedAccount({ web3, connection: conn, account });
    if (new web3.PublicKey(decoded.creator).toBase58() !== payer.publicKey.toBase58()) {
      assertKeepOpenAllowsClose(decoded, nowUnix);
      const keeper = deps.keeperCloseSealedAccount ?? keeperCloseSealedAccount;
      const noteKey = new web3.PublicKey(account);
      const programId2 = decoded.programId;
      const noteLamports = await conn.getBalance(noteKey, "confirmed");
      const { signature: signature2 } = await keeper({ web3, connection: conn, closer: payer, account, nowUnix });
      const tomb2 = tombstoneAddress(web3, noteKey, new web3.PublicKey(programId2));
      const tombLamports2 = await conn.getBalance(tomb2, "confirmed");
      return { account, closed: true, signature: signature2, mode: "reader", programId: programId2, refundedLamports: closeSplit({ noteLamports, tombLamports: tombLamports2 }).creator, tombstone: { address: tomb2.toBase58(), lamports: tombLamports2, refundable: false, note: "permanent: funded from the refund, never returned (the network's 0-byte rent minimum at close; lamports above is the amount read from chain)" }, note: "closed by a reader wallet: the rent went to the creator (minus the permanent tombstone); this wallet paid only the network fee" };
    }
  }
  const ownerInfo = deps.programId || typeof conn.getAccountInfo !== "function" ? null : await conn.getAccountInfo(new web3.PublicKey(account), "confirmed").catch(() => null);
  const programId = deps.programId ?? ownerInfo?.owner?.toBase58() ?? PROGRAM_ID;
  if (LEGACY_PROGRAM_IDS.includes(programId)) throw new Error(`this note belongs to the legacy MemoDue program ${programId}: legacy notes are read only in these tools and cannot be closed here (docs/DEPLOY-V1.md, decommission). Nothing was sent.`);
  const tomb = tombstoneAddress(web3, new web3.PublicKey(account), new web3.PublicKey(programId));
  const before = await conn.getBalance(payer.publicKey, "confirmed");
  const onSent = deps.onSent ? (signature2) => deps.onSent({ signature: signature2, account, op: "close" }) : null;
  const { signature, mode } = await close({ web3, connection: conn, creator: payer, account, nowUnix, onSent, onWait: deps.onConfirmWait ?? deps.onWait ?? null });
  const after = await conn.getBalance(payer.publicKey, "confirmed");
  const tombLamports = await conn.getBalance(tomb, "confirmed");
  return { account, closed: true, signature, mode, programId, refundedLamports: after - before, tombstone: { address: tomb.toBase58(), lamports: tombLamports, refundable: false, note: "permanent: funded from the refund, never returned (the network's 0-byte rent minimum at close; lamports above is the amount read from chain)" } };
}
