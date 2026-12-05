import { CREATE_FEE_LAMPORTS, decodeFeeConfig, decodeOwnedNote, encodeAppend, encodeClose, ERROR_NAMES, feeConfigAddress, accountLen, CHUNK_LEN, splitCiphertext, TREASURY, TOMBSTONED } from "./codec.js";
import { assertKeepOpenAllowsClose, closeProgramRefusal, creatorCloseKeys, keeperCloseKeys } from "./close-rule.js";
import { ADDRESS_BLOCKED, BLOCKED_PRECHECK_TEXT, BLOCKED_TEXT, BLOCKLIST_ACCOUNTS_MISSING, blocklistKeys, checkBlockedOnChain, FROZEN_REFUSED_TEXT, isCreatorFrozen, LAYOUT_TEXT, RECIPIENT_SANCTIONED } from "./compliance-core.js";
import { applyComputeBudget, checkPriorityMicroLamports, COMPUTE_UNIT_LIMITS, DEFAULT_PRIORITY_MICROLAMPORTS } from "./compute-budget.js";
import { assertDevnetCluster, assertDevnetRpcUrl, DEVNET_RPC, assertDevnetConnection } from "./cluster.js";
import { CREATE_TX_CIPHERTEXT, createNoteKeys, encodeBegin, EXPIRY_INVALID, EXPIRY_TOO_FAR, FEE_ABOVE_MAX, FEE_TABLE_MISSING, FIRST_CHUNK_LEN, GATE_PAUSED, GATE_RETIRED, TLOCK_HEADER_INVALID, TLOCK_ROUND_MISMATCH, UNLOCK_TOO_FAR, UNLOCK_TOO_SOON } from "./gate-core.js";
import { createProgramId, LEGACY_PROGRAM_IDS, PROGRAM_ID, programRoute } from "./program-id.js";
import { refuseIfSanctioned } from "./sanctions.js";
import { devnetFetch } from "./rpc-failover.js";
function asBytes(bytes) {
  if (typeof Buffer !== "undefined") return Buffer.from(bytes);
  return bytes;
}
function guardDevnetConnection(connection) {
  assertDevnetConnection(connection);
}
export async function connectDevnet(web3, rpcUrl = DEVNET_RPC) {
  assertDevnetRpcUrl(rpcUrl);
  const connection = new web3.Connection(rpcUrl, { commitment: "confirmed", fetch: devnetFetch });
  const genesis = await connection.getGenesisHash();
  assertDevnetCluster(rpcUrl, genesis);
  return { connection, genesis, rpcUrl };
}
function payerPublicKey(payer) {
  if (!payer || !payer.publicKey) {
    throw new Error("payer public key missing");
  }
  return payer.publicKey;
}
function isLocalKeypair(payer) {
  return Boolean(payer && payer.secretKey);
}
async function sendAndConfirm(web3, connection, transaction, payer, extraSigners = [], budget = null, onSent = null, landed = false, onWait = null) {
  guardDevnetConnection(connection);
  transaction.feePayer = payerPublicKey(payer);
  const latest = await connection.getLatestBlockhash("confirmed");
  transaction.recentBlockhash = latest.blockhash;
  if (budget) {
    applyComputeBudget(web3, transaction, budget);
  }
  if (extraSigners.length) {
    transaction.partialSign(...extraSigners);
  }
  let raw;
  if (isLocalKeypair(payer)) {
    transaction.partialSign(payer);
    raw = transaction.serialize();
  } else if (typeof payer.signTransaction === "function") {
    const signed = await payer.signTransaction(transaction);
    raw = signed.serialize();
  } else {
    throw new Error("create, open, and close need a connected wallet");
  }
  const signature = await connection.sendRawTransaction(raw);
  if (onSent) onSent(signature);
  let confirmation;
  try {
    confirmation = await confirmSignature(connection, { signature, lastValidBlockHeight: latest.lastValidBlockHeight }, { onWait });
  } catch (error) {
    if (error && typeof error === "object" && !error.signature) error.signature = signature;
    throw error;
  }
  const failed = confirmedTransactionFailure(confirmation, { landed });
  if (failed) throw failed;
  return signature;
}
export const CONFIRM_POLL_MS = 2e3;
export const CONFIRM_HEIGHT_MS = 1e4;
export const CONFIRM_MAX_BACKOFF_MS = 16e3;
export const CONFIRM_MAX_WAIT_MS = 18e4;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function confirmSignature(connection, { signature, lastValidBlockHeight }, { commitment = "confirmed", pollMs = CONFIRM_POLL_MS, heightMs = CONFIRM_HEIGHT_MS, maxBackoffMs = CONFIRM_MAX_BACKOFF_MS, maxWaitMs = CONFIRM_MAX_WAIT_MS, now = () => Date.now(), wait = sleep, onWait = null, waitEveryMs = 1e4 } = {}) {
  const start = now();
  let delay = pollMs;
  let heightAt = -Infinity;
  let expired = false;
  let lastWaitAt = start;
  const announce = () => {
    if (typeof onWait !== "function") return;
    const elapsedMs = now() - start;
    if (elapsedMs - (lastWaitAt - start) < waitEveryMs) return;
    lastWaitAt = now();
    onWait({ signature, elapsedMs: lastWaitAt - start });
  };
  const withPulse = async (promise) => {
    if (typeof onWait !== "function") return promise;
    const done = Promise.resolve(promise);
    let settled = false;
    const finished = done.finally(() => {
      settled = true;
    });
    while (!settled) {
      await Promise.race([finished, wait(waitEveryMs)]);
      if (!settled) announce();
    }
    return finished;
  };
  for (; ; ) {
    await wait(delay);
    announce();
    try {
      const { context, value } = await withPulse(connection.getSignatureStatuses([signature], { searchTransactionHistory: true }));
      const status = value && value[0];
      if (status && (status.err || status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) {
        return { context, value: { err: status.err ?? null } };
      }
      if (expired && !status) {
        throw Object.assign(new Error(`Signature ${signature} has expired: block height exceeded.`), { name: "TransactionExpiredBlockheightExceededError" });
      }
      if (!expired && now() - heightAt >= heightMs) {
        heightAt = now();
        expired = await withPulse(connection.getBlockHeight(commitment)) > lastValidBlockHeight;
      }
      delay = pollMs;
    } catch (error) {
      if (error?.name === "TransactionExpiredBlockheightExceededError") throw error;
      delay = Math.min(delay * 2, maxBackoffMs);
    }
    if (now() - start > maxWaitMs) {
      throw new Error(`Signature ${signature} could not be confirmed in ${Math.round(maxWaitMs / 1e3)} s (the RPC did not answer); it may still have landed.`);
    }
  }
}
function noteKeys(web3, programId, note, payer) {
  return { programId, keys: [{ pubkey: note, isSigner: false, isWritable: true }, { pubkey: payer, isSigner: true, isWritable: false }] };
}
export class BlockedByProgram extends Error {
  constructor(message, code, cause = null) {
    super(message);
    this.name = "BlockedByProgram";
    this.code = code;
    if (cause) this.cause = cause;
  }
}
async function refuseIfBlockedOnChain(web3, connection, wallet, programId = PROGRAM_ID) {
  const check = await checkBlockedOnChain(web3, connection, wallet, programId);
  if (check.blocked) throw new BlockedByProgram(BLOCKED_PRECHECK_TEXT, "ADDRESS_BLOCKED");
}
export async function refuseIfFrozen(web3, connection, creator, programId = PROGRAM_ID) {
  if (await isCreatorFrozen(web3, connection, creator, programId)) throw new BlockedByProgram(FROZEN_REFUSED_TEXT, "RECIPIENT_SANCTIONED");
}
export function blocklistError(error) {
  const code = customErrorCode(error);
  if (code === ADDRESS_BLOCKED) return new BlockedByProgram(BLOCKED_TEXT, "ADDRESS_BLOCKED", error);
  if (code === RECIPIENT_SANCTIONED) return new BlockedByProgram(FROZEN_REFUSED_TEXT, "RECIPIENT_SANCTIONED", error);
  if (code === BLOCKLIST_ACCOUNTS_MISSING) return new BlockedByProgram(LAYOUT_TEXT, "BLOCKLIST_ACCOUNTS_MISSING", error);
  return error;
}
export async function fetchFeeConfig({ web3, connection, programId = PROGRAM_ID }) {
  guardDevnetConnection(connection);
  const pid = new web3.PublicKey(programId);
  const address = feeConfigAddress(pid, web3);
  const info = await connection.getAccountInfo(address, "confirmed");
  if (!info) {
    throw new Error("fee config account not found; initialize it on this cluster first");
  }
  if (!info.owner.equals(pid)) {
    throw new Error("fee config is not owned by the sealed-note program");
  }
  const decoded = decodeFeeConfig(new Uint8Array(info.data));
  return { address, ...decoded };
}
export { CREATE_FEE_LAMPORTS, TREASURY, feeConfigAddress };
function budgetFor(kind, priorityMicroLamports) {
  return { units: COMPUTE_UNIT_LIMITS[kind], microLamports: checkPriorityMicroLamports(priorityMicroLamports) };
}
export class GatedCreateRefused extends Error {
  constructor(message, code, cause = null) {
    super(message);
    this.name = "GatedCreateRefused";
    this.code = code;
    if (cause) this.cause = cause;
  }
}
export const LANDED_CREATE_NOTE = "The create failed on chain. The network fee was paid. No note was created. No service fee was taken.";
export const LANDED_APPEND_NOTE = "The write failed on chain. The network fee was paid. The note was not finished. No service fee was taken.";
function withLandedOutcome(message, landed) {
  if (!landed) return message;
  const tail = landed === "append" ? LANDED_APPEND_NOTE : LANDED_CREATE_NOTE;
  const stripped = String(message).replace(/ ?Nothing was signed or paid\.$/, "").replace(/ ?No create fee was taken\. Reload to see the current fee and try again\.$/, "").trimEnd();
  return `${stripped} ${tail}`;
}
function finishRefusal(error, landed) {
  if (!error || !landed) return error;
  error.message = withLandedOutcome(error.message, landed);
  return error;
}
export const PAYER_UNFUNDED = "PAYER_UNFUNDED";
export function isUnfundedPayerError(simulationErr, logs = []) {
  const e = simulationErr;
  if (e === "AccountNotFound" || e === "InsufficientFundsForFee") return true;
  if (e && typeof e === "object" && "InsufficientFundsForRent" in e) return true;
  const ix = e && typeof e === "object" ? e.InstructionError : null;
  if (!(ix && ix[1] && typeof ix[1] === "object" && ix[1].Custom === 1)) return false;
  return ix[0] === 0 || /Transfer: insufficient lamports/.test((logs || []).join("\n"));
}
export function unfundedPayerText(payerAddress = null, action = "create") {
  const who = payerAddress ? `The paying wallet ${payerAddress}` : "The paying wallet";
  const cmd = payerAddress ? `solana airdrop 1 ${payerAddress} --url devnet` : "solana airdrop 1 <wallet> --url devnet";
  return `${who} has no devnet SOL, or not enough for this ${action}. Fund it with devnet SOL from a devnet faucet (for example faucet.solana.com, or \`${cmd}\`) and try again. Nothing was signed or paid.`;
}
export function gatedCreateRefusal(simulationErr, logs = [], payerAddress = null, { landed = false } = {}) {
  if (isUnfundedPayerError(simulationErr, logs)) return finishRefusal(new GatedCreateRefused(unfundedPayerText(payerAddress, "create"), PAYER_UNFUNDED), landed);
  const err = simulationErr && simulationErr.InstructionError ? simulationErr.InstructionError[1] : simulationErr;
  const custom = err && typeof err === "object" && "Custom" in err ? err.Custom : null;
  const text = { [FEE_TABLE_MISSING]: ["FEE_TABLE_MISSING", "Gated notes are not priced on chain yet (the fee table is not set). Nothing was signed or paid."], [GATE_RETIRED]: ["GATE_RETIRED", "This gate is retired: it takes no new notes. A note that already exists stays locked until its reveal time. Nothing was signed or paid."], [GATE_PAUSED]: ["GATE_PAUSED", "New notes on this gate are paused for now. Nothing was signed or paid."], [UNLOCK_TOO_FAR]: ["UNLOCK_TOO_FAR", "The unlock is later than the on-chain fee table allows for Tier 1 notes (up to 30 days after creation at the time of writing). Nothing was signed or paid."], [EXPIRY_TOO_FAR]: ["EXPIRY_TOO_FAR", "The expiry is later than the on-chain fee table allows for Tier 1 notes (7 days after unlock by default). Nothing was signed or paid."], [UNLOCK_TOO_SOON]: ["UNLOCK_TOO_SOON", "The unlock is earlier than the fee table's minimum lock (60 seconds unless the fee authority set another value, and never under 10 seconds, by the Solana clock). Pick a later unlock time. Nothing was signed or paid."], [EXPIRY_INVALID]: ["EXPIRY_INVALID", "The expiry is earlier than the fee table's minimum reading time after unlock (1 hour unless the fee authority set another value, and never under 60 seconds). Nothing was signed or paid."], [TOMBSTONED]: ["TOMBSTONED", "This note address was closed before and cannot be reused. Make a new note (new link). Nothing was signed or paid."], [FEE_ABOVE_MAX]: ["FEE_ABOVE_MAX", "The create fee went up after it was shown to you, so the program refused to charge more than you agreed to. No create fee was taken. Reload to see the current fee and try again."], [TLOCK_HEADER_INVALID]: ["TLOCK_HEADER_INVALID", "The note's stored text does not start with a time-lock header for this chain, or the first part is too short to read. Nothing was signed or paid."], [TLOCK_ROUND_MISMATCH]: ["TLOCK_ROUND_MISMATCH", "The time-lock round in the note does not match its reveal time. Nothing was signed or paid."] }[custom];
  if (text) return finishRefusal(new GatedCreateRefused(text[1], text[0]), landed);
  const joined = (logs || []).join("\n");
  if (err === "InvalidInstructionData" || /invalid instruction data/i.test(joined) || /program that does not exist|ProgramAccountNotFound/i.test(joined + JSON.stringify(simulationErr ?? ""))) {
    return finishRefusal(new GatedCreateRefused("The MemoDue program on devnet does not take these notes (is the v1 program deployed?). Nothing was signed or paid.", "PROGRAM_NOT_UPGRADED"), landed);
  }
  return null;
}
async function simulateFirst(web3, connection, transaction, payer) {
  transaction.feePayer = payerPublicKey(payer);
  let result;
  for (let attempt = 0; attempt < 2; attempt++) {
    transaction.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
    const tx = new web3.Transaction({ feePayer: transaction.feePayer, recentBlockhash: transaction.recentBlockhash });
    tx.add(...transaction.instructions);
    result = await connection.simulateTransaction(tx);
    if (result.value.err !== "BlockhashNotFound") break;
  }
  const { err, logs } = result.value;
  if (!err) return;
  const refusal = gatedCreateRefusal(err, logs, transaction.feePayer?.toBase58?.() ?? null);
  if (refusal) throw refusal;
  const error = new Error(`create simulation failed: ${JSON.stringify(err)}`);
  error.logs = logs;
  throw error;
}
export async function writeGatedAccount({ web3, connection, payer, note, spec, ciphertext, priorityMicroLamports = DEFAULT_PRIORITY_MICROLAMPORTS, programId: programOverride = null, onSent = null, onWait = null }) {
  guardDevnetConnection(connection);
  if (!(ciphertext instanceof Uint8Array)) throw new Error("ciphertext must be bytes");
  checkPriorityMicroLamports(priorityMicroLamports);
  const programId = new web3.PublicKey(createProgramId(programOverride));
  await refuseIfSanctioned([{ role: "wallet", address: payerPublicKey(payer) }]);
  await refuseIfBlockedOnChain(web3, connection, payerPublicKey(payer), programId);
  const fee = await fetchFeeConfig({ web3, connection, programId });
  const single = ciphertext.length <= CREATE_TX_CIPHERTEXT;
  const chunks = single ? null : splitCiphertext(ciphertext, CHUNK_LEN, FIRST_CHUNK_LEN);
  const space = accountLen(ciphertext.length);
  const lamports = await connection.getMinimumBalanceForRentExemption(space);
  const keys = createNoteKeys(web3, { programId, note: note.publicKey, creator: payerPublicKey(payer), treasury: new web3.PublicKey(fee.treasury), blocklistKeys });
  const first = new web3.Transaction().add(web3.SystemProgram.createAccount({ fromPubkey: payerPublicKey(payer), newAccountPubkey: note.publicKey, lamports, space, programId }), new web3.TransactionInstruction({ programId, keys, data: asBytes(encodeBegin(spec, ciphertext.length, single ? ciphertext : chunks[0].bytes)) }));
  try {
    await simulateFirst(web3, connection, first, payer);
    const sent = onSent ? (signature) => onSent({ account: note.publicKey.toBase58(), signature }) : null;
    const signatures = [await sendAndConfirm(web3, connection, first, payer, [note], budgetFor("create", priorityMicroLamports), sent, "create", onWait)];
    if (!single) {
      let written = chunks[0].bytes.length;
      for (let i = 1; i < chunks.length; i++) {
        const transaction = new web3.Transaction().add(new web3.TransactionInstruction({ ...noteKeys(web3, programId, note.publicKey, payerPublicKey(payer)), data: asBytes(encodeAppend(written, chunks[i].bytes)) }));
        signatures.push(await sendAndConfirm(web3, connection, transaction, payer, [], budgetFor("append", priorityMicroLamports), null, "append", onWait));
        written += chunks[i].bytes.length;
      }
    }
    return { account: note.publicKey.toBase58(), programId: programId.toBase58(), signature: signatures[signatures.length - 1], signatures };
  } catch (error) {
    if (error instanceof GatedCreateRefused) throw error;
    if (error?.signature) error.account = note.publicKey.toBase58();
    throw gatedCreateRefusal(error?.simulationResponse?.err ?? null, error?.logs, payerPublicKey(payer).toBase58()) ?? blocklistError(error);
  }
}
export const ACCOUNT_NOT_FOUND = "ACCOUNT_NOT_FOUND";
export function isAccountNotFound(error) {
  return Boolean(error && error.code === ACCOUNT_NOT_FOUND);
}
export async function fetchSealedAccount({ web3, connection, account }) {
  guardDevnetConnection(connection);
  const info = await connection.getAccountInfo(new web3.PublicKey(account), "confirmed");
  if (!info) {
    const error = new Error("account not found on devnet");
    error.code = ACCOUNT_NOT_FOUND;
    throw error;
  }
  if (!programRoute(info.owner)) {
    const error = new Error("account is not owned by the sealed-note program");
    error.legacy = LEGACY_PROGRAM_IDS.includes(info.owner.toBase58());
    throw error;
  }
  return decodeOwnedNote(info.owner.toBase58(), new Uint8Array(info.data));
}
async function noteProgramId(web3, connection, account) {
  return (await fetchSealedAccount({ web3, connection, account })).programId;
}
export function creatorCloseInstruction(web3, { programId = PROGRAM_ID, note, creator }) {
  return new web3.TransactionInstruction({ programId: new web3.PublicKey(programId), keys: creatorCloseKeys(web3, { note, creator, programId }), data: asBytes(encodeClose()) });
}
export function customErrorCode(err) {
  if (!err) return null;
  if (typeof err === "object" && err.InstructionError) {
    const detail = err.InstructionError[1];
    return detail && typeof detail === "object" && "Custom" in detail ? Number(detail.Custom) : null;
  }
  const match = /custom program error:\s*0x([0-9a-f]+)/i.exec(String(err.message ?? err));
  return match ? parseInt(match[1], 16) : null;
}
export function confirmedTransactionFailure(confirmation, { landed = false } = {}) {
  if (!confirmation || typeof confirmation !== "object") return null;
  const txErr = confirmation.value && typeof confirmation.value === "object" && "err" in confirmation.value ? confirmation.value.err : "err" in confirmation ? confirmation.err : null;
  if (!txErr) return null;
  const mapped = gatedCreateRefusal(txErr, [], null, { landed });
  if (mapped) return attachInstructionError(mapped, txErr);
  const probe = Object.assign(new Error(`transaction confirmed and failed: ${typeof txErr === "string" ? txErr : JSON.stringify(txErr)}`), txErr && typeof txErr === "object" && txErr.InstructionError ? { InstructionError: txErr.InstructionError } : {});
  const blocked = blocklistError(probe);
  if (blocked !== probe) return attachInstructionError(finishRefusal(blocked, landed), txErr);
  const code = customErrorCode(probe);
  const name = code != null && ERROR_NAMES[code] ? ERROR_NAMES[code] : null;
  if (!name) {
    if (landed) probe.message = withLandedOutcome(probe.message, landed);
    return probe;
  }
  const error = new Error(`${name}: the transaction landed and the program rejected it (custom error ${code}).`);
  error.code = name;
  if (landed) error.message = withLandedOutcome(error.message, landed);
  return attachInstructionError(error, txErr);
}
function attachInstructionError(error, txErr) {
  if (txErr && typeof txErr === "object" && txErr.InstructionError) error.InstructionError = txErr.InstructionError;
  return error;
}
async function simulateCreatorClose(web3, connection, creatorKey, account, priorityMicroLamports, programId = PROGRAM_ID) {
  const transaction = new web3.Transaction().add(creatorCloseInstruction(web3, { programId, note: account, creator: creatorKey }));
  transaction.feePayer = creatorKey;
  const latest = await connection.getLatestBlockhash("confirmed");
  transaction.recentBlockhash = latest.blockhash;
  applyComputeBudget(web3, transaction, budgetFor("close", priorityMicroLamports));
  const result = await connection.simulateTransaction(transaction);
  const err = result && result.value ? result.value.err : null;
  if (!err) return 0;
  if (err === "AccountNotFound" || err === "InsufficientFundsForFee") throw new Error(unfundedPayerText(creatorKey.toBase58(), "close"));
  const code = customErrorCode(err);
  if (code === null) throw new Error(`close simulation failed: ${JSON.stringify(err)}`);
  return code;
}
export async function creatorCloseSealedAccount({ web3, connection, creator, account, priorityMicroLamports = DEFAULT_PRIORITY_MICROLAMPORTS, onSent = null, onWait = null, nowUnix = Math.floor(Date.now() / 1e3) }) {
  guardDevnetConnection(connection);
  checkPriorityMicroLamports(priorityMicroLamports);
  await refuseIfSanctioned([{ role: "wallet", address: payerPublicKey(creator) }]);
  const decoded = await fetchSealedAccount({ web3, connection, account });
  const creatorKey = payerPublicKey(creator);
  if (new web3.PublicKey(decoded.creator).toBase58() !== creatorKey.toBase58()) {
    throw new Error("only the creator wallet can close this note and get the rent back");
  }
  assertKeepOpenAllowsClose(decoded, nowUnix);
  const programId = decoded.programId;
  await refuseIfFrozen(web3, connection, creatorKey, programId);
  const code = await simulateCreatorClose(web3, connection, creatorKey, account, priorityMicroLamports, programId);
  if (code !== 0) {
    const mapped = closeProgramRefusal(code, decoded);
    if (mapped) throw mapped;
    throw blocklistError(new Error(`custom program error: 0x${code.toString(16)}`));
  }
  const signature = await closeSealedAccount({ web3, connection, creator, account, priorityMicroLamports, programId, onSent, onWait });
  return { signature, mode: "close" };
}
export async function closeSealedAccount({ web3, connection, creator, account, priorityMicroLamports = DEFAULT_PRIORITY_MICROLAMPORTS, programId = null, onSent = null, onWait = null }) {
  guardDevnetConnection(connection);
  checkPriorityMicroLamports(priorityMicroLamports);
  await refuseIfSanctioned([{ role: "wallet", address: payerPublicKey(creator) }]);
  const owner = programId ?? await noteProgramId(web3, connection, account);
  await refuseIfFrozen(web3, connection, payerPublicKey(creator), owner);
  const transaction = new web3.Transaction().add(creatorCloseInstruction(web3, { programId: owner, note: account, creator: payerPublicKey(creator) }));
  try {
    return await sendAndConfirm(web3, connection, transaction, creator, [], budgetFor("close", priorityMicroLamports), onSent, "close", onWait);
  } catch (error) {
    throw blocklistError(error);
  }
}
export async function keeperCloseSealedAccount({ web3, connection, closer, account, priorityMicroLamports = DEFAULT_PRIORITY_MICROLAMPORTS, nowUnix = Math.floor(Date.now() / 1e3) }) {
  guardDevnetConnection(connection);
  checkPriorityMicroLamports(priorityMicroLamports);
  await refuseIfSanctioned([{ role: "closer", address: payerPublicKey(closer) }]);
  const decoded = await fetchSealedAccount({ web3, connection, account });
  const programId = new web3.PublicKey(decoded.programId);
  const creator = new web3.PublicKey(decoded.creator);
  await refuseIfSanctioned([{ role: "creator", address: creator }]);
  await refuseIfFrozen(web3, connection, creator, programId);
  const transaction = new web3.Transaction().add(new web3.TransactionInstruction({ programId, keys: keeperCloseKeys(web3, { note: new web3.PublicKey(account), creator, programId }), data: asBytes(encodeClose()) }));
  try {
    return await sendAndConfirm(web3, connection, transaction, closer, [], budgetFor("keeper", priorityMicroLamports));
  } catch (error) {
    const mapped = closeProgramRefusal(customErrorCode(error), decoded);
    if (mapped) throw mapped;
    throw blocklistError(error);
  }
}
