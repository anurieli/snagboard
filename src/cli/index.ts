#!/usr/bin/env node
// ============================================================================
// THE CLI: how an agent works the board.
// ============================================================================
// Two transports, picked automatically:
//
//   local   `.snag/` exists in the working directory, so read and write it
//           directly. No server running, no token, no network. This is the
//           common case while you are building: the agent and the app are on
//           the same machine.
//
//   remote  `SNAG_URL` is set, so talk HTTP to a mounted handler using
//           `SNAG_TOKEN` as the agent bearer token.
//
// Every command takes `--json`, and agents should always pass it: the human
// output is for humans and its shape is not a contract.
// ============================================================================

import { existsSync } from "node:fs";
import path from "node:path";
import { fileStore } from "../stores/file.js";
import { runInit } from "./init.js";
import type { Snag, SnagFilter, SnagLane, SnagStatus, SnagStore, SnagType } from "../types.js";
import { newId } from "../core/id.js";
import { holdRemaining } from "../core/hold.js";

// ── Argument parsing ────────────────────────────────────────────────────────
interface Args {
  command: string;
  positional: string[];
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): Args {
  const [command = "help", ...rest] = argv;
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (next && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else if (token.startsWith("-m")) {
      flags.message = rest[++i] ?? "";
    } else {
      positional.push(token);
    }
  }
  return { command, positional, flags };
}

const args = parseArgs(process.argv.slice(2));
const wantsJson = Boolean(args.flags.json);

function out(human: string, data?: unknown) {
  if (wantsJson) console.log(JSON.stringify(data ?? { ok: true }, null, 2));
  else console.log(human);
}
function fail(message: string, code = 1): never {
  if (wantsJson) console.log(JSON.stringify({ error: message }, null, 2));
  else console.error(`snag: ${message}`);
  process.exit(code);
}

// ── Transport ───────────────────────────────────────────────────────────────
interface Transport {
  kind: "local" | "remote";
  describe: string;
  list(filter: SnagFilter): Promise<Snag[]>;
  get(id: string): Promise<Snag | null>;
  setStatus(id: string, status: SnagStatus): Promise<Snag | null>;
  setLane(id: string, lane: SnagLane): Promise<Snag | null>;
  comment(id: string, body: string): Promise<Snag | null>;
}

function localTransport(dir: string): Transport {
  const store: SnagStore = fileStore({ dir });
  const author = String(args.flags.as ?? process.env.SNAG_AGENT_NAME ?? "agent");

  const patchStatus = async (id: string, status: SnagStatus) => {
    const patch: Partial<Snag> = { status };
    if (status === "claimed") {
      patch.claimedBy = author;
      patch.claimedAt = Date.now();
    }
    if (status === "done") patch.doneAt = Date.now();
    if (status === "open") {
      patch.claimedBy = undefined;
      patch.claimedAt = undefined;
      patch.doneAt = undefined;
    }
    return store.update(id, patch);
  };

  return {
    kind: "local",
    describe: `local (${dir})`,
    list: (filter) => store.list(filter),
    get: (id) => store.get(id),
    setStatus: patchStatus,
    setLane: (id, lane) =>
      store.update(id, { lane, laneReason: `moved by ${author}`, lanePinned: true }),
    comment: (id, body) =>
      store.addComment(id, { id: newId(), at: Date.now(), author, authorId: `agent:${author}`, body }),
  };
}

function remoteTransport(baseUrl: string, token: string | undefined): Transport {
  const base = baseUrl.replace(/\/$/, "");
  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(init.headers as Record<string, string>),
      },
    });
    if (!response.ok) {
      throw new Error(`${response.status} ${(await response.text()).slice(0, 200)}`);
    }
    return (await response.json()) as T;
  }
  return {
    kind: "remote",
    describe: `remote (${base})`,
    async list(filter) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(filter)) {
        if (value !== undefined) params.set(key, String(value));
      }
      const query = params.toString();
      return (await call<{ items: Snag[] }>(`/items${query ? `?${query}` : ""}`)).items;
    },
    async get(id) {
      try {
        return (await call<{ snag: Snag }>(`/items/${id}`)).snag;
      } catch {
        return null;
      }
    },
    async setStatus(id, status) {
      return (
        await call<{ snag: Snag }>(`/items/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ status }),
        })
      ).snag;
    },
    async setLane(id, lane) {
      return (
        await call<{ snag: Snag }>(`/items/${id}`, { method: "PATCH", body: JSON.stringify({ lane }) })
      ).snag;
    },
    async comment(id, body) {
      return (
        await call<{ snag: Snag }>(`/items/${id}/comments`, {
          method: "POST",
          body: JSON.stringify({ body }),
        })
      ).snag;
    },
  };
}

function resolveTransport(): Transport {
  const dir = path.resolve(String(args.flags.dir ?? process.env.SNAG_DIR ?? ".snag"));
  const url = args.flags.url ? String(args.flags.url) : process.env.SNAG_URL;
  if (url) return remoteTransport(url, process.env.SNAG_TOKEN);
  if (existsSync(dir)) return localTransport(dir);
  fail(
    `no board found. Either run this where \`.snag/\` lives, pass --dir, or set SNAG_URL (and SNAG_TOKEN) to reach a mounted handler.`,
  );
}

// ── Rendering ───────────────────────────────────────────────────────────────
const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";
const RESET = "\x1b[0m";
const paint = (code: string, text: string) => (process.stdout.isTTY ? `${code}${text}${RESET}` : text);

function age(at: number): string {
  const seconds = Math.max(1, Math.round((Date.now() - at) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h`;
  return `${Math.round(seconds / 86400)}d`;
}

function oneLine(snag: Snag): string {
  const head = `${snag.id}  ${snag.lane.padEnd(5)} ${snag.type.padEnd(7)} ${snag.status.padEnd(7)}`;
  const text = snag.text.split("\n")[0].slice(0, 62);
  const marks: string[] = [];
  const held = holdRemaining(snag);
  if (held) marks.push(`holding ${held}`);
  if (snag.duplicateOf) marks.push(`dup of ${snag.duplicateOf}`);
  if (snag.duplicateCount) marks.push(`+${snag.duplicateCount} more reported this`);
  if (snag.possiblyShipped) marks.push("may already be shipped");
  if (snag.possiblyFixedBy) marks.push(`may be fixed by ${snag.possiblyFixedBy}`);
  const tail = [snag.context.route || "/", `${age(snag.createdAt)} ago`, ...marks].join(" · ");
  return `${paint(BOLD, head)} ${text}  ${paint(DIM, tail)}`;
}

function detail(snag: Snag): string {
  const held = holdRemaining(snag);
  const lines = [
    paint(BOLD, `${snag.id}  ${snag.type} · ${snag.lane} · ${snag.status}`),
    paint(DIM, `why this lane: ${snag.laneReason}${snag.lanePinned ? " (pinned by a human)" : ""}`),
    "",
    snag.text,
    "",
  ];

  // Everything that should make an agent stop and think before starting.
  const warnings: string[] = [];
  if (held) warnings.push(`ON HOLD for another ${held}: do not start yet`);
  if (snag.duplicateOf) warnings.push(`DUPLICATE of ${snag.duplicateOf}: work that one instead`);
  if (snag.duplicateCount) warnings.push(`${snag.duplicateCount} other people reported this too`);
  if (snag.possiblyFixedBy) {
    warnings.push(`looks like ${snag.possiblyFixedBy}, which is already done: check before rebuilding`);
  }
  if (snag.possiblyShipped) {
    warnings.push(
      `may already be shipped: "${snag.possiblyShipped.line}"${snag.possiblyShipped.section ? ` (${snag.possiblyShipped.section})` : ""}`,
    );
  }
  if (snag.similarTo?.length) {
    warnings.push(`similar: ${snag.similarTo.map((s) => `${s.id} (${s.score})`).join(", ")}`);
  }
  if (warnings.length > 0) {
    lines.push(paint(DIM, "before you start"));
    for (const warning of warnings) lines.push(`  ! ${warning}`);
    lines.push("");
  }

  lines.push(
    paint(DIM, "context"),
    `  route     ${snag.context.route || "/"}`,
    `  url       ${snag.context.url}`,
    `  title     ${snag.context.title}`,
    `  viewport  ${snag.context.viewport.w}x${snag.context.viewport.h}`,
    `  reporter  ${snag.reporter.label}${snag.reporter.email ? ` <${snag.reporter.email}>` : ""}`,
    `  filed     ${new Date(snag.createdAt).toISOString()} (${age(snag.createdAt)} ago)`,
  );
  for (const [key, value] of Object.entries(snag.context.meta ?? {})) {
    lines.push(`  ${key.slice(0, 9).padEnd(9)} ${value}`);
  }
  if (snag.claimedBy) lines.push(`  claimed   ${snag.claimedBy}`);
  if (snag.forward) lines.push(`  tracker   ${snag.forward.identifier ?? snag.forward.provider} ${snag.forward.url}`);
  if (snag.attachments.length > 0) {
    lines.push("", paint(DIM, `attachments (${snag.attachments.length})`));
    for (const attachment of snag.attachments) {
      // An agent cannot watch a recording, so the duration is the useful part:
      // it says whether this is worth asking a person to look at.
      const seconds = attachment.durationMs ? ` ${Math.round(attachment.durationMs / 1000)}s` : "";
      lines.push(`  ${attachment.kind.padEnd(6)}${seconds.padEnd(5)} ${attachment.ref}`);
    }
  }
  if (snag.context.errors.length > 0) {
    lines.push("", paint(DIM, `errors the page threw (${snag.context.errors.length})`));
    for (const error of snag.context.errors) {
      lines.push(`  ${error.message}`);
      if (error.stack) lines.push(...error.stack.split("\n").slice(0, 6).map((l) => `    ${l.trim()}`));
    }
  }
  if (snag.comments.length > 0) {
    lines.push("", paint(DIM, "notes"));
    for (const comment of snag.comments) {
      lines.push(`  ${comment.author} (${age(comment.at)} ago): ${comment.body}`);
    }
  }
  return lines.join("\n");
}

// ── Commands ────────────────────────────────────────────────────────────────
const HELP = `snagboard: a feedback board your agent can work

  snag next [--lane agent] [--json]     the one thing to work on right now
  snag list [--lane agent|human] [--status open|claimed|done] [--type bug|tweak|feature|note]
            [--pickable] [--limit N] [--json]   the queue, newest first
  snag show <id> [--json]               one snag in full, with errors and notes
  snag claim <id>                       mark it in progress (records who)
  snag done <id> [-m "what you did"]    close it, optionally leaving a note
  snag reopen <id>                      back to open
  snag comment <id> "text"              leave a note without changing status
  snag lane <id> agent|human            move it between lanes and pin it
  snag doctor                           check the setup and say what is wrong
  snag init [--wire-agents]             scaffold the route + adapter into this app,
                                        install the agent skill, and optionally
                                        point AGENTS.md/CLAUDE.md at the board

The loop an agent should run:
  snag next --json        →  fix it  →  snag done <id> -m "what you changed"

  \`next\` only ever returns something safe to start: the hold has expired, it is
  not a duplicate, nobody has claimed it, and it is in the agent lane. Anything
  needing a human decision stays out of it.

  --pickable on \`list\` applies the same rules.

Where it reads from:
  local    a \`.snag/\` directory here (default while developing)
  remote   SNAG_URL, with SNAG_TOKEN as the agent token

Agents: always pass --json. The human output is not a stable contract.`;

async function main() {
  if (args.command === "help" || args.flags.help) {
    console.log(HELP);
    return;
  }

  if (args.command === "init") {
    await runInit({
      cwd: process.cwd(),
      json: wantsJson,
      wireAgents: Boolean(args.flags["wire-agents"]),
    });
    return;
  }

  if (args.command === "doctor") {
    const dir = path.resolve(String(args.flags.dir ?? process.env.SNAG_DIR ?? ".snag"));
    const checks: { name: string; ok: boolean; detail: string }[] = [];

    const hasLocal = existsSync(dir);
    const hasRemote = Boolean(process.env.SNAG_URL);
    checks.push({
      name: "transport",
      ok: hasLocal || hasRemote,
      detail: hasRemote
        ? `remote: ${process.env.SNAG_URL}`
        : hasLocal
          ? `local: ${dir}`
          : "neither a .snag directory nor SNAG_URL. Run `snag init`, or set SNAG_URL.",
    });
    checks.push({
      name: "agent token",
      ok: !hasRemote || Boolean(process.env.SNAG_TOKEN),
      detail: hasRemote
        ? process.env.SNAG_TOKEN
          ? "SNAG_TOKEN is set"
          : "SNAG_URL is set but SNAG_TOKEN is not, so every call will 401"
        : "not needed for a local board",
    });

    let reachable = false;
    let count = 0;
    if (hasLocal || hasRemote) {
      try {
        const transport = resolveTransport();
        count = (await transport.list({ limit: 500 })).length;
        reachable = true;
      } catch (error) {
        checks.push({
          name: "reachable",
          ok: false,
          detail: error instanceof Error ? error.message : "could not read the board",
        });
      }
    }
    if (reachable) checks.push({ name: "reachable", ok: true, detail: `${count} snags readable` });

    // The one that bites people in production.
    if (hasLocal && !hasRemote) {
      const serverless =
        Boolean(process.env.VERCEL) || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME) || Boolean(process.env.NETLIFY);
      checks.push({
        name: "storage durability",
        ok: !serverless,
        detail: serverless
          ? "the file store is running on ephemeral serverless storage: reports WILL be lost on the next deploy. Switch to sqlStore or your own store."
          : "file store on a real filesystem, fine for local development",
      });
    }

    const allOk = checks.every((check) => check.ok);
    if (wantsJson) {
      console.log(JSON.stringify({ ok: allOk, checks }, null, 2));
    } else {
      for (const check of checks) {
        console.log(`${check.ok ? "  ok  " : " FAIL "} ${check.name.padEnd(20)} ${check.detail}`);
      }
      console.log(allOk ? "\nAll good." : "\nSomething needs fixing, see above.");
    }
    process.exit(allOk ? 0 : 1);
  }

  const transport = resolveTransport();

  switch (args.command) {
    case "list": {
      const filter: SnagFilter = {
        lane: args.flags.lane ? (String(args.flags.lane) as SnagLane) : undefined,
        status: args.flags.status ? (String(args.flags.status) as SnagStatus) : undefined,
        type: args.flags.type ? (String(args.flags.type) as SnagType) : undefined,
        pickable: args.flags.pickable ? true : undefined,
        excludeDuplicates: args.flags.pickable || args.flags.nodupes ? true : undefined,
        limit: args.flags.limit ? Number(args.flags.limit) : undefined,
      };
      const items = await transport.list(filter);
      if (wantsJson) {
        console.log(JSON.stringify({ items }, null, 2));
      } else if (items.length === 0) {
        console.log("Nothing on the board.");
      } else {
        for (const snag of items) console.log(oneLine(snag));
        console.log(paint(DIM, `\n${items.length} shown · ${transport.describe}`));
      }
      return;
    }

    // The agent loop's first call: "what should I work on". Everything held,
    // duplicated, already claimed, or waiting on a human is excluded, so
    // whatever comes back is safe to start on immediately.
    case "next": {
      const lane = (args.flags.lane ? String(args.flags.lane) : "agent") as SnagLane;
      const items = await transport.list({
        lane,
        status: "open",
        pickable: true,
        excludeDuplicates: true,
        limit: 50,
      });
      // Oldest first: the thing that has been waiting longest goes first.
      const queue = [...items].sort((a, b) => a.createdAt - b.createdAt);
      const next = queue[0];
      if (!next) {
        out(`Nothing pickable in the ${lane} lane.`, { snag: null, remaining: 0 });
        return;
      }
      if (wantsJson) console.log(JSON.stringify({ snag: next, remaining: queue.length }, null, 2));
      else console.log(`${detail(next)}\n\n${paint(DIM, `${queue.length - 1} more waiting`)}`);
      return;
    }

    case "show": {
      const id = args.positional[0];
      if (!id) fail("usage: snag show <id>");
      const snag = await transport.get(id);
      if (!snag) fail(`no snag with id ${id}`);
      if (wantsJson) console.log(JSON.stringify({ snag }, null, 2));
      else console.log(detail(snag));
      return;
    }

    case "claim":
    case "done":
    case "reopen": {
      const id = args.positional[0];
      if (!id) fail(`usage: snag ${args.command} <id>`);
      const status: SnagStatus =
        args.command === "claim" ? "claimed" : args.command === "done" ? "done" : "open";
      const message = args.flags.message ? String(args.flags.message) : undefined;
      // Note first, so a failed status change never loses what the agent wrote.
      if (message) await transport.comment(id, message);
      const snag = await transport.setStatus(id, status);
      if (!snag) fail(`no snag with id ${id}`);
      out(`${id} → ${status}${message ? ` (note added)` : ""}`, { snag });
      return;
    }

    case "comment": {
      const [id, ...words] = args.positional;
      const body = words.join(" ") || String(args.flags.message ?? "");
      if (!id || !body) fail('usage: snag comment <id> "your note"');
      const snag = await transport.comment(id, body);
      if (!snag) fail(`no snag with id ${id}`);
      out(`note added to ${id}`, { snag });
      return;
    }

    case "lane": {
      const [id, lane] = args.positional;
      if (!id || (lane !== "agent" && lane !== "human")) fail("usage: snag lane <id> agent|human");
      const snag = await transport.setLane(id, lane as SnagLane);
      if (!snag) fail(`no snag with id ${id}`);
      out(`${id} → ${lane}`, { snag });
      return;
    }

    default:
      fail(`unknown command "${args.command}". Run \`snag help\`.`);
  }
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
