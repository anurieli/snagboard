// The client and the server, wired to each other with no network in between.
// Every other test drives one side or the other; this one proves the two halves
// actually agree on the wire format, which is the thing a mock would hide.
//
// It is also exactly how the demo on the landing page runs: `createSnagHandler`
// against `memoryStore`, in the same tab as the widget.
import { describe, expect, it } from "vitest";
import { createHttpAdapter } from "../src/react/http.js";
import { createSnagHandler } from "../src/server/index.js";
import { memoryStore } from "../src/stores/memory.js";
import type { SnagAdapter, SnagContext } from "../src/types.js";

const CONTEXT: SnagContext = {
  url: "https://demo.test/pricing",
  route: "/pricing",
  title: "Pricing",
  viewport: { w: 1440, h: 900 },
  userAgent: "test",
  errors: [],
};

function inBrowserAdapter(): SnagAdapter {
  const handle = createSnagHandler({
    store: memoryStore(),
    resolveViewer: () => ({ id: "you", label: "You", isOwner: true }),
  });
  return createHttpAdapter({
    // Relative paths need an origin to become a Request; nothing dials out.
    fetch: (url, init) => handle(new Request(new URL(url, "https://demo.test"), init)),
  });
}

describe("createHttpAdapter with an injected transport", () => {
  it("never touches the global fetch", async () => {
    const original = globalThis.fetch;
    // If anything reaches the network this throws, which is the assertion.
    globalThis.fetch = (() => {
      throw new Error("the adapter went to the network");
    }) as typeof fetch;
    try {
      const adapter = inBrowserAdapter();
      expect((await adapter.viewer())?.label).toBe("You");
    } finally {
      globalThis.fetch = original;
    }
  });

  it("round-trips a report through the real handler", async () => {
    const adapter = inBrowserAdapter();

    const filed = await adapter.submit({
      type: "bug",
      text: "the save button throws on click",
      context: CONTEXT,
      attachments: [],
    });

    // Triage, lane, and hold are the server's work, not the client's.
    expect(filed.lane).toBe("agent");
    expect(filed.laneReason).toBeTruthy();
    expect(filed.pickableAt).toBeLessThanOrEqual(Date.now());

    const listed = await adapter.list({});
    expect(listed.map((s) => s.id)).toContain(filed.id);
  });

  it("holds a feature request, so the demo shows the soak", async () => {
    const adapter = inBrowserAdapter();
    const filed = await adapter.submit({
      type: "feature",
      text: "add a dark mode",
      context: CONTEXT,
      attachments: [],
    });
    expect(filed.lane).toBe("human");
    expect(filed.pickableAt).toBeGreaterThan(Date.now());
  });

  it("carries an upload through and hands back a usable ref", async () => {
    const adapter = inBrowserAdapter();
    const attachment = await adapter.upload(
      new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
      "image/png",
      "shot",
    );
    expect(attachment.kind).toBe("shot");
    expect(attachment.ref).toBeTruthy();
    expect(adapter.attachmentUrl(attachment.ref)).toContain(attachment.ref);
  });
});
