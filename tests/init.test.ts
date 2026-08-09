// `snag init` is the install, so it is the part most likely to be run by an
// agent that will not notice if it half-worked. These drive the real function
// against real temp directories.
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runInit } from "../src/cli/init.js";

let dir: string;
let logged: string[];

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "snag-init-"));
  logged = [];
  vi.spyOn(console, "log").mockImplementation((...args) => {
    logged.push(args.join(" "));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function nextProject() {
  await mkdir(path.join(dir, "app"), { recursive: true });
  await writeFile(path.join(dir, "package.json"), JSON.stringify({ dependencies: { next: "15" } }));
}

const has = (relative: string) => existsSync(path.join(dir, relative));
const read = (relative: string) => readFile(path.join(dir, relative), "utf8");

describe("snag init", () => {
  it("scaffolds a Next.js App Router project", async () => {
    await nextProject();
    await runInit({ cwd: dir, json: false });

    expect(has("app/api/snag/[...route]/route.ts")).toBe(true);
    expect(has("lib/snag.ts")).toBe(true);
    expect(has("app/feedback/page.tsx")).toBe(true);
  });

  it("writes nothing it would have to overwrite", async () => {
    await nextProject();
    await mkdir(path.join(dir, "lib"), { recursive: true });
    await writeFile(path.join(dir, "lib/snag.ts"), "// mine, do not touch\n");

    await runInit({ cwd: dir, json: false });
    expect(await read("lib/snag.ts")).toBe("// mine, do not touch\n");
  });

  it("installs the agent skill, which is the step nobody would find alone", async () => {
    await nextProject();
    await runInit({ cwd: dir, json: false });

    expect(has(".claude/skills/snagboard/SKILL.md")).toBe(true);
    expect(await read(".claude/skills/snagboard/SKILL.md")).toContain("npx snag next");
  });

  it("does not touch the project's own agent docs unless asked", async () => {
    await nextProject();
    await writeFile(path.join(dir, "CLAUDE.md"), "# Mine\n");

    await runInit({ cwd: dir, json: false });
    expect(await read("CLAUDE.md")).toBe("# Mine\n");
    // ...but it says so, rather than leaving the gap silent.
    expect(logged.join("\n")).toContain("--wire-agents");
  });

  it("points the project's agent docs at the board when asked, keeping what was there", async () => {
    await nextProject();
    await writeFile(path.join(dir, "CLAUDE.md"), "# Mine\n\nExisting rules.\n");
    await writeFile(path.join(dir, "AGENTS.md"), "# Agents\n");

    await runInit({ cwd: dir, json: false, wireAgents: true });

    const claude = await read("CLAUDE.md");
    expect(claude).toContain("Existing rules.");
    expect(claude).toContain("npx snag next --json");
    expect(await read("AGENTS.md")).toContain("snagboard:start");
  });

  it("is safe to run twice", async () => {
    await nextProject();
    await writeFile(path.join(dir, "CLAUDE.md"), "# Mine\n");

    await runInit({ cwd: dir, json: false, wireAgents: true });
    await runInit({ cwd: dir, json: false, wireAgents: true });

    const claude = await read("CLAUDE.md");
    expect(claude.match(/snagboard:start/g)).toHaveLength(1);
  });

  it("reports what it did as JSON, for the agent that ran it", async () => {
    await nextProject();
    await writeFile(path.join(dir, "CLAUDE.md"), "# Mine\n");
    await runInit({ cwd: dir, json: true });

    const result = JSON.parse(logged.join(""));
    expect(result.framework).toBe("next-app");
    expect(result.written).toContain(".claude/skills/snagboard/SKILL.md");
    expect(result.agentDocsAvailable).toContain("CLAUDE.md");
    expect(result.agentDocsWired).toEqual([]);
    expect(result.mountSnippet).toContain("SnagWidget");
    // The next steps must be actionable without reading anything else.
    expect(result.next.join(" ")).toContain("resolveViewer");
    expect(result.next.join(" ")).toContain("sqlStore");
  });

  it("writes no app files it cannot place, and says so", async () => {
    await writeFile(path.join(dir, "package.json"), JSON.stringify({ dependencies: {} }));
    await runInit({ cwd: dir, json: false });

    expect(has("app/api/snag/[...route]/route.ts")).toBe(false);
    expect(logged.join("\n")).toContain("Could not detect");
    // The skill is still worth installing even when the scaffold is not.
    expect(has(".claude/skills/snagboard/SKILL.md")).toBe(true);
  });
});

describe("the skill ships inside dist, not as a package directory", () => {
  it("is not a top-level package file", async () => {
    // Consumers installing from npm have no reason to see the skill as a
    // package file; `snag init` writes it into their project instead.
    const pkg = JSON.parse(await readFile(path.join(process.cwd(), "package.json"), "utf8"));
    expect(pkg.files).not.toContain("skills");
  });

  it("is copied into dist by the build, from the one authored copy", async () => {
    // Two copies of this file would drift, and the drift would be invisible:
    // the repo would look right and installs would ship something else.
    const build = await readFile(path.join(process.cwd(), "scripts/copy-assets.mjs"), "utf8");
    expect(build).toContain("skills/snagboard/SKILL.md");
    expect(build).toContain("dist/cli/skill.md");

    const built = path.join(process.cwd(), "dist/cli/skill.md");
    if (!existsSync(built)) return; // fresh checkout, nothing built yet
    const authored = await readFile(path.join(process.cwd(), "skills/snagboard/SKILL.md"), "utf8");
    expect(await readFile(built, "utf8")).toBe(authored);
  });
});
