import { NETWORK_AND_GATE_FEE_UPPER_LAMPORTS, TIER1_GATE_FEE_NOTE } from "./read-rent.js";
import { CLASS_HUMAN, combineKeys, decodeFeeTable, decodeGateState, EXPIRY_INVALID, EXPIRY_TOO_FAR, feeTableAddress, newExpiryError, spanText, tier1Caps, UNLOCK_TOO_FAR, UNLOCK_TOO_SOON } from "./gate-core.js";
import { alignToQuicknetGrid, decodeBase58Pubkey, decodeFeeConfig, feeConfigAddress, QUICKNET_PERIOD } from "./codec.js";
import { PROGRAM_ID } from "./program-id.js";
import { complianceAddress } from "./compliance-core.js";
import { gateUnavailableReason } from "./gate-config.js";
import { buildGatedReaderLink } from "./reader-core.js";
import { buildSealed, keyBinding, markedIv, REVISION_FILL, SEALED_FORMAT_2, SEALED_FORMAT_LEGACY, wordingHash } from "./sealed-format.js";
export const TIERS = Object.freeze({ tier1: { name: "Tier 1", flag: "tier1" } });
export const DEFAULT_READABLE_SECS = 24 * 3600;
export const CAP_MARGIN_SECS = 120;
export const LOCK_SAFETY_SECS = 30;
export const HUMAN_MIN_READABLE_SECS = 3600;
export function clampUnlock({ requestedUnix, nowUnix, feeTable = null }) {
  const { maxUnlockSecs, minLockSecs } = tierCaps(feeTable);
  const earliest = nowUnix + minLockSecs + LOCK_SAFETY_SECS;
  let unix = requestedUnix;
  if (Number.isFinite(unix) && unix >= nowUnix + minLockSecs && unix < earliest) unix = earliest;
  if (maxUnlockSecs == null || !(unix <= nowUnix + maxUnlockSecs)) return unix;
  return Math.min(unix, nowUnix + maxUnlockSecs - CAP_MARGIN_SECS - QUICKNET_PERIOD);
}
export function lamportsText(lamports) {
  const sol = lamports / 1e9;
  return `${Number(sol.toFixed(6))} devnet SOL`;
}
export async function fetchFeeTable({ web3, connection, programId = void 0 }) {
  try {
    const pid = new web3.PublicKey(programId ?? PROGRAM_ID);
    const [table, config] = await connection.getMultipleAccountsInfo([feeTableAddress(web3, pid), feeConfigAddress(pid, web3)], "confirmed");
    if (!table) return null;
    const createFeeLamports = config ? decodeFeeConfig(new Uint8Array(config.data)).createFeeLamports : null;
    return { ...decodeFeeTable(new Uint8Array(table.data)), createFeeLamports };
  } catch {
    return null;
  }
}
export async function fetchGateState({ web3, connection, programId = void 0 }) {
  try {
    const info = await connection.getAccountInfo(complianceAddress(web3, programId), "confirmed");
    return info ? decodeGateState(new Uint8Array(info.data)) : null;
  } catch {
    return null;
  }
}
export const GATE_RETIRED_REASON = "Retired: this gate takes no new notes. Existing notes still open.";
export const GATE_PAUSED_REASON = "Paused for new notes for now. Existing notes still open as normal.";
export function tierPrice(feeTable) {
  return { lamports: feeTable?.createFeeLamports ?? null, draft: false };
}
export function tierPriceText(feeTable) {
  const { lamports, draft } = tierPrice(feeTable);
  if (lamports == null) return "could not read the current create fee from the chain (your wallet shows the exact fee before you sign)";
  return `${lamportsText(lamports)} fee${draft ? " (draft price)" : ""} + rent, returned on close minus a small permanent tombstone`;
}
const hours = (secs) => `${Math.round(secs / 3600)} h`;
export { spanText };
const PLAN_REFUSAL_CODES = Object.freeze({ [UNLOCK_TOO_SOON]: "UNLOCK_TOO_SOON", [UNLOCK_TOO_FAR]: "UNLOCK_TOO_FAR", [EXPIRY_INVALID]: "EXPIRY_INVALID", [EXPIRY_TOO_FAR]: "EXPIRY_TOO_FAR" });
function refusedPlan(code, error) {
  return { ok: false, error, code };
}
export function refusePlan(plan) {
  const error = new Error(plan.error);
  error.code = plan.code;
  throw error;
}
export function planExpiry({ revealUnix, readableSecs, nowUnix, feeTable = null }) {
  const { maxUnlockSecs, maxGraceSecs, minLockSecs, minGraceSecs } = tierCaps(feeTable);
  if (!Number.isFinite(readableSecs) || readableSecs < minGraceSecs) {
    return refusedPlan("EXPIRY_INVALID", `Choose at least ${spanText(minGraceSecs)} of reading time after unlock.`);
  }
  if (!(revealUnix >= nowUnix + minLockSecs)) {
    return refusedPlan("UNLOCK_TOO_SOON", `Choose an unlock time in the future, at least ${spanText(minLockSecs)} after creating.`);
  }
  if (maxUnlockSecs != null && revealUnix > nowUnix + maxUnlockSecs - CAP_MARGIN_SECS) {
    return refusedPlan("UNLOCK_TOO_FAR", `Notes must unlock within ${spanText(maxUnlockSecs)} of creating. Pick an earlier unlock time.`);
  }
  const latest = revealUnix + maxGraceSecs - CAP_MARGIN_SECS;
  let expiryUnix = revealUnix + Math.floor(readableSecs);
  let clamped = false;
  if (expiryUnix > latest) {
    expiryUnix = latest;
    clamped = true;
  }
  const code = PLAN_REFUSAL_CODES[newExpiryError({ revealUnix, expiryUnix, nowUnix, maxUnlockSecs, maxGraceSecs, minLockSecs, minGraceSecs })];
  if (code === "UNLOCK_TOO_FAR") return refusedPlan(code, `Notes must unlock within ${spanText(maxUnlockSecs)} of creating.`);
  if (code === "EXPIRY_INVALID") {
    return refusedPlan(code, `Notes are readable for at most ${spanText(maxGraceSecs)} after unlock, so there is no room for ${spanText(minGraceSecs)} of reading time.`);
  }
  if (code === "EXPIRY_TOO_FAR") return refusedPlan(code, `That reading time is longer than this tier allows (${spanText(maxGraceSecs)} after unlock).`);
  return { ok: true, expiryUnix, clamped, error: null };
}
function readFeeRuleText(feeTable) {
  return feeTable?.readFee != null ? `the MemoDue read fee of ${lamportsText(feeTable.readFee)}` : "the MemoDue read fee (set by the fee authority, shown on the read page before you sign)";
}
export function tierRuleText(feeTable = null) {
  const { maxUnlockSecs, maxGraceSecs, minLockSecs, minGraceSecs } = tierCaps(feeTable);
  return `Unlock within ${spanText(maxUnlockSecs)} of creating (at least ${spanText(minLockSecs)} after creating). Readable for at least ${spanText(minGraceSecs)} and at most ${spanText(maxGraceSecs)} after unlock, then the gate stops releasing the key. A takedown stops it at once. Unlock and expiry follow the Solana chain clock, not your device. Each reader connects a Solana browser wallet, such as Phantom, and pays ${readFeeRuleText(feeTable)} plus up to about ${lamportsText(NETWORK_AND_GATE_FEE_UPPER_LAMPORTS)} in network and gate fees per read, plus a small Solana rent amount set by the network, which comes back when the reader claims it. ${TIER1_GATE_FEE_NOTE}`;
}
const randomKey = () => crypto.getRandomValues(new Uint8Array(32));
export async function createGatedNote({ web3, connection, payer, gateConfig, klass = CLASS_HUMAN, text, requestedUnix, readableSecs, reader = null, allowEarlyClose = false, nowUnix = Math.floor(Date.now() / 1e3), feeTable = null, pageHref, sealNote, wrapK2, writeGatedAccount, onStep = () => {
}, note = web3.Keypair.generate(), maxFeeLamports = void 0, programId = void 0, onSent = null, onWait = null, sealFormat = SEALED_FORMAT_LEGACY, publishWordingHash = false, formatRevision = REVISION_FILL }) {
  if (reader) reader = new web3.PublicKey(reader).toBase58();
  const maxFee = maxFeeLamports !== void 0 ? maxFeeLamports : tierPrice(feeTable).lamports;
  if (maxFee == null) throw new Error("could not read the current create fee from the chain, so the create cannot set its max fee; nothing was sent. Reload and try again.");
  const address = note.publicKey.toBase58();
  const k1 = randomKey();
  const k2 = randomKey();
  const key = await combineKeys(k1, k2, note.publicKey.toBytes());
  onStep("seal");
  const clampedUnix = clampUnlock({ requestedUnix, nowUnix, feeTable });
  const liftedForClock = clampedUnix > requestedUnix;
  const format2 = sealFormat === SEALED_FORMAT_2 || publishWordingHash === true;
  if (!format2 && sealFormat !== SEALED_FORMAT_LEGACY) throw new Error("unknown sealed format");
  let sealed;
  let published = null;
  if (format2) {
    const iv = markedIv();
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const binding = await keyBinding(key, note.publicKey.toBytes(), iv);
    const inner = buildSealed({ binding, salt, text, revision: formatRevision });
    if (publishWordingHash) published = await wordingHash(salt, text);
    salt.fill(0);
    sealed = await sealNote(inner, key, alignToQuicknetGrid(clampedUnix), { iv });
    if (!(sealed.iv instanceof Uint8Array) || sealed.iv.length !== iv.length || !sealed.iv.every((b, i) => b === iv[i])) throw new Error("the sealer did not use the sealed format 2 IV; nothing was sent");
  } else {
    sealed = await sealNote(text, key, alignToQuicknetGrid(clampedUnix));
  }
  const revealUnix = alignToQuicknetGrid(sealed.unlockUnix);
  const plan = planExpiry({ revealUnix, readableSecs, nowUnix, feeTable });
  if (!plan.ok) refusePlan(plan);
  onStep("wrap");
  const wrapped = await wrapK2(gateConfig, { note: address, k2, reader });
  onStep("write");
  const spec = { klass, revealUnix, expiryUnix: plan.expiryUnix, iv: sealed.iv, readerBound: Boolean(reader), allowEarlyClose: Boolean(allowEarlyClose), maxFeeLamports: maxFee };
  const link = reader ? `${buildGatedReaderLink(pageHref, address, k1, wrapped)}&r=${reader}` : buildGatedReaderLink(pageHref, address, k1, wrapped);
  let written;
  try {
    written = await writeGatedAccount({ web3, connection, payer, note, spec, ciphertext: sealed.ciphertext, ...programId ? { programId } : {}, ...onSent ? { onSent: (sent) => onSent({ ...sent, link }) } : {}, ...onWait ? { onWait } : {} });
  } catch (error) {
    if (error?.signature) Object.defineProperty(error, "link", { value: link, enumerable: false });
    throw error;
  }
  k2.fill(0);
  return { ...written, link, revealUnix, expiryUnix: plan.expiryUnix, clamped: plan.clamped, liftedForClock, round: sealed.round, maxFeeLamports: maxFee, ...format2 ? { sealFormat: SEALED_FORMAT_2 } : {}, ...published ? { wordingHash: published } : {} };
}
export const FEE_LOADING_TEXT = "reading the current fee from the chain…";
export const FEE_FAILED_TEXT = "could not read the current fee from the chain; reload to try again (your wallet shows the exact fee before you sign)";
export function tierOptions({ gateConfig, feeTable = null, gateState = null, feeTableState = null }) {
  return Object.entries(TIERS).map(([key, tier]) => {
    let reason = gateUnavailableReason(gateConfig);
    if (!reason && gateState?.retired) reason = GATE_RETIRED_REASON;
    if (!reason && gateState?.paused) reason = GATE_PAUSED_REASON;
    const placeholder = feeTable ? null : { loading: FEE_LOADING_TEXT, failed: FEE_FAILED_TEXT }[feeTableState] ?? null;
    return { key, name: tier.name, available: !reason, reason, priceText: placeholder ?? tierPriceText(feeTable) };
  });
}
export function tierCaps(feeTable = null) {
  return tier1Caps(feeTable);
}
export function capsText(feeTable = null) {
  const { maxUnlockSecs, maxGraceSecs, minLockSecs, minGraceSecs } = tierCaps(feeTable);
  return `Limits: unlock within ${spanText(maxUnlockSecs)} of creating (at least ${spanText(minLockSecs)} after creating), readable for at least ${spanText(minGraceSecs)} and at most ${spanText(maxGraceSecs)} after unlock.`;
}
export function validateTierChoice({ gateConfig, feeTable = null, gateState = null, key, requestedUnix, readableSecs, reader = "", nowUnix }) {
  const tier = TIERS[key];
  if (!tier) return { ok: false, error: "Choose the Tier 1 access option." };
  const option = tierOptions({ gateConfig, feeTable, gateState }).find((o) => o.key === key);
  if (!option.available) return { ok: false, error: `${tier.name}: ${option.reason}` };
  const wallet = (reader ?? "").trim();
  if (wallet) {
    try {
      decodeBase58Pubkey(wallet);
    } catch {
      return { ok: false, error: "The reader wallet is not a valid Solana address." };
    }
  }
  if (!Number.isFinite(requestedUnix)) return { ok: false, error: "Choose an unlock time in the future." };
  const unlockUnix = clampUnlock({ requestedUnix, nowUnix, feeTable });
  const plan = planExpiry({ revealUnix: unlockUnix, readableSecs, nowUnix, feeTable });
  if (!plan.ok) return { ok: false, error: plan.error, code: plan.code };
  return { ok: true, error: null, klass: CLASS_HUMAN, unlockUnix, expiryUnix: plan.expiryUnix, clamped: plan.clamped };
}
