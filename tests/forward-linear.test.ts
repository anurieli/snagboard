import { afterEach, describe, expect, it, vi } from "vitest";
import { linearForwarder } from "../src/forward/linear.js";
import { newId } from "../src/core/id.js";
import type { Snag } from "../src/types.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function makeSnag(overrides: Partial<Snag> = {}): Snag {
  const now = Date.now();
  return {
    id: newId(),
    createdAt: now,
    type: "bug",
    text: "the save button does nothing",
    lane: "agent",
    laneReason: "concrete and already broken",
    status: "open",
    pickableAt: now,
    reporter: { id: "u1", label: "Ari" },
    context: {
      url: "https://app.test/x",
      route: "/x",
      title: "X",
      viewport: { w: 100, h: 100 },
      userAgent: "test",
      errors: [],
    },
    attachments: [],
    comments: [],
    ...overrides,
  };
}

/** Captures the GraphQL body each call sends, and answers with a created issue. */
function captureFetch(): { bodies: Record<string, any>[] } {
  const bodies: Record<string, any>[] = [];
  globalThis.fetch = vi.fn(async (_url: unknown, init: any) => {
    bodies.push(JSON.parse(init.body));
    return new Response(
      JSON.stringify({
        data: { issueCreate: { success: true, issue: { id: "1", identifier: "CUT-1", url: "https://linear/CUT-1" } } },
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;
  return { bodies };
}

describe("linearForwarder", () => {
  it("passes projectId through to the issue input", async () => {
    const { bodies } = captureFetch();
    const forward = linearForwarder({ apiKey: "k", teamId: "t", projectId: "p" });

    await forward(makeSnag());

    expect(bodies[0].variables.input.projectId).toBe("p");
  });

  it("omits projectId from the input when it is not configured", async () => {
    const { bodies } = captureFetch();
    const forward = linearForwarder({ apiKey: "k", teamId: "t" });

    await forward(makeSnag());

    expect("projectId" in bodies[0].variables.input).toBe(false);
  });

  // Cody's bridge resolves the target repo from a `Repo: <name>` line in the
  // body. Without it the task files with no worktree anchor and he blocks.
  it("prepends a string bodyPrefix to the description", async () => {
    const { bodies } = captureFetch();
    const forward = linearForwarder({ apiKey: "k", teamId: "t", bodyPrefix: "Repo: cte-os" });

    await forward(makeSnag());

    const description: string = bodies[0].variables.input.description;
    expect(description.startsWith("Repo: cte-os\n\n")).toBe(true);
    expect(description).toContain("the save button does nothing");
  });

  it("accepts a function bodyPrefix, so the prefix can depend on the snag", async () => {
    const { bodies } = captureFetch();
    const forward = linearForwarder({
      apiKey: "k",
      teamId: "t",
      bodyPrefix: (snag) => `Repo: ${snag.lane === "agent" ? "cte-os" : "manual"}`,
    });

    await forward(makeSnag({ lane: "agent" }));

    expect(bodies[0].variables.input.description.startsWith("Repo: cte-os\n\n")).toBe(true);
  });

  it("leaves the description alone when no prefix is configured", async () => {
    const { bodies } = captureFetch();
    const forward = linearForwarder({ apiKey: "k", teamId: "t" });

    await forward(makeSnag());

    expect(bodies[0].variables.input.description.startsWith("the save button does nothing")).toBe(true);
  });
});
