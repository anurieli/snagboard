// ============================================================================
// `snag init`: the install, done for you.
// ============================================================================
// This exists because the target user is an AI coding agent installing
// snagboard into someone else's app, and every step it has to reason about is
// a step it can get wrong. Detect the framework, write the two files, print the
// two lines to paste. Nothing to decide.
//
// It never overwrites a file that already exists, and it never edits a file it
// did not write. The two mount points are printed rather than injected, because
// silently rewriting someone's layout file is not a thing a tool should do.
// ============================================================================

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

export interface InitOptions {
  cwd: string;
  json: boolean;
  /** Append the pointer block to the project's AGENTS.md / CLAUDE.md. */
  wireAgents?: boolean;
}

/**
 * What gets appended to the host project's own agent docs. This is the piece
 * that makes snagboard stick: without it, the session that installs snagboard
 * knows about the board and every session after it does not, because an agent
 * reads the HOST's CLAUDE.md, never `node_modules/snagboard/AGENTS.md`.
 *
 * Fenced with markers so it can be found and replaced rather than duplicated.
 */
const POINTER_START = "<!-- snagboard:start -->";
const POINTER_END = "<!-- snagboard:end -->";

const POINTER_BLOCK = `${POINTER_START}
## Feedback board (snagboard)

This project collects user feedback with [snagboard](https://github.com/anurieli/snagboard).
Reports are split into two lanes: **agent** (concrete, already broken, safe to
fix without asking anyone) and **human** (implies a product decision).

**Working the queue is part of your job here.** When you have capacity, or when
asked what needs doing:

\`\`\`bash
npx snag next --json     # one report, already filtered to safe work
# ... fix it ...
npx snag done <id> -m "fixed in <sha>: what was actually wrong"
\`\`\`

Rules: never touch the \`human\` lane, never work a snag with \`duplicateOf\` set,
and \`done\` means fixed (if you found nothing, comment and leave it open).

Full guide: \`.claude/skills/snagboard/SKILL.md\`, or \`node_modules/snagboard/AGENTS.md\`.
${POINTER_END}`;

type Framework = "next-app" | "unknown";

async function detect(cwd: string): Promise<{ framework: Framework; srcDir: string }> {
  let packageJson: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> } = {};
  try {
    packageJson = JSON.parse(await readFile(path.join(cwd, "package.json"), "utf8"));
  } catch {
    // No package.json is a legitimate state; we just cannot detect anything.
  }
  const deps = { ...packageJson.dependencies, ...packageJson.devDependencies };
  // `src/app` and `app` are both standard Next.js App Router layouts.
  const srcDir = existsSync(path.join(cwd, "src", "app")) ? "src" : ".";
  const hasApp = existsSync(path.join(cwd, srcDir === "src" ? "src/app" : "app"));
  return { framework: deps.next && hasApp ? "next-app" : "unknown", srcDir };
}

const ROUTE_FILE = `import { createSnagHandler } from "snagboard/server";
import { fileStore } from "snagboard/stores/file";

// ── The three things snagboard needs from you ──────────────────────────────
// 1. WHO THE VIEWER IS. Replace this with your real session lookup. Return
//    null for signed-out visitors and they get a 401. \`isOwner\` decides who
//    sees everyone's reports rather than only their own.
// 2. WHERE THINGS GO. \`fileStore\` writes to .snag/ and needs no setup, which
//    is right for local development and WRONG for serverless production: the
//    filesystem is ephemeral there and reports vanish on deploy. Swap in
//    \`sqlStore\` before you ship. Run \`npx snag doctor\` and it will tell you.
// 3. THE MOUNT POINTS, printed by \`snag init\`. See below.

const handler = createSnagHandler({
  store: fileStore(),

  async resolveViewer(request) {
    // TODO: replace with your auth.
    // const session = await auth(request)
    // if (!session) return null
    // return {
    //   id: session.user.id,
    //   label: session.user.name ?? session.user.email,
    //   email: session.user.email,
    //   isOwner: session.user.email === process.env.SNAG_OWNER_EMAIL,
    // }
    return {
      id: "dev",
      label: "Developer",
      isOwner: true,
    };
  },

  // Agent access for the CLI and any headless agent. Generate a secret and put
  // it in .env as SNAG_AGENT_TOKEN, then export SNAG_TOKEN to the same value
  // where the agent runs.
  agentToken: process.env.SNAG_AGENT_TOKEN,

  // Optional: hold tweaks and features so duplicates can arrive first.
  // Defaults are bug 0, tweak 24h, feature 24h.
  // hold: { feature: "48h" },

  // Optional: flag reports about things you already shipped.
  // changelog: () => readFile("CHANGELOG.md", "utf8").catch(() => null),
});

export const GET = handler;
export const POST = handler;
export const PATCH = handler;
`;

const ADAPTER_FILE = `"use client";

import { createHttpAdapter } from "snagboard/react";

// One adapter, shared by the widget and the board. Points at the route
// snagboard/server is mounted on.
export const snag = createHttpAdapter({ basePath: "/api/snag" });
`;

const BOARD_PAGE = `"use client";

import { SnagBoard } from "snagboard/react";
import { snag } from "@/lib/snag";

export default function BoardPage() {
  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: 24 }}>
      <h1>Feedback</h1>
      <SnagBoard adapter={snag} />
    </main>
  );
}
`;

export async function runInit(options: InitOptions): Promise<void> {
  const { cwd } = options;
  const { framework, srcDir } = await detect(cwd);
  const written: string[] = [];
  const skipped: string[] = [];

  async function write(relative: string, contents: string) {
    const target = path.join(cwd, relative);
    if (existsSync(target)) {
      skipped.push(relative);
      return;
    }
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents, "utf8");
    written.push(relative);
  }

  if (framework === "next-app") {
    const base = srcDir === "src" ? "src" : ".";
    await write(path.join(base, "app/api/snag/[...route]/route.ts"), ROUTE_FILE);
    await write(path.join(base, "lib/snag.ts"), ADAPTER_FILE);
    await write(path.join(base, "app/feedback/page.tsx"), BOARD_PAGE);
  }

  // The skill is the difference between an agent that can be told how to work
  // the board and one that already knows. Copying it in costs nothing and is
  // the step people would otherwise never discover.
  // Published: `dist/cli/skill.md`, put there by scripts/copy-assets.mjs.
  // Running from source: the authored copy. One file, two paths, no drift.
  for (const candidate of ["./skill.md", "../../skills/snagboard/SKILL.md"]) {
    try {
      const source = new URL(candidate, import.meta.url);
      await write(".claude/skills/snagboard/SKILL.md", await readFile(source, "utf8"));
      break;
    } catch {
      // Try the next location; a missing skill is not worth failing the install.
    }
  }

  // Point the project's OWN agent docs at the board, so the next session knows
  // it exists. Opt-in, because appending to a file we did not write is exactly
  // the kind of thing a tool should ask about rather than assume.
  const agentDocs: string[] = [];
  const alreadyWired: string[] = [];
  for (const candidate of ["AGENTS.md", "CLAUDE.md"]) {
    const target = path.join(cwd, candidate);
    if (!existsSync(target)) continue;
    const current = await readFile(target, "utf8");
    if (current.includes(POINTER_START)) {
      alreadyWired.push(candidate);
      continue;
    }
    if (options.wireAgents) {
      await writeFile(target, `${current.trimEnd()}\n\n${POINTER_BLOCK}\n`, "utf8");
      agentDocs.push(candidate);
    } else {
      alreadyWired.length; // no-op, keeps the branch explicit
    }
  }
  const wirable = ["AGENTS.md", "CLAUDE.md"].filter(
    (f) => existsSync(path.join(cwd, f)) && !alreadyWired.includes(f) && !agentDocs.includes(f),
  );

  const mountSnippet = `import { SnagWidget, installErrorBuffer } from "snagboard/react";
import { snag } from "@/lib/snag";
import "snagboard/styles.css";

// once, at app start (a client component or a useEffect in your root layout)
installErrorBuffer();

// inside your authenticated shell, anywhere in the tree.
// mode="tab" (default) floats over your app and needs no layout space.
// mode="panel" docks a full-height panel; mode="inline" drops the bare
// composer into a sidebar or drawer you already have.
<SnagWidget adapter={snag} />`;

  const result = {
    framework,
    written,
    skipped,
    agentDocsWired: agentDocs,
    agentDocsAvailable: wirable,
    next: [
      framework === "next-app"
        ? "replace the resolveViewer TODO in app/api/snag/[...route]/route.ts with the real session lookup"
        : "mount createSnagHandler from snagboard/server on a catch-all route that hands it a Web Request",
      "paste mountSnippet into the root layout, inside whatever means 'signed in'",
      "swap fileStore for sqlStore before deploying to serverless",
      ...(wirable.length > 0
        ? [`run \`npx snag init --wire-agents\` to point ${wirable.join(" and ")} at the board`]
        : []),
      "npx snag doctor",
    ],
    mountSnippet,
    agentPointer: POINTER_BLOCK,
  };

  if (options.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (framework === "unknown") {
    console.log(
      "Could not detect a Next.js App Router project here, so nothing was written.\n" +
        "snagboard still works: mount `createSnagHandler` from snagboard/server on any\n" +
        "catch-all route that can hand it a Web Request, and see README.md.\n",
    );
  } else {
    console.log(`Detected: Next.js App Router\n`);
    for (const file of written) console.log(`  created  ${file}`);
    for (const file of skipped) console.log(`  skipped  ${file} (already exists)`);
    console.log("");
  }

  console.log("Then, in your root layout:\n");
  console.log(mountSnippet.replace(/^/gm, "  "));

  console.log(`
Next:
  1. replace the resolveViewer TODO with your real auth
  2. paste the snippet above into your root layout
  3. npx snag doctor          ${framework === "next-app" ? "(catches fileStore on serverless)" : ""}
  4. npx snag next --json     <- what your agent runs
`);

  if (agentDocs.length > 0) {
    console.log(`Pointed ${agentDocs.join(" and ")} at the board.\n`);
  } else if (wirable.length > 0) {
    console.log(
      `Found ${wirable.join(" and ")}. Your agents read those, not snagboard's docs,\n` +
        `so nothing will tell the next session this board exists. To fix that:\n\n` +
        `  npx snag init --wire-agents\n\n` +
        `It appends a short block between <!-- snagboard:start --> markers, and\n` +
        `re-running never duplicates it.\n`,
    );
  }
}
