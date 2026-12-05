#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { writeLinkFile } from "./link-file.mjs";
import { callTool, serverContext } from "./mcp.mjs";
import { redactNoteSecrets, resultJson } from "./result-json.mjs";
import { closeAgentRpc } from "./rpc.mjs";
export function cliGateDeps(opts, env = process.env) {
  return { ignoreGateStatus: opts["ignore-gate-status"], gateStatusOverride: env.MEMODUE_GATE_STATUS_OVERRIDE, gateForceDown: env.GATE_FORCE_DOWN };
}
export const CLI_USAGE = Object.freeze({ global: `usage: node agent/cli.mjs <command> [flags]
Commands:
  quote [--tier tier1] [--class human|agent] [--text <text> | --text-file <file>]
  create [--tier tier1] (--in <duration> | --at <ISO time>) [--readable <duration>] (--text <text> | --text-file <file>) [--reader <wallet>] [--allow-early-close] [--max-fee <lamports>] --link-out <file>
  status <account>
  read (<link> | --link-file <file>) [--claim-rent] [--max-fee <lamports>] [--out <file>] [--ignore-gate-status]
  claim-rent [--computation <account>] [--fee-payer <keypair>]
  close <account>
Keypairs come from the environment (MEMODUE_KEYPAIR, MEMODUE_READER_KEYPAIR), never from flags.
A value flag is written --flag <value> or --flag=<value>. A boolean flag is written --flag, or --flag=1, --flag=true, --flag=0, --flag=false.
An unknown flag stops the command and lists the valid flags. Nothing is fetched from the network and nothing is signed.
Exit codes: 0 success (status exits 0 for waiting, expired, closed, or missing); 1 a refusal; 2 an unexpected error.
node agent/cli.mjs --help
node agent/cli.mjs <command> --help`, quote: `usage: node agent/cli.mjs quote [--tier tier1] [--class human|agent]
Prints the live create fee, read fee, caps, readCostLamports, shortNoteRentLamports, shortNoteAccountLen, rentPerByteLamports and createTxLamports as JSON. shortNoteRentLamports is rent for a shortNoteAccountLen-byte note. rentPerByteLamports is the network rent-exempt rate (tombstoneLamports is the 0-byte minimum; a short note adds shortNoteAccountLen times this rate). A note's account is shortNoteAccountLen plus one byte per UTF-8 byte of text above the 13-byte short-note example. --text or --text-file also returns textNoteAccountLen and textNoteRentLamports for that text. createTxLamports is the create transaction's network fee (10,000 lamports at the time of writing), not the MemoDue create fee.`, create: `usage: node agent/cli.mjs create [--tier tier1] (--in <duration> | --at <ISO time>) [--readable <duration>] (--text <text> | --text-file <file>) [--reader <wallet>] [--allow-early-close] [--max-fee <lamports>] --link-out <file>
--in is how long until unlock (default 5m). --readable is the reading window after unlock (default 24h; status reports it as expiryUnix). --grace is an alias for --readable.
--allow-early-close lets any wallet close the note from its unlock time (set at create, cannot be changed later). Without it nobody, the creator included, can close the note before the reading window ends.
--max-fee is the most you agree to pay as the create fee. --link-out is required: the secret link is written to that mode 0600 file and is never printed, also when the create is sent but not confirmed. The file is written when the create transaction is sent. The file must not already exist, must not be a symlink, and its folder must exist. A create refused before it is sent (including a missing, existing or bad --link-out) signs nothing, pays nothing and leaves the path untouched.`, status: `usage: node agent/cli.mjs status <account>
Address only. No key and no fee. Prints JSON: phase, times as epoch seconds and ISO 8601 UTC (unlockAt, expiryAt = Reading window ends, closableFrom, serverNow), secondsToUnlock and secondsToExpiry (null once past), readWindowSecs, allowEarlyClose (true: anyone can close the note from its unlock time) and closeRule. A one-line summary goes to stderr. Phases: waiting, readable, expired, closed, missing, taken-down, suspended, unfinished, unsupported, unreadable, no-key, gate-off. Exits 0 when the status is fetched, including when phase is waiting, expired, closed, or missing. Exits 1 only if the status cannot be read.`, read: `usage: node agent/cli.mjs read (<link> | --link-file <file>) [--claim-rent] [--max-fee <lamports>] [--out <file>] [--ignore-gate-status]
--claim-rent claims the Solana rent this read holds (and any other unclaimed read rent of this wallet) in a later transaction.
--max-fee caps the read fee plus the read rent. Above that, nothing is signed.
--out writes the plaintext to a mode 0600 file and replaces the plaintext field in the JSON with a pointer to that file.
--ignore-gate-status is testing only: a read sent while the gate network status is not OK pays the MemoDue read fee, which is not refunded.
--ignore-gate-status is a boolean flag. A word after it is the note link, not a value. Only --ignore-gate-status=<value> sets a value, and that value is accepted only as ignore or check. MEMODUE_GATE_STATUS_OVERRIDE uses those same words (empty or unset follows the status page). GATE_FORCE_DOWN accepts devnet, mainnet, or both, comma-separated. Any other value refuses the read, charges no fee, and the error names that value. A note link is not repeated in the error.
The tools wait 180 seconds for the gate callback (MEMODUE_GATE_TIMEOUT_MS, milliseconds or a duration such as 180s). If none arrives the result is gate-timeout: the read was paid and is pending. A repeat read pays again.`, "claim-rent": `usage: node agent/cli.mjs claim-rent [--computation <account>] [--fee-payer <keypair>]
Returns the Solana rent a paid read holds. --computation is the computation account (for example from gate-timeout). Omit it to claim every unclaimed read of this wallet.
--fee-payer (or MEMODUE_KEYPAIR) pays the network fee. The original payer receives the lamports. Finding pending rent and confirming the claim can take about 80 seconds; the CLI prints progress on stderr while it prepares and confirms.`, close: `usage: node agent/cli.mjs close <account>
A note stays open until its reading window ends (--readable at create; status reports it as expiryUnix). Before then nobody, the creator included, can close it: close refuses, prints the end time and sends nothing. The exception is a note created with --allow-early-close: any wallet can close it from its unlock time. After expiry any wallet can close it. Either way the rent, minus the permanent tombstone, goes back to the creator; the closer pays only the network fee and gets nothing. Confirmation can take about 80 seconds; progress is printed on stderr.` });
export function helpTopic(command, opts = {}) {
  if (opts.help === true || opts.h === true) return CLI_USAGE[command] ? command : "global";
  if (!command || command === "help" || command === "--help" || command === "-h") return "global";
  return null;
}
export function statusSummaryLine(body) {
  if (!body.unlockAt) return `memodue: status ${body.phase}`;
  const close = body.allowEarlyClose === true ? "anyone can close it from unlock" : body.allowEarlyClose === false ? "no early close" : "read only here";
  return `memodue: status ${body.phase}; unlocks ${body.unlockAt}; Reading window ends ${body.expiryAt}; ${close}`;
}
export { writeLinkFile };
export function applyTextOut(body, { out = null, isError = false, field = "plaintext" } = {}) {
  if (!out || isError || body?.[field] == null) return { body, wrote: false };
  writeLinkFile(out, body[field], { trailingNewline: false });
  return { body: { ...body, [field]: `(written to ${out})` }, wrote: true };
}
const COMMAND_FLAGS = Object.freeze({ quote: { value: ["tier", "class", "text", "text-file"], bool: ["help", "h"] }, create: { value: ["tier", "in", "at", "readable", "grace", "text", "text-file", "reader", "max-fee", "link-out"], bool: ["help", "h", "allow-early-close"] }, status: { value: ["account"], bool: ["help", "h"] }, read: { value: ["link-file", "max-fee", "out"], inline: ["ignore-gate-status"], bool: ["help", "h", "claim-rent"] }, "claim-rent": { value: ["computation", "fee-payer"], bool: ["help", "h"] }, close: { value: ["account"], bool: ["help", "h"] } });
const BOOL_TRUE = /* @__PURE__ */ new Set(["1", "true"]);
const BOOL_FALSE = /* @__PURE__ */ new Set(["0", "false"]);
function flagError(message) {
  const error = new Error(message);
  error.code = "bad-flag";
  return error;
}
function flagSpec(command) {
  return COMMAND_FLAGS[command] ?? { value: [], optional: [], bool: ["help", "h"] };
}
function validFlagList(spec) {
  const names = [...spec.value, ...spec.inline ?? [], ...spec.bool].filter((name) => name !== "h").map((name) => `--${name}`);
  if (spec.bool.includes("h")) names.push("-h");
  return names;
}
function parseBool(flag, raw) {
  const value = String(raw).toLowerCase();
  if (BOOL_TRUE.has(value)) return true;
  if (BOOL_FALSE.has(value)) return false;
  throw flagError(`--${flag} is a boolean flag: use it alone, or --${flag}=1, --${flag}=true, --${flag}=0, --${flag}=false`);
}
export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const spec = flagSpec(command);
  const valueFlags = new Set(spec.value);
  const inlineFlags = new Set(spec.inline ?? []);
  const boolFlags = new Set(spec.bool);
  const known = /* @__PURE__ */ new Set([...valueFlags, ...inlineFlags, ...boolFlags]);
  const opts = { _: [] };
  const usage = CLI_USAGE[command] ?? CLI_USAGE.global;
  const rejectUnknown = (name) => {
    throw flagError(`unknown flag ${name}
valid flags: ${validFlagList(spec).join(" ")}
${usage}`);
  };
  const takesNext = (token) => token !== void 0 && !token.startsWith("--") && token !== "-h";
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (token === "-h") {
      opts.h = true;
      continue;
    }
    if (!token.startsWith("--")) {
      if (token.startsWith("-")) rejectUnknown(token);
      opts._.push(token);
      continue;
    }
    let name = token.slice(2);
    let inline;
    const eq = name.indexOf("=");
    if (eq !== -1) {
      inline = name.slice(eq + 1);
      name = name.slice(0, eq);
    }
    if (!name || !known.has(name)) rejectUnknown(name ? `--${name}` : token);
    if (boolFlags.has(name)) {
      if (inline === void 0) opts[name] = true;
      else if (inline === "") throw flagError(`--${name} needs a boolean value: 1, true, 0 or false`);
      else opts[name] = parseBool(name, inline);
      continue;
    }
    if (inlineFlags.has(name)) {
      if (inline !== void 0) {
        if (inline === "") throw flagError(`--${name} needs a value`);
        opts[name] = inline;
      } else opts[name] = true;
      continue;
    }
    let value = inline;
    if (value === void 0) {
      if (!takesNext(rest[i + 1])) throw flagError(`--${name} needs a value
${usage}`);
      value = rest[++i];
    }
    if (value === "") throw flagError(`--${name} needs a value
${usage}`);
    opts[name] = value;
  }
  return { command, opts };
}
export function toolCall({ command, opts }) {
  const help = helpTopic(command, opts);
  if (help) {
    const error = new Error(CLI_USAGE[help]);
    error.code = "help";
    throw error;
  }
  if (command === "quote") {
    const text = opts["text-file"] ? readFileSync(opts["text-file"], "utf8") : opts.text;
    return ["memodue_quote", { tier: opts.tier ?? "tier1", ...opts.class ? { class: opts.class } : {}, ...text !== void 0 ? { text } : {} }];
  }
  if (command === "status") return ["memodue_note_status", { account: opts._[0] ?? opts.account }];
  if (command === "read") {
    const args = { link: opts["link-file"] ? readFileSync(opts["link-file"], "utf8").trim() : opts._[0] };
    if (opts["claim-rent"]) args.claim_rent = true;
    if (opts["max-fee"] !== void 0) args.max_fee_lamports = String(opts["max-fee"]);
    return ["memodue_read_note", args];
  }
  if (command === "claim-rent") return ["memodue_claim_rent", { ...opts.computation ? { computation: String(opts.computation) } : {} }];
  if (command === "close") return ["memodue_close", { account: opts._[0] ?? opts.account }];
  if (command === "create") {
    const text = opts["text-file"] ? readFileSync(opts["text-file"], "utf8") : opts.text;
    const args = { text, tier: opts.tier ?? "tier1" };
    if (opts.in) args.unlock_in = opts.in;
    if (opts.at) args.unlock_at = opts.at;
    const window = opts.readable ?? opts.grace;
    if (opts.readable && opts.grace && opts.readable !== opts.grace) {
      throw new Error("--readable and --grace must be the same duration when both are set");
    }
    if (window) args.readable_for = window;
    if (opts.reader) args.reader = opts.reader;
    if (opts["allow-early-close"]) args.allow_early_close = true;
    if (opts["max-fee"] !== void 0) args.max_fee_lamports = String(opts["max-fee"]);
    if (opts["link-out"]) args.link_out = String(opts["link-out"]);
    return ["memodue_create_gated_note", args];
  }
  throw new Error(`unknown command: ${command}
${CLI_USAGE.global}`);
}
async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  let name, args;
  try {
    [name, args] = toolCall(parsed);
  } catch (e) {
    if (e.code === "help") {
      process.stdout.write(`${e.message}
`);
      process.exit(0);
    }
    throw e;
  }
  if (name === "memodue_create_gated_note" && !args.link_out) {
    throw flagError(`create needs --link-out <file>: the secret note link is written there (mode 0600) and is never printed. Nothing was signed or paid.
${CLI_USAGE.create}`);
  }
  const ctx = await serverContext();
  if (parsed.command === "claim-rent" && parsed.opts["fee-payer"]) {
    const { loadKeypair } = await import("./sdk.mjs");
    ctx.feePayer = loadKeypair(String(parsed.opts["fee-payer"]));
  }
  ctx.deps = { ...cliGateDeps(parsed.opts), onGateWarning: (warning) => process.stderr.write(`${redactNoteSecrets(warning)}
`), onPrepareWait: ({ elapsedMs, op = "claim-rent" }) => {
    const sec = Math.round((elapsedMs ?? 0) / 1e3);
    const suffix = sec === 0 ? "preparing…" : `preparing (${sec}s)…`;
    process.stderr.write(`memodue: ${op}: ${suffix}
`);
  }, onSent: ({ account, signature, op = "create" }) => {
    const what = account ? `${op} sent ${signature}; note account ${account}` : `${op} sent ${signature}`;
    process.stderr.write(`memodue: ${what}; confirming…
`);
  }, onConfirmWait: ({ signature, elapsedMs }) => {
    const sec = Math.round((elapsedMs ?? 0) / 1e3);
    process.stderr.write(`memodue: still confirming ${signature} (${sec}s)…
`);
  } };
  const result = await callTool(name, args, ctx);
  let body = JSON.parse(result.content[0].text);
  if (name === "memodue_read_note") {
    body = applyTextOut(body, { out: parsed.opts.out, isError: Boolean(result.isError) }).body;
  }
  process.stdout.write(`${resultJson(body)}
`);
  if (name === "memodue_note_status" && !result.isError) process.stderr.write(`${statusSummaryLine(body)}
`);
  await closeAgentRpc();
  process.exitCode = result.isError ? 1 : 0;
}
if (process.argv[1] && process.argv[1].endsWith("cli.mjs")) main().catch((e) => {
  process.stderr.write(`${redactNoteSecrets(e?.message ?? e)}
`);
  process.exit(2);
});
