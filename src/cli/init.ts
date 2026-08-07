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
}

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
    next: [
      "npm i snagboard (and optionally modern-screenshot for page screenshots)",
      framework === "next-app"
        ? "edit the resolveViewer TODO in app/api/snag/[...route]/route.ts"
        : "mount createSnagHandler from snagboard/server on a catch-all route",
      "paste the mount snippet into your root layout",
      "npx snag doctor",
    ],
    mountSnippet,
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
  1. npm i snagboard          ${framework === "next-app" ? "(and modern-screenshot if you want page screenshots)" : ""}
  2. replace the resolveViewer TODO with your real auth
  3. npx snag doctor
  4. npx snag next --json     ← what your agent runs
`);
}
