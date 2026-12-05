import { NETWORK_AND_GATE_FEE_UPPER_LAMPORTS, RENT_EXPLAINER, rentSol, TIER1_GATE_FEE_NOTE, WALLET_RENT_EXEMPT_LAMPORTS } from "./read-rent.js";
import { ACCOUNT_NOT_FOUND } from "./chain.js";
import { complianceAddress } from "./compliance-core.js";
import { decodeGateNote, decodeGateState, gateDecision, TAKEDOWN_FINAL, TAKEDOWN_PENDING } from "./gate-core.js";
import { decodeLegacyGateNote, LEGACY_GATE, LEGACY_READ_WINDOW_SECS, legacyRetired } from "./legacy-notes.js";
import { isLegacyProgram, PROGRAM_ID, programRoute } from "./program-id.js";
function notFound() {
  const error = new Error("account not found on devnet");
  error.code = ACCOUNT_NOT_FOUND;
  return error;
}
function testGateData(info, testGate) {
  if (!testGate || info.owner.toBase58() !== testGate.programId) return null;
  const data = new Uint8Array(info.data);
  return data.length > 0 && data[0] === 78 ? data : null;
}
export async function fetchNoteAccount({ web3, connection, account, testGate = null }) {
  const info = await connection.getAccountInfo(new web3.PublicKey(account), "confirmed");
  if (!info) throw notFound();
  const route = programRoute(info.owner);
  if (route) return { owner: route.programId, data: new Uint8Array(info.data), demo: false };
  if (isLegacyProgram(info.owner)) return { owner: info.owner.toBase58(), data: new Uint8Array(info.data), demo: false, legacy: true };
  const standIn = testGateData(info, testGate);
  if (standIn) return { owner: PROGRAM_ID, data: standIn, demo: true, standIn: "tier1" };
  throw new Error("account is not owned by the sealed-note program");
}
export async function fetchRetired({ web3, connection, testGate = null, standIn = false, programId = PROGRAM_ID, legacy = false }) {
  try {
    const gateStandIn = standIn && testGate?.compliance;
    const address = gateStandIn ? new web3.PublicKey(testGate.compliance) : complianceAddress(web3, programId);
    const info = await connection.getAccountInfo(address, "confirmed");
    if (!info) return false;
    const data = new Uint8Array(info.data);
    return legacy ? legacyRetired(data) : decodeGateState(data).retired;
  } catch {
    return false;
  }
}
export function gateComplianceFor(web3, raw, gateConfig = null) {
  if (raw.standIn === "tier1" && gateConfig?.testGate?.compliance) return gateConfig.testGate.compliance;
  if (raw.demo) return gateConfig?.tier1?.compliance ?? null;
  return complianceAddress(web3, raw.owner ?? PROGRAM_ID).toBase58();
}
export function gateFor(raw, gateConfig) {
  if (raw?.legacy) return LEGACY_GATE ? { ...LEGACY_GATE, legacy: true, memodueProgramId: raw.owner } : null;
  return gateConfig?.tier1 ?? null;
}
export const TIER_NAME = "Tier 1";
export const UNSUPPORTED_NOTE_TEXT = "This note uses an older format that is no longer supported. It cannot be read here or with the MemoDue agent tools.";
export function gatedReaderState({ raw, retired = false, nowUnix, enabled, hasK1, hasWrapped, webPage = false, formatTime = (unix) => new Date(unix * 1e3).toLocaleString() }) {
  const decode = raw.legacy ? decodeLegacyGateNote : decodeGateNote;
  let note;
  try {
    note = decode(raw.data);
  } catch {
    return { tier: "gated", walletRead: false, phase: "unsupported", text: UNSUPPORTED_NOTE_TEXT };
  }
  const gate = note.gate;
  const tier = TIER_NAME;
  const base = { tier, legacy: Boolean(raw.legacy), revealUnix: note.revealUnix, expiryUnix: gate.expiryUnix, readerBound: gate.readerBound, walletRead: true };
  const when = formatTime;
  if (gate.takedown === TAKEDOWN_FINAL) return { ...base, phase: "taken-down", text: "This note was taken down. It can no longer be read here or through its gate." };
  if (gate.takedown === TAKEDOWN_PENDING) return { ...base, phase: "suspended", text: "This note is suspended while a report is reviewed. It cannot be read until the review clears it." };
  if (!note.complete) return { ...base, phase: "unfinished", text: "This note was only partly written, so it can never be read." };
  if (gate.expiryUnix > 0 && nowUnix >= gate.expiryUnix) return { ...base, phase: "expired", text: `This note expired on ${when(gate.expiryUnix)}. Its gate no longer releases the key, so it cannot be read.` };
  const decision = gateDecision({ account: raw, programId: raw.owner ?? PROGRAM_ID, retired, nowUnix, decode, readWindowSecs: raw.legacy ? LEGACY_READ_WINDOW_SECS : void 0 });
  if (!decision.release && decision.reason !== "before unlock") {
    return { ...base, phase: "unreadable", text: `This note cannot be read: ${decision.reason}.` };
  }
  if (!enabled) return { ...base, phase: "gate-off", text: `This note uses the ${tier} gate, which is switched off on this page. The note is unchanged; try again later.` };
  if (!hasK1 || !hasWrapped) return { ...base, phase: "no-key", text: "This link is missing part of its key (#k=…&g=…). Ask the sender for the full link." };
  if (!decision.release) return { ...base, phase: "waiting", text: `${tier} note. Readable from ${when(note.revealUnix)} until ${when(gate.expiryUnix)}.` };
  return { ...base, phase: "ask-gate", retired: false, text: base.readerBound ? `${tier} note for one reader wallet. Readable until ${when(gate.expiryUnix)}. Connect that wallet to read.` : `${tier} note. Readable until ${when(gate.expiryUnix)}. Connect a Solana wallet to read.` };
}
export const GATE_CLOCK_MARGIN_SECS = 5;
export const CLOCK_SYSVAR = "SysvarC1ock11111111111111111111111111111111";
export function clockUnixOf(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length < 40) throw new Error("clock sysvar too short");
  return Number(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigInt64(32, true));
}
export async function fetchChainClockOffset({ web3, connection, pageNowUnix }) {
  try {
    const info = await connection.getAccountInfo(new web3.PublicKey(CLOCK_SYSVAR), "confirmed");
    if (!info) return 0;
    return clockUnixOf(info.data) - pageNowUnix;
  } catch {
    return 0;
  }
}
export function gateClockNow(pageNowUnix, offsetSecs = 0, marginSecs = GATE_CLOCK_MARGIN_SECS) {
  return pageNowUnix + offsetSecs - marginSecs;
}
export function gateWaitText(secondsToGo, tier) {
  const s = Math.max(1, Math.ceil(secondsToGo));
  const when = s < 90 ? `${s} s` : `${Math.ceil(s / 60)} min`;
  return `The ${tier} gate follows the Solana clock, which has not reached the unlock time yet. The gate unlocks in about ${when}; nothing was signed or paid. Tap again then.`;
}
export function gateRefusalText(result, tier) {
  if (result.needsWallet) return `Reading a ${tier} note needs a Solana browser wallet, such as Phantom, that can sign transactions. Open the link in a browser with a Solana browser wallet installed.`;
  if (result.cancelled) return "The wallet request was cancelled. Nothing was signed or paid.";
  if (result.feeUnknown) return readFeeErrorText(result.feeUnknown, null);
  if (result.noFunds) {
    const rentBit = rentSol(result.noFunds.rentLamports) ? `about ${rentSol(result.noFunds.rentLamports)} devnet SOL of Solana rent you claim back after reading` : "Solana rent you claim back after reading";
    const keep = rentSol(result.noFunds.keepLamports ?? WALLET_RENT_EXEMPT_LAMPORTS);
    const keepBit = keep ? `about ${keep} devnet SOL that Solana requires your wallet to keep` : "the amount Solana requires your wallet to keep";
    return `Your wallet ${short(result.noFunds.reader)} has ${sol(result.noFunds.balance)} on devnet. A read needs at least ${sol(result.noFunds.needed)}: ${readFeeText(result.noFunds.readFeeLamports)}, up to about ${sol(NETWORK_AND_GATE_FEE_UPPER_LAMPORTS)} of network and gate fees, ${rentBit}, and ${keepBit}. ${TIER1_GATE_FEE_NOTE}`;
  }
  if (result.limited) return `The ${tier} gate is busy (${result.limited}). Try again in a minute.`;
  if (result.gate?.name === "ReaderSanctioned") return `This wallet can't read notes: it is flagged by a sanctions list MemoDue enforces, so the ${tier} gate does not release the key to it. Nothing was signed or paid.`;
  if (result.gate?.name === "BadBlockedAccount") return `The ${tier} gate refused this read because the wallet check account did not match. Reload the page and try again; nothing was signed or paid.`;
  if (result.gateTimeout) {
    const info = result.gateTimeout;
    const signature = info.queueSig ?? info.queueSignature ?? info.signature;
    const computation = info.computation ?? info.pendingClaim?.computation;
    const where = [signature ? `Signature ${signature}.` : null, computation ? `Computation ${computation}.` : null].filter(Boolean).join(" ");
    return `This read was paid and is pending. No callback arrived in time. ${where} Reading again pays the read fee again. This payment cannot be resumed into the note text. The Solana rent can be claimed back later. The read fee is not returned, except where the Australian Consumer Law requires.`.replace(/ +/g, " ").trim();
  }
  if (result.denied) return `The ${tier} gate refused: ${result.denied}.`;
  return `The ${tier} gate could not be reached. Try again later.`;
}
const sol = (lamports) => `${Number((lamports / 1e9).toFixed(6))} devnet SOL`;
const short = (key) => key ? `${key.slice(0, 4)}…${key.slice(-4)}` : "";
export function readFeeText(readFeeLamports = null) {
  return readFeeLamports == null ? "the MemoDue read fee (loading…)" : `the MemoDue read fee of ${sol(readFeeLamports)}`;
}
export function readFeeAmountText(readFeeLamports) {
  return sol(readFeeLamports);
}
export const READ_FEE_LOADING = "loading…";
export const READ_FEE_FAILED = "could not be read from the chain (reading is blocked)";
export function readFeeErrorText(reason = null, retrySecs = 15) {
  return `Read fee: could not be read from the chain${reason ? ` (${reason})` : ""}. Reading stays blocked until the fee is known; ${retrySecs ? `trying again in ${retrySecs} s` : "nothing was signed or paid. Try again in a moment"}.`;
}
function rentPhrase(lamports) {
  const n = rentSol(lamports);
  return n ? `about ${n} devnet SOL of Solana rent` : "Solana rent";
}
export function tier1CostText({ readLamports = NETWORK_AND_GATE_FEE_UPPER_LAMPORTS, frontLamports = null, readFeeLamports = null } = {}) {
  return `Reading costs ${readFeeText(readFeeLamports)} plus up to about ${sol(NETWORK_AND_GATE_FEE_UPPER_LAMPORTS)} in network and gate fees, paid by your wallet, with one wallet approval. Your wallet also pays ${rentPhrase(frontLamports)}, which comes back when you claim it after reading. If a read stalls, the read fee is not returned, and trying again pays it again. ${RENT_EXPLAINER} ${TIER1_GATE_FEE_NOTE}`;
}
export function tier1StepText(_step = 1, { readLamports = NETWORK_AND_GATE_FEE_UPPER_LAMPORTS, frontLamports = null, readFeeLamports = null } = {}) {
  const fee = readFeeLamports ? `${sol(readFeeLamports)} read fee, ` : "";
  return `Unlock the key: ${fee}up to about ${sol(NETWORK_AND_GATE_FEE_UPPER_LAMPORTS)} in network and gate fees plus ${rentPhrase(frontLamports)} you can claim back. Approve it in your wallet… ${TIER1_GATE_FEE_NOTE}`;
}
export function rentHeldText({ frontLamports = null } = {}) {
  const n = rentSol(frontLamports);
  const lead = n ? `About ${n} devnet SOL of Solana rent from this read is still held for you.` : "Solana rent from this read is still held for you.";
  return `${lead} Tap “Claim back Solana rent” now, or later on the reclaim page; it is saved in this browser and can also be found from your wallet's history.`;
}
