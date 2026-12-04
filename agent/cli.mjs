#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { closeSync, constants, fchmodSync, fstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { callTool, serverContext } from "./mcp.mjs";
import { redactNoteSecrets, resultJson } from "./result-json.mjs";
import { closeAgentRpc } from "./rpc.mjs";
export function cliGateDeps(opts, env = process.env) {
  return { ignoreGateStatus: opts["ignore-gate-status"], gateStatusOverride: env.MEMODUE_GATE_STATUS_OVERRIDE, gateForceDown: env.GATE_FORCE_DOWN };
}
export const CLI_USAGE = Object.freeze({ global: `usage: node agent/cli.mjs <command> [flags]
Commands:
  quote [--tier tier1] [--class human|agent] [--text <text> | --text-file <file>]
  create [--tier tier1] (--in <duration> | --at <ISO time>) [--readable <duration>] (--text <text> | --text-file <file>) [--reader <wallet>] [--allow-early-close] [--max-fee <lamports>] [--link-out <file>]
  status <account>
  read (<link> | --link-file <file>) [--claim-rent] [--max-fee <lamports>] [--out <file>] [--ignore-gate-status]
  claim-rent [--computation <account>] [--fee-payer <keypair>]
  close <account>
Keypairs come from the environment (MEMODUE_KEYPAIR, MEMODUE_READER_KEYPAIR), never from flags.
A value flag is written --flag <value> or --flag=<value>. A boolean flag is written --flag, or --flag=1, --flag=true, --flag=0, --flag=false.
An unknown flag stops the command and lists the valid flags. Nothing is fetched from the network and nothing is signed.
Exit codes: 0 success (status exits 0 for waiting, expired, or closed-or-missing); 1 a refusal; 2 an unexpected error.
node agent/cli.mjs --help
node agent/cli.mjs <command> --help`, quote: `usage: node agent/cli.mjs quote [--tier tier1] [--class human|agent]
Prints the live create fee, read fee, caps, readCostLamports, shortNoteRentLamports, shortNoteAccountLen, rentPerByteLamports and createTxLamports as JSON. shortNoteRentLamports is rent for a shortNoteAccountLen-byte note. rentPerByteLamports is the network rent-exempt rate (tombstoneLamports is the 0-byte minimum; a short note adds shortNoteAccountLen times this rate). A note's account is shortNoteAccountLen plus one byte per UTF-8 byte of text above the 13-byte short-note example. --text or --text-file also returns textNoteAccountLen and textNoteRentLamports for that text. createTxLamports is the create transaction's network fee (10,000 lamports at the time of writing), not the MemoDue create fee.`, create: `usage: node agent/cli.mjs create [--tier tier1] (--in <duration> | --at <ISO time>) [--readable <duration>] (--text <text> | --text-file <file>) [--reader <wallet>] [--allow-early-close] [--max-fee <lamports>] [--link-out <file>]
--in is how long until unlock (default 5m). --readable is the reading window after unlock (default 24h; status reports it as expiryUnix). --grace is an alias for --readable.
--allow-early-close lets any wallet close the note from its unlock time (set at create, cannot be changed later). Without it nobody, the creator included, can close the note before the reading window ends.
--max-fee is the most you agree to pay as the create fee. --link-out writes the secret link to a mode 0600 file only after the create is confirmed. A create that fails does not leave that file.`, status: `usage: node agent/cli.mjs status <account>
Address only. No key and no fee. Exits 0 when the status is fetched, including when phase is waiting, expired, or closed-or-missing. Exits 1 only if the status cannot be read.`, read: `usage: node agent/cli.mjs read (<link> | --link-file <file>) [--claim-rent] [--max-fee <lamports>] [--out <file>] [--ignore-gate-status]
--claim-rent claims the Solana rent this read holds (and any other unclaimed read rent of this wallet) in a later transaction.
--max-fee caps the read fee plus the read rent. Above that, nothing is signed.
--out writes the plaintext to a mode 0600 file and replaces the plaintext field in the JSON with a pointer to that file.
--ignore-gate-status is testing only: a read sent while the gate network status is not OK pays the MemoDue read fee, which is not refunded.
--ignore-gate-status is a boolean flag. A word after it is the note link, not a value. Only --ignore-gate-status=<value> sets a value, and that value is accepted only as ignore or check. MEMODUE_GATE_STATUS_OVERRIDE uses those same words (empty or unset follows the status page). GATE_FORCE_DOWN accepts devnet, mainnet, or both, comma-separated. Any other value refuses the read, charges no fee, and the error names that value. A note link is not repeated in the error.
The tools wait 180 seconds for the gate callback (MEMODUE_GATE_TIMEOUT_MS, milliseconds or a duration such as 180s). If none arrives the result is gate-timeout: the read was paid and is pending. A repeat read pays again.`, "claim-rent": `usage: node agent/cli.mjs claim-rent [--computation <account>] [--fee-payer <keypair>]
Returns the Solana rent a paid read holds. --computation is the computation account (for example from gate-timeout). Omit it to claim every unclaimed read of this wallet.
--fee-payer (or MEMODUE_KEYPAIR) pays the network fee. The original payer receives the lamports. Finding pending rent and confirming the claim can take about 80 seconds; the CLI prints progress on stderr while it prepares and confirms.`, close: `usage: node agent/cli.mjs close <account>
By default nobody, the creator included, can close a note before its reading window ends (--readable at create; status reports it as expiryUnix): close refuses, prints the end time and sends nothing. A note created with --allow-early-close can be closed by any wallet from its unlock time; the rent always goes to the creator.
Creator only. Returns the note rent, minus the permanent tombstone. Confirmation can take about 80 seconds; progress is printed on stderr.` });
export function helpTopic(command, opts = {}) {
  if (opts.help === true || opts.h === true) return CLI_USAGE[command] ? command : "global";
  if (!command || command === "help" || command === "--help" || command === "-h") return "global";
  return null;
}
export function writeLinkFile(path, contents, { trailingNewline = true } = {}) {
  if (constants.O_NOFOLLOW === void 0) throw new Error("link-out requires a platform with O_NOFOLLOW support");
  try {
    const fd2 = openSync(path, constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd2);
      if (!stat.isFile() || stat.nlink !== 1) throw new Error("link-out must be a regular file with no hard links");
    } finally {
      closeSync(fd2);
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 384);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("link-out must be a regular file with no hard links");
    fchmodSync(fd, 384);
    writeFileSync(fd, trailingNewline ? `${contents}
` : contents);
  } catch (error) {
    closeSync(fd);
    unlinkSync(tmp);
    throw error;
  }
  closeSync(fd);
  try {
    renameSync(tmp, path);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
    }
    throw error;
  }
}
export function applyLinkOut(body, { linkOut = null, isError = false } = {}) {
  if (!linkOut || isError || !body?.link) return { body, wrote: false };
  writeLinkFile(linkOut, body.link);
  return { body: { ...body, link: `(written to ${linkOut})` }, wrote: true };
}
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
    if (opts["max-fee"] !== void 0) args.maxFee = String(opts["max-fee"]);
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
  if (name === "memodue_create_gated_note") {
    body = applyLinkOut(body, { linkOut: parsed.opts["link-out"], isError: Boolean(result.isError) }).body;
  }
  if (name === "memodue_read_note") {
    body = applyTextOut(body, { out: parsed.opts.out, isError: Boolean(result.isError) }).body;
  }
  process.stdout.write(`${resultJson(body)}
`);
  await closeAgentRpc();
  process.exitCode = result.isError ? 1 : 0;
}
if (process.argv[1] && process.argv[1].endsWith("cli.mjs")) main().catch((e) => {
  process.stderr.write(`${redactNoteSecrets(e?.message ?? e)}
`);
  process.exit(2);
});
