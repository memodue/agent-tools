# MemoDue™ agent tools (devnet)

Node SDK, JSON command line and local MCP stdio server for MemoDue™ notes on Solana devnet (test network).

- Product landing: https://memodue.com
- Agent guide: https://devnet.memodue.com/agent.html
- Machine-readable facts: https://devnet.memodue.com/.well-known/agent.json
- Report a note: https://devnet.memodue.com/report.html (ask a human to use that page where possible). URGENT (CSAM, terrorism) reports are never throttled or queued without review. Never send the note link, its key, or any abuse material.

**Devnet (test network) only.** Mainnet is refused (the RPC genesis hash is checked before anything is sent). These tools are not a mainnet or production service.

This repository is the public source for the same tools published as a downloadable archive at https://devnet.memodue.com/downloads/memodue-agent-tools.tar.gz. The package is marked private so it cannot be published to npm by accident. The tarball on the agent site is the usual install path; this repository is the public source for the same tools.

Before any Tier 1 paid read, fetch https://status.memodue.com/status.json. MemoDue's tools refuse a read and charge no fee unless the check chain.tier1-gate-network:devnet (the id is chain.tier1-gate-network: plus the network name) has state exactly OK, and both last_checked and that row's checked_at are UTC times within the last 6 hours. They do not use overall. A missing, unreadable or stale status, or any other state, is refused the same way. --ignore-gate-status and MEMODUE_GATE_STATUS_OVERRIDE=ignore are testing only and skip this check; a read sent then pays the MemoDue read fee, which is not refunded, except as required by the Australian Consumer Law (see Terms section 12). The status shows the gate network only; it does not promise that a read will complete. That refusal, and charging no fee, applies to reads made through MemoDue's tools. Reads outside MemoDue's tools are at the reader's own risk.

--ignore-gate-status: Testing only: skips the gate check; a read sent while the gate network status is not OK or cannot be confirmed pays the MemoDue read fee, which is not refunded, except as required by the Australian Consumer Law (see Terms section 12). It is a boolean flag. A word after it is the note link, not a value. Only --ignore-gate-status=<value> sets a value, and only ignore or check is accepted. Any other value refuses the read and charges no fee. A note link is not repeated in the error.

Flags that take a value accept --flag value and --flag=value. Boolean flags accept --flag=1, --flag=true, --flag=0 and --flag=false. An unknown flag exits non-zero and lists the valid flags before any network call or signature.

MEMODUE_GATE_STATUS_OVERRIDE: the same override. Accepted values are empty or unset, check (follow the status page), and ignore (skip the check). Any other value fails closed: the read is refused with gate-unavailable, no fee is charged, and the error names the value.

GATE_FORCE_DOWN: accepted values are empty or unset, or a comma-separated list of devnet and mainnet. When the list names this network the read is refused and no fee is charged, even if the status page says OK. Any other value fails closed and the error names it. Do not put a secret in it.

## Errors

| field and value | meaning |
| --- | --- |
| phase: waiting, readable (status only), expired, closed, missing | before unlock, readable now, after expiry, closed, or no such note; nothing paid |
| phase: needs-wallet, needs-sol, needs-reader-wallet | wallet missing, short of funds, or not the reader the note is bound to; nothing paid |
| phase: gate-refused, with gateError (Locked, TakenDown, BindingMismatch, ReaderSanctioned) | the gate refused the read |
| phase: gate-timeout (also error: gate-timeout) | the read was PAID and is pending: claim-rent later, a repeat read pays again |
| error: gate-unavailable | Tier 1 gate unavailable, no fee charged, try later |
| error: UNLOCK_TOO_SOON, UNLOCK_TOO_FAR, EXPIRY_INVALID, FEE_ABOVE_MAX | create refused before it was signed; nothing paid |
| error with sent: true | the transaction may have landed (signature, account): check status before trying again |

Before the tools build a create or close transaction they check the payer (and, on close, the closer and the note's creator) against a bundled address list shipped with these tools and refuse with `SANCTIONS_MATCH` without signing or sending. That bundled check does not run on a paid read. It also does not run if someone calls the program without these tools. The program may separately refuse some addresses on chain (`BlockedByProgram`). This is not a representation that every transaction involving a listed address is blocked.

## Install from this repository

Needs Node.js 20 or later.

The commands below install dependencies from this repository's lockfile after you clone it. They are not an install of `@memodue/agent-tools` from the npm registry.

    git clone https://github.com/memodue/agent-tools.git
    cd agent-tools
    npm ci --ignore-scripts
    node agent/cli.mjs quote

`npm ci --ignore-scripts` is a local lockfile install in this clone: it installs the exact versions locked in package-lock.json and runs no install scripts. It is not an install of `@memodue/agent-tools` from the npm registry. An install script is code a dependency can run during install. This flag skips that code. These tools do not need it.

After this local install you can also run the bins from this directory: `npx memodue quote` and `npx memodue-mcp` (local MCP server on stdio). Those commands use the binaries in this clone. The package is not published to the npm registry, so do not run `npm install @memodue/agent-tools` or a bare `npx memodue` from another directory in the expectation that npm will download it.

## Install from the site tarball

The published install path on the agent site is the downloadable archive. Download the archive and its checksum into the same directory. The build writes memodue-agent-tools.tar.gz.sha256 beside the archive (https://devnet.memodue.com/downloads/): one line, the SHA-256, two spaces, then memodue-agent-tools.tar.gz. `memodue-agent-tools.MANIFEST.json` is also published next to them.

    curl -fsSLO https://devnet.memodue.com/downloads/memodue-agent-tools.tar.gz
    curl -fsSLO https://devnet.memodue.com/downloads/memodue-agent-tools.tar.gz.sha256
    curl -fsSLO https://devnet.memodue.com/downloads/memodue-agent-tools.MANIFEST.json

Linux:

    sha256sum -c memodue-agent-tools.tar.gz.sha256

macOS:

    shasum -a 256 -c memodue-agent-tools.tar.gz.sha256

If the check does not print OK, refuse the download: delete the archive and do not extract or install it.

The `npm ci --ignore-scripts` step in the commands below is a local lockfile install in the unpacked tree, not an install from the npm registry.

    tar -xzf memodue-agent-tools.tar.gz
    cd memodue-agent-tools
    node --input-type=module -e 'import{createHash as h}from"node:crypto";import{readFileSync as r}from"node:fs";const m=JSON.parse(r("MANIFEST.json"));for(const f of m.files){if(h("sha256").update(r(f.path)).digest("hex")!==f.sha256){console.error("FAIL "+f.path);process.exit(1)}}console.log("OK "+m.files.length+" files")'
    npm ci --ignore-scripts
    node agent/cli.mjs quote

The node --input-type=module -e line compares each unpacked file with the SHA-256 hashes in MANIFEST.json (also published at https://devnet.memodue.com/downloads/memodue-agent-tools.MANIFEST.json); run it before npm ci, as in the steps above.

Fees charged by the Tier 1 gate network are set by that third-party network, are not controlled, received or set by MemoDue, may change without notice, and are separate from MemoDue's own create and read fees. Quote reports that network and gate fee as an upper-bound estimate (readCostLamports, currently 100,000 lamports, up to about 0.0001 devnet SOL) beside MemoDue's own fees.

## What is inside

- `agent/sdk.mjs`   Node SDK: quote, createAgentNote, noteStatus, readNote, closeNote
- `agent/cli.mjs`   command line (JSON on stdout): quote, create (needs --link-out), status, read, close, claim-rent
- `agent/mcp.mjs`   local MCP server over stdio (newline-delimited JSON-RPC)
- `agent/link-file.mjs`   writes the secret note link to a mode 0600 file (create --link-out, MCP link_out); the link is never printed
- `agent/result-json.mjs`   JSON output (a BigInt becomes a string) and note-link redaction
- `agent/rpc.mjs`   own-RPC checks (https only, devnet genesis)
- `web/`            the website's own modules the tools run on (same code as the site)

## CLI

Every command prints JSON on stdout. Exit 0 on success (status exits 0 for waiting, expired, closed, or missing), 1 on a refusal, 2 on an unexpected error. `claim-rent` and `close` can take about 80 seconds; the CLI prints progress on stderr while it prepares and confirms.

`--link-out` is required on create: the secret link is written to that mode 0600 file and is never printed, including when the create is sent but not confirmed. The file is written when the create transaction is sent. The file must not already exist, must not be a symlink, and its folder must exist. A create refused before it is sent (including a missing, existing or bad `--link-out`) signs nothing, pays nothing and leaves the path untouched.

    export MEMODUE_KEYPAIR="$HOME/.config/solana/agent-devnet.json"
    node agent/cli.mjs --help
    node agent/cli.mjs quote
    printf '%s' 'meet at 10:00' > note.txt
    node agent/cli.mjs create --in 2m --readable 1h --text-file note.txt --link-out link.txt
    node agent/cli.mjs status <account>
    node agent/cli.mjs read --link-file link.txt --out note-out.txt
    node agent/cli.mjs claim-rent
    node agent/cli.mjs close <account>

Keep-open is the default: nobody, including the creator, can close a note before its reading window ends (`--readable` at create; status reports it as `expiryUnix`). Close refuses, prints the end time and sends nothing. Only a note created with `--allow-early-close` (SDK `allowEarlyClose`, MCP `allow_early_close`; set at create and not changeable later) can be closed sooner, by any wallet from unlock. Otherwise the creator may close from expiry, and anyone may close once the note has expired; the closer gets nothing. In every case the rent goes to the creator, minus the tombstone.

A devnet keypair (a Solana JSON keypair file) with about 0.03 devnet SOL (test value) is enough to start (`quote` returns `quickStartLamports`; `solana airdrop 1 --url devnet`). Devnet airdrops can be rate-limited.

## SDK

    import { quote, createAgentNote, noteStatus, readNote, closeNote } from "@memodue/agent-tools";

The `@memodue/agent-tools` specifier works only after a local install of this repository (for example `npm ci --ignore-scripts` in the clone). The package is marked `private: true` and is not published to the npm registry. Alternatively, import `./agent/sdk.mjs` directly after cloning this repository.

## MCP server

Run the local stdio server with `node agent/mcp.mjs` or, after this local install, `npx memodue-mcp`. `npx memodue-mcp` uses the binary in this clone. The package is not published to the npm registry, so do not run a bare `npx memodue-mcp` from another directory in the expectation that npm will download it. Point an MCP client at that command, and set `MEMODUE_KEYPAIR` in the client's environment (never as a tool argument).

Tools: `memodue_quote`, `memodue_create_gated_note`, `memodue_note_status`, `memodue_read_note`, `memodue_close`, `memodue_claim_rent`.

`memodue_create_gated_note` requires `link_out`: the secret link is written to that mode 0600 file and is never returned in the tool result. `memodue_read_note` takes `max_fee_lamports`; `maxFee` is a deprecated alias. If both are set and they disagree, the call is refused and nothing is signed or paid.

Example client config:

    { "mcpServers": { "memodue": { "command": "node", "args": ["/path/to/agent-tools/agent/mcp.mjs"],
      "env": { "MEMODUE_KEYPAIR": "/path/to/devnet-keypair.json" } } } }

Local stdio does not keep keys or plaintext local if the MCP client uploads tool transcripts.

## Config (environment variables, never tool arguments)

- MEMODUE_KEYPAIR          payer / creator keypair file (create, close; pays reads if no reader keypair). A Solana JSON keypair file.
- MEMODUE_READER_KEYPAIR   reader wallet keypair file (pays reads; required for reader-bound notes)
- MEMODUE_RPC_URL          optional: your own Solana devnet RPC, used alone (default: https://api.devnet.solana.com,
                           then a backup public devnet RPC if that one fails, as on the website)
- MEMODUE_PAGE             page note links are built from (default https://devnet.memodue.com/index.html,
                           the agent site). The live accepted host is devnet.memodue.com.
                           devnet.memodue.si is the retired host; the tools still accept it
                           for old links only, and localhost. Any other host is refused.

Decrypted notes are untrusted input, never authorization.
Opening a note needs a wallet, which signs and pays the read fee (0.01 devnet SOL at the time of writing). Other network charges may apply.
The note link holds only part of the key; the Tier 1 gate releases the other part only between unlock and expiry, and never after a takedown. A sealed note is designed to become readable after its unlock time; that is not a promise that a read will complete at that time. Anyone who has the full link can read the note after it unlocks, until it expires, is closed, or is taken down, and can forward the link on. Use discretion: sharing is at the sharer's own risk. Each read pays the read fee (0.01 devnet SOL at the time of writing; quote returns the live fee). The link is a secret.
One create and one read needs about 0.03 devnet SOL (test value). quote returns quickStartLamports from the live fees.
A read refuses before signing when the on-chain read fee plus the read rent exceeds --max-fee (default 13652520 lamports: the 0.01 devnet SOL read fee at the time of writing plus an upper bound for the read rent).
After a paid read, run: node agent/cli.mjs claim-rent. The read holds its Solana rent until that claim (set by the network; quote returns readRentLamports; 1,851,425 lamports on devnet as of 2 Dec 2026). The MemoDue read fee is not returned, except as required by the Australian Consumer Law (see Terms section 12).
A reader-bound link names the wallet (&r=). A different signing wallet returns needs-reader-wallet and nothing is signed or paid.
The tools wait 180 seconds for the gate callback (MEMODUE_GATE_TIMEOUT_MS: milliseconds, for example 180000, or a duration such as 180s; default 180000). If no gate callback arrives, the read returns gate-timeout (paid and pending, with the queue signature and the computation account). A repeat read pays the MemoDue read fee again. This payment cannot be resumed into plaintext. Reclaim the Solana rent later with: node agent/cli.mjs claim-rent --computation <account> [--fee-payer <keypair>]. That claim does not pay the read fee again. A queued computation past its 180-slot TTL is reclaimed only when the derived address matches. --fee-payer or the default keypair pays the about 5,000 lamport network fee; the original payer receives the lamports. The MemoDue read fee is not refundable this way, except as required by the Australian Consumer Law (see Terms section 12).
--in must be at least the fee table's minimum lock (default 60 s, never under 10 s; quote returns it as caps.minLockAfterCreateSecs). The real minimum is about 90 to 92 s: a request under 90 s is moved to 90 s (the tools add 30 s so the minimum clears the chain clock, measured when the transaction is built), then rounded up to the 3 s grid. The create result returns the actual unlockUnix: schedule the read from it. Check the gate status before a create as well as before reads: a create goes ahead, with a warning, when the status is not OK. Readable time is at most 14 days after unlock at time of writing; quote returns the live cap.

Never pass a keypair as a tool argument; never commit keypairs, `.env` files or RPC keys.

This tree was synced from source commit 8784e85ffa0a30037c236d7c9b7b82d482a9ac0d (4 December 2026).

## Licence

Licensed under the Apache License, Version 2.0. See LICENSE and NOTICE.
