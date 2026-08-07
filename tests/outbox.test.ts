// The outbox exists so a failed send is never a lost report, which is a claim
// worth testing rather than asserting. fake-indexeddb gives us the real IDB
// semantics (async, transactional, blob-capable) without a browser.
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushOutbox, listQueued, queueSnag, type QueuedSnag } from "../src/react/outbox.js";
import type { Attachment, Snag, SnagAdapter } from "../src/types.js";

function entry(overrides: Partial<QueuedSnag> = {}): QueuedSnag {
  return {
    id: `q${Math.random().toString(36).slice(2)}`,
    at: Date.now(),
    attempts: 0,
    draft: {
      type: "bug",
      text: "the save button does nothing",
      context: {
        url: "https://app.test/settings",
        route: "/settings",
        title: "Settings",
        viewport: { w: 1440, h: 900 },
        userAgent: "test",
        errors: [],
      },
    },
    media: [],
    ...overrides,
  };
}

function adapter(overrides: Partial<SnagAdapter> = {}): SnagAdapter {
  return {
    viewer: async () => ({ id: "u1", label: "Sam", isOwner: false }),
    upload: async (_blob, contentType, kind) =>
      ({ ref: `ref-${kind}`, kind, contentType }) satisfies Attachment,
    submit: async (submission) => ({ ...submission, id: "s1" }) as unknown as Snag,
    list: async () => [],
    attachmentUrl: (ref) => `/blobs/${ref}`,
    ...overrides,
  };
}

async function drain() {
  for (const queued of await listQueued()) {
    await flushOutbox(adapter({ submit: async () => ({ id: queued.id }) as unknown as Snag }));
  }
}

describe("outbox", () => {
  beforeEach(async () => {
    await drain();
    expect(await listQueued()).toHaveLength(0);
  });

  it("keeps a failed report and sends it on the next flush", async () => {
    await queueSnag(entry());
    expect(await listQueued()).toHaveLength(1);

    const submit = vi.fn(async () => ({ id: "s1" }) as unknown as Snag);
    const result = await flushOutbox(adapter({ submit }));

    expect(submit).toHaveBeenCalledTimes(1);
    expect(result.sent).toBe(1);
    expect(await listQueued()).toHaveLength(0);
  });

  it("uploads the blobs it was holding, in the right kind", async () => {
    await queueSnag(
      entry({
        media: [
          { blob: new Blob(["x"], { type: "video/webm" }), contentType: "video/webm", kind: "screen", durationMs: 4200 },
        ],
      }),
    );

    const upload = vi.fn(async (_b: Blob, contentType: string, kind: string) => ({
      ref: "r1",
      kind,
      contentType,
    })) as unknown as SnagAdapter["upload"];
    let seen: Attachment[] = [];
    await flushOutbox(
      adapter({
        upload,
        submit: async (submission) => {
          seen = submission.attachments;
          return { id: "s1" } as unknown as Snag;
        },
      }),
    );

    expect(seen).toEqual([
      { ref: "r1", kind: "screen", contentType: "video/webm", durationMs: 4200 },
    ]);
  });

  it("keeps a report that fails again, and counts the attempt", async () => {
    await queueSnag(entry());
    const result = await flushOutbox(
      adapter({
        submit: async () => {
          throw new Error("offline");
        },
      }),
    );

    expect(result.sent).toBe(0);
    expect(result.failed).toBe(1);
    const [remaining] = await listQueued();
    expect(remaining.attempts).toBe(1);
    expect(remaining.lastError).toContain("offline");
    // The words are still there. That is the whole point.
    expect(remaining.draft.text).toBe("the save button does nothing");
  });

  it("gives up on a report that has failed too many times", async () => {
    await queueSnag(entry({ attempts: 6 }));
    const submit = vi.fn();
    const result = await flushOutbox(adapter({ submit: submit as never }));

    expect(submit).not.toHaveBeenCalled();
    expect(result.dropped).toBe(1);
    expect(await listQueued()).toHaveLength(0);
  });

  it("gives up on a report older than a week", async () => {
    await queueSnag(entry({ at: Date.now() - 8 * 24 * 60 * 60 * 1000 }));
    const result = await flushOutbox(adapter());
    expect(result.dropped).toBe(1);
  });

  it("never sends the same report twice when two triggers overlap", async () => {
    await queueSnag(entry());
    const submit = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { id: "s1" } as unknown as Snag;
    });
    const client = adapter({ submit });

    // `online` and `focus` routinely fire together.
    const [first, second] = await Promise.all([flushOutbox(client), flushOutbox(client)]);

    expect(submit).toHaveBeenCalledTimes(1);
    expect(first.sent + second.sent).toBe(1);
  });
});
