# CLAUDE.md

Read [`AGENTS.md`](AGENTS.md). It is the operating guide for this repo and it covers all three cases: installing snagboard into a host app, working the board as an agent, and changing snagboard itself.

Quick orientation:

- **What this is:** a feedback tab plus a board split into what an agent can fix and what needs a human. Data lives in the host app's own database. No cloud, no account.
- **The whole type surface:** [`src/types.ts`](src/types.ts). That file plus the README is the entire system.
- **Every default and every deliberate non-option:** [`docs/configuration.md`](docs/configuration.md).
- **The agent loop:** `npx snag next --json` → fix it → `npx snag done <id> -m "..."`.

Three rules that are load-bearing, spelled out in AGENTS.md Part 3:

1. Access control lives in `src/server/index.ts` and nowhere else.
2. `AttachmentRef` is opaque outside the store that minted it.
3. No model in the capture path, ever.
