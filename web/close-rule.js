import { INCOMPLETE_REFUND_DELAY, tombstoneAddress } from "./codec.js";
import { blocklistKeys } from "./compliance-core.js";
import { PROGRAM_ID } from "./program-id.js";
export function keeperCloseState(sealed, nowUnix) {
  const gate = sealed.gate ?? null;
  if (!gate) return { closable: false, reason: "unsupported", dueUnix: null };
  if (gate.takedown === 2) return { closable: true, reason: "due", dueUnix: gate.takedownAt };
  const dueUnix = sealed.complete === false ? sealed.revealUnix + INCOMPLETE_REFUND_DELAY : gate.expiryUnix;
  if (nowUnix < dueUnix) return { closable: false, reason: "not-due", dueUnix };
  return { closable: true, reason: "due", dueUnix };
}
export function creatorCloseState(sealed, nowUnix) {
  if (!sealed) return { closable: false, reason: "none", dueUnix: null };
  if (sealed.gate && sealed.gate.takedown === 2) return { closable: true, reason: "ready", dueUnix: null };
  if (sealed.complete === false) return { closable: true, reason: "ready", dueUnix: null };
  const dueUnix = finishedCloseUnix(sealed);
  return nowUnix >= dueUnix ? { closable: true, reason: "ready", dueUnix } : { closable: false, reason: "not-due", dueUnix };
}
export function finishedCloseUnix(sealed) {
  const gate = sealed?.gate ?? null;
  if (!gate || !gate.expiryUnix) return sealed?.revealUnix ?? null;
  return gate.allowEarlyClose ? sealed.revealUnix : gate.expiryUnix;
}
export function earlyCloseState(sealed, nowUnix) {
  if (!sealed || sealed.complete === false) return { early: false, endUnix: null };
  const gate = sealed.gate ?? null;
  if (!gate || gate.takedown === 2 || !gate.expiryUnix) return { early: false, endUnix: gate?.expiryUnix ?? null };
  return { early: !gate.allowEarlyClose && nowUnix < gate.expiryUnix, endUnix: gate.expiryUnix };
}
export const CLOSE_EARLY_ERROR = "close_early_refused";
function closeTimeUtc(unix) {
  return new Date(unix * 1e3).toISOString().replace(/\.\d+Z$/, "Z");
}
export function earlyCloseMessage(endUnix) {
  const utc = closeTimeUtc(endUnix);
  return `Not closed: this note stays open for anyone with the link until the end of its reading window (${utc}), and its rent can be reclaimed after that. Only a note created with --allow-early-close (MCP allow_early_close) can be closed sooner, by any wallet; that is set at create and cannot be changed later. Nothing was sent.`;
}
export function closeBeforeUnlockMessage(unlockUnix) {
  const utc = closeTimeUtc(unlockUnix);
  return `Not closed: this note has not unlocked yet. Close becomes available at ${utc}. Nothing was sent.`;
}
function namedCloseRefusal(message, extra = {}) {
  const error = new Error(message);
  error.code = CLOSE_EARLY_ERROR;
  Object.assign(error, extra);
  return error;
}
export function closeProgramRefusal(code, sealed) {
  if (code === 1) {
    const unlockUnix = sealed?.revealUnix ?? null;
    return namedCloseRefusal(closeBeforeUnlockMessage(unlockUnix ?? 0), { unlockUnix, programError: "RoundNotDue" });
  }
  if (code === 4) {
    if (sealed?.gate?.allowEarlyClose) {
      const unlockUnix = sealed?.revealUnix ?? null;
      return namedCloseRefusal(closeBeforeUnlockMessage(unlockUnix ?? 0), { unlockUnix, programError: "CloseNotDue" });
    }
    const endUnix = sealed?.gate?.expiryUnix ?? sealed?.revealUnix ?? null;
    return namedCloseRefusal(earlyCloseMessage(endUnix ?? 0), { readableEndUnix: endUnix, programError: "CloseNotDue" });
  }
  return null;
}
export function assertKeepOpenAllowsClose(sealed, nowUnix) {
  if (!sealed || sealed.complete === false) return;
  const gate = sealed.gate ?? null;
  if (gate && gate.takedown === 2) return;
  if (sealed.revealUnix != null && nowUnix < sealed.revealUnix) {
    throw namedCloseRefusal(closeBeforeUnlockMessage(sealed.revealUnix), { unlockUnix: sealed.revealUnix });
  }
  const { early, endUnix } = earlyCloseState(sealed, nowUnix);
  if (!early) return;
  throw namedCloseRefusal(earlyCloseMessage(endUnix), { readableEndUnix: endUnix });
}
export function creatorActions(sealed, { nowUnix, isCreator }) {
  if (!sealed || !isCreator) return { close: false };
  return { close: creatorCloseState(sealed, nowUnix).closable };
}
export function closeKeys(web3, { note, creator, creatorSigns, programId = PROGRAM_ID }) {
  const key = (value) => value instanceof web3.PublicKey ? value : new web3.PublicKey(value);
  return [{ pubkey: key(note), isSigner: false, isWritable: true }, { pubkey: key(creator), isSigner: Boolean(creatorSigns), isWritable: true }, ...blocklistKeys(web3, key(creator), programId), { pubkey: tombstoneAddress(web3, key(note), programId), isSigner: false, isWritable: true }];
}
export function creatorCloseKeys(web3, { note, creator, programId = PROGRAM_ID }) {
  return closeKeys(web3, { note, creator, creatorSigns: true, programId });
}
export function keeperCloseKeys(web3, { note, creator, programId = PROGRAM_ID }) {
  return closeKeys(web3, { note, creator, creatorSigns: false, programId });
}
export function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  if (s === 0) return "0 s";
  const days = Math.floor(s / 86400);
  const hours = Math.floor(s % 86400 / 3600);
  const minutes = Math.floor(s % 3600 / 60);
  const rest = s % 60;
  const parts = [];
  if (days) parts.push(`${days} d`);
  if (hours) parts.push(`${hours} h`);
  if (minutes) parts.push(`${minutes} min`);
  if (rest) parts.push(`${rest} s`);
  return parts.join(" ");
}
export function planKeeperCloses(entries, nowUnix, { decode, skip = [] } = {}) {
  const skipped = new Set(skip.map(String));
  const plan = [];
  for (const entry of entries) {
    if (skipped.has(String(entry.pubkey))) continue;
    let sealed;
    try {
      sealed = decode(entry.data);
    } catch {
      continue;
    }
    const state = keeperCloseState(sealed, nowUnix);
    if (!state.closable) continue;
    plan.push({ pubkey: String(entry.pubkey), creator: sealed.creator, dueUnix: state.dueUnix, lamports: entry.lamports });
  }
  return plan.sort((a, b) => a.dueUnix - b.dueUnix);
}
export function closeSplit({ noteLamports, tombLamports = 0 }) {
  const total = Math.max(0, Number(noteLamports) || 0);
  const tomb = Math.min(Math.max(0, Number(tombLamports) || 0), total);
  return { tomb, creator: total - tomb };
}
export function closeResultText({ split, sol, keeper = false, creatorLabel = "the creator" }) {
  const tomb = split.tomb > 0 ? ` ${sol(split.tomb)} devnet SOL stays on Solana as the note's permanent tombstone, which marks a closed note so its address can't be reused (MemoDue does not control, own or direct it).` : "";
  if (!keeper) return `Closed. ${sol(split.creator)} devnet SOL of rent went back to this wallet, which also paid the network fee (about 0.000005 devnet SOL) for the close.${tomb}`;
  return `Closed. ${sol(split.creator)} devnet SOL of rent went back to the creator ${creatorLabel}. You get nothing for closing.${tomb}`;
}
export function afterCloseText() {
  return "The account is gone, so the gate no longer releases its key part: the link cannot be read any more.";
}
