import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSnagHandler } from "../src/server/index.js";
import { memoryStore } from "../src/stores/memory.js";
import type { Snag, SnagStore, Viewer } from "../src/types.js";

const OWNER: Viewer = { id: "owner", label: "Ariel", email: "a@test.com", isOwner: true };
const USER: Viewer = { id: "u2", label: "Sam", email: "s@test.com", isOwner: false };

function setup(options: { viewer?: Viewer | null; store?: SnagStore } = {}) {
  const store = options.store ?? memoryStore();
  let viewer: Viewer | null = options.viewer ?? OWNER;
  const handler = createSnagHandler({
    store,
    resolveViewer: () => viewer,
    agentToken: "secret-token",
    agentName: "cody",
  });
  return {
    store,
    handler,
    as(next: Viewer | null) {
      viewer = next;
    },
  };
}

const BASE = "https://app.test/api/snag";

function submitBody(overrides: Record<string, unknown> = {}) {
  return {
    type: "bug",
    text: "the save button does nothing",
    attachments: [],
    context: {
      url: "https://app.test/settings",
      route: "/settings",
      title: "Settings",
      viewport: { w: 1440, h: 900 },
      userAgent: "test",
      errors: [],
    },
    ...overrides,
  };
}

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("auth", () => {
  it("401s everything when there is no viewer", async () => {
    const { handler, as } = setup();
    as(null);
    expect((await handler(new Request(`${BASE}/items`))).status).toBe(401);
  });

  it("accepts a correct agent token", async () => {
    const { handler, as } = setup();
    as(null); // no session at all, so only the token can be working
    const response = await handler(
      new Request(`${BASE}/viewer`, { headers: { authorization: "Bearer secret-token" } }),
    );
    expect(response.status).toBe(200);
    const { viewer } = await response.json();
    expect(viewer).toMatchObject({ isAgent: true, isOwner: true, label: "cody" });
  });

  it("rejects a wrong token instead of falling through to the session", async () => {
    const { handler } = setup({ viewer: OWNER });
    const response = await handler(
      new Request(`${BASE}/items`, { headers: { authorization: "Bearer wrong" } }),
    );
    expect(response.status).toBe(401);
  });

  it("refuses to let an agent file a report", async () => {
    const { handler } = setup();
    const response = await handler(
      post("/submit", submitBody(), { authorization: "Bearer secret-token" }),
    );
    expect(response.status).toBe(403);
  });
});

describe("submit", () => {
  it("stores the report with page context and a lane", async () => {
    const { handler } = setup();
    const response = await handler(post("/submit", submitBody()));
    expect(response.status).toBe(201);
    const { snag } = (await response.json()) as { snag: Snag };
    expect(snag.text).toBe("the save button does nothing");
    expect(snag.lane).toBe("agent");
    expect(snag.status).toBe("open");
    expect(snag.context.route).toBe("/settings");
    expect(snag.reporter.id).toBe("owner");
  });

  it("rejects empty text and unknown types", async () => {
    const { handler } = setup();
    expect((await handler(post("/submit", submitBody({ text: "   " })))).status).toBe(400);
    expect((await handler(post("/submit", submitBody({ type: "rant" })))).status).toBe(400);
  });

  it("holds features but not bugs", async () => {
    const { handler } = setup();
    const bug = (await (await handler(post("/submit", submitBody()))).json()) as { snag: Snag };
    expect(bug.snag.pickableAt).toBeLessThanOrEqual(Date.now());

    const feature = (await (
      await handler(post("/submit", submitBody({ type: "feature", text: "add a csv export please" })))
    ).json()) as { snag: Snag };
    expect(feature.snag.pickableAt).toBeGreaterThan(Date.now() + 60_000);
  });

  it("links the second report of the same thing as a duplicate", async () => {
    const { handler, store } = setup();
    const first = (await (await handler(post("/submit", submitBody()))).json()) as { snag: Snag };
    const second = (await (
      await handler(post("/submit", submitBody({ text: "save button does nothing when clicked" })))
    ).json()) as { snag: Snag };

    expect(second.snag.duplicateOf).toBe(first.snag.id);
    const original = await store.get(first.snag.id);
    expect(original?.duplicateCount).toBe(1);
    // The original carries a note naming who else hit it.
    expect(original?.comments.at(-1)?.body).toContain("Also reported by");
  });

  it("does not forward duplicates to the tracker", async () => {
    const store = memoryStore();
    const forward = vi.fn(async () => ({ provider: "github", id: "1", url: "https://gh/1" }));
    const handler = createSnagHandler({ store, resolveViewer: () => OWNER, forward });

    await handler(post("/submit", submitBody()));
    await handler(post("/submit", submitBody({ text: "save button does nothing when clicked" })));
    // Forwarding is fire-and-forget, so let the microtask queue drain.
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(forward).toHaveBeenCalledTimes(1);
  });

  it("flags a report about something already in the changelog", async () => {
    const handler = createSnagHandler({
      store: memoryStore(),
      resolveViewer: () => OWNER,
      changelog: "# Changelog\n\n## 2026-08-01\n- Fixed the save button doing nothing on settings\n",
    });
    const { snag } = (await (await handler(post("/submit", submitBody()))).json()) as { snag: Snag };
    expect(snag.possiblyShipped?.line).toContain("save button");
  });

  it("truncates rather than rejecting an enormous report", async () => {
    const handler = createSnagHandler({
      store: memoryStore(),
      resolveViewer: () => OWNER,
      limits: { textChars: 50 },
    });
    const { snag } = (await (
      await handler(post("/submit", submitBody({ text: "x".repeat(500) })))
    ).json()) as { snag: Snag };
    expect(snag.text).toHaveLength(50);
  });
});

describe("owner versus self", () => {
  let context: ReturnType<typeof setup>;
  let ownerSnagId: string;

  beforeEach(async () => {
    context = setup();
    const created = (await (await context.handler(post("/submit", submitBody()))).json()) as {
      snag: Snag;
    };
    ownerSnagId = created.snag.id;
    context.as(USER);
    await context.handler(post("/submit", submitBody({ text: "the export to csv crashes hard" })));
  });

  it("shows the owner everything", async () => {
    context.as(OWNER);
    const { items } = (await (await context.handler(new Request(`${BASE}/items`))).json()) as {
      items: Snag[];
    };
    expect(items).toHaveLength(2);
  });

  it("shows a normal user only their own", async () => {
    context.as(USER);
    const { items } = (await (await context.handler(new Request(`${BASE}/items`))).json()) as {
      items: Snag[];
    };
    expect(items).toHaveLength(1);
    expect(items[0].reporter.id).toBe("u2");
  });

  it("ignores a reporterId injected in the query string", async () => {
    context.as(USER);
    const { items } = (await (
      await context.handler(new Request(`${BASE}/items?reporterId=owner`))
    ).json()) as { items: Snag[] };
    expect(items.every((item) => item.reporter.id === "u2")).toBe(true);
  });

  it("answers 404, never 403, for someone else's snag", async () => {
    context.as(USER);
    const response = await context.handler(new Request(`${BASE}/items/${ownerSnagId}`));
    expect(response.status).toBe(404);
  });

  it("will not let a user change someone else's snag", async () => {
    context.as(USER);
    const response = await context.handler(
      new Request(`${BASE}/items/${ownerSnagId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "done" }),
      }),
    );
    expect(response.status).toBe(404);
  });
});

describe("lifecycle", () => {
  it("claims, completes, and reopens", async () => {
    const { handler } = setup();
    const { snag } = (await (await handler(post("/submit", submitBody()))).json()) as { snag: Snag };

    const patch = (status: string) =>
      handler(
        new Request(`${BASE}/items/${snag.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ status }),
        }),
      );

    const claimed = (await (await patch("claimed")).json()) as { snag: Snag };
    expect(claimed.snag.claimedBy).toBe("Ariel");

    const done = (await (await patch("done")).json()) as { snag: Snag };
    expect(done.snag.doneAt).toBeGreaterThan(0);

    const reopened = (await (await patch("open")).json()) as { snag: Snag };
    expect(reopened.snag.claimedBy).toBeUndefined();
    expect(reopened.snag.doneAt).toBeUndefined();
  });

  it("pins the lane when a human moves it", async () => {
    const { handler } = setup();
    const { snag } = (await (await handler(post("/submit", submitBody()))).json()) as { snag: Snag };
    const moved = (await (
      await handler(
        new Request(`${BASE}/items/${snag.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ lane: "human" }),
        }),
      )
    ).json()) as { snag: Snag };
    expect(moved.snag.lane).toBe("human");
    expect(moved.snag.lanePinned).toBe(true);
    expect(moved.snag.laneReason).toContain("Ariel");
  });

  it("takes comments and keeps them in order", async () => {
    const { handler } = setup();
    const { snag } = (await (await handler(post("/submit", submitBody()))).json()) as { snag: Snag };
    await handler(post(`/items/${snag.id}/comments`, { body: "looking at it" }));
    const updated = (await (
      await handler(post(`/items/${snag.id}/comments`, { body: "fixed in abc123" }))
    ).json()) as { snag: Snag };
    expect(updated.snag.comments.map((c) => c.body)).toEqual(["looking at it", "fixed in abc123"]);
    expect(updated.snag.comments[0].author).toBe("Ariel");
  });

  it("rejects an empty comment and a bad status", async () => {
    const { handler } = setup();
    const { snag } = (await (await handler(post("/submit", submitBody()))).json()) as { snag: Snag };
    expect((await handler(post(`/items/${snag.id}/comments`, { body: "  " }))).status).toBe(400);
    const response = await handler(
      new Request(`${BASE}/items/${snag.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "obliterated" }),
      }),
    );
    expect(response.status).toBe(400);
  });
});

describe("filters", () => {
  it("excludes held and duplicate snags when asked for pickable ones", async () => {
    const { handler } = setup();
    await handler(post("/submit", submitBody())); // bug, pickable now
    await handler(post("/submit", submitBody({ text: "save button does nothing when clicked" }))); // duplicate
    await handler(post("/submit", submitBody({ type: "feature", text: "please add a csv export" }))); // held

    const all = (await (await handler(new Request(`${BASE}/items`))).json()) as { items: Snag[] };
    expect(all.items).toHaveLength(3);

    const pickable = (await (
      await handler(new Request(`${BASE}/items?pickable=true&excludeDuplicates=true`))
    ).json()) as { items: Snag[] };
    expect(pickable.items).toHaveLength(1);
    expect(pickable.items[0].type).toBe("bug");
  });
});

describe("blobs", () => {
  it("round-trips an image and scopes reads to the owner", async () => {
    const { handler, as } = setup();
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const upload = await handler(
      new Request(`${BASE}/blobs`, { method: "POST", headers: { "content-type": "image/png" }, body: png }),
    );
    const { ref } = (await upload.json()) as { ref: string };

    const owned = await handler(new Request(`${BASE}/blobs/${ref}`));
    expect(owned.status).toBe(200);
    expect(owned.headers.get("content-type")).toBe("image/png");

    // A different user has no snag referencing it, so it does not exist for them.
    as(USER);
    expect((await handler(new Request(`${BASE}/blobs/${ref}`))).status).toBe(404);
  });

  it("refuses non-images and oversized uploads", async () => {
    const handler = createSnagHandler({
      store: memoryStore(),
      resolveViewer: () => OWNER,
      limits: { blobBytes: 4 },
    });
    const pdf = await handler(
      new Request(`${BASE}/blobs`, {
        method: "POST",
        headers: { "content-type": "application/pdf" },
        body: new Uint8Array([1, 2]),
      }),
    );
    expect(pdf.status).toBe(400);

    const big = await handler(
      new Request(`${BASE}/blobs`, {
        method: "POST",
        headers: { "content-type": "image/png" },
        body: new Uint8Array([1, 2, 3, 4, 5, 6]),
      }),
    );
    expect(big.status).toBe(400);
  });

  it("accepts voice notes and screen recordings", async () => {
    const { handler } = setup();
    for (const contentType of ["audio/webm", "video/webm", "audio/mp4", "video/mp4"]) {
      const response = await handler(
        new Request(`${BASE}/blobs`, {
          method: "POST",
          headers: { "content-type": contentType },
          body: new Uint8Array([1, 2, 3]),
        }),
      );
      expect(response.status, contentType).toBe(200);
    }
  });

  it("holds recordings to their own, larger, limit", async () => {
    // A 30-second screen capture dwarfs any screenshot, so one shared ceiling
    // would either reject recordings or wave through enormous images.
    const handler = createSnagHandler({
      store: memoryStore(),
      resolveViewer: () => OWNER,
      limits: { blobBytes: 4, recordingBytes: 16 },
    });
    const send = (contentType: string, size: number) =>
      handler(
        new Request(`${BASE}/blobs`, {
          method: "POST",
          headers: { "content-type": contentType },
          body: new Uint8Array(size),
        }),
      );

    expect((await send("image/png", 8)).status).toBe(400);
    expect((await send("video/webm", 8)).status).toBe(200);
    expect((await send("video/webm", 32)).status).toBe(400);
  });
});

describe("attachment metadata", () => {
  it("keeps the kind and duration the widget reported", async () => {
    const { handler } = setup();
    const response = await post("/submit", {
      ...submitBody(),
      attachments: [
        { ref: "a1", kind: "screen", contentType: "video/webm", durationMs: 12_400 },
        { ref: "a2", kind: "voice", contentType: "audio/webm", durationMs: 3_100 },
      ],
    });
    const { snag } = (await (await handler(response)).json()) as { snag: Snag };
    expect(snag.attachments.map((a) => a.kind)).toEqual(["screen", "voice"]);
    expect(snag.attachments[0].durationMs).toBe(12_400);
  });

  it("normalises an unrecognised kind rather than dropping the attachment", async () => {
    const { handler } = setup();
    const response = await post("/submit", {
      ...submitBody(),
      attachments: [
        { ref: "a1", kind: "../../etc/passwd", contentType: "video/webm" },
        { ref: "a2" },
        { kind: "photo" },
        null,
      ],
    });
    const { snag } = (await (await handler(response)).json()) as { snag: Snag };
    // Two survive (the two with a ref), both normalised. The refless ones and
    // the null are not attachments at all.
    expect(snag.attachments).toEqual([
      { ref: "a1", kind: "photo", contentType: "video/webm", durationMs: undefined },
      { ref: "a2", kind: "photo", contentType: "application/octet-stream", durationMs: undefined },
    ]);
  });

  it("ignores a nonsense duration", async () => {
    const { handler } = setup();
    const response = await post("/submit", {
      ...submitBody(),
      attachments: [{ ref: "a1", kind: "voice", contentType: "audio/webm", durationMs: "ages" }],
    });
    const { snag } = (await (await handler(response)).json()) as { snag: Snag };
    expect(snag.attachments[0].durationMs).toBeUndefined();
  });
});

describe("redaction", () => {
  it("runs every snag through the host's redact hook on the way out", async () => {
    const handler = createSnagHandler({
      store: memoryStore(),
      resolveViewer: () => OWNER,
      redact: (snag) => ({ ...snag, context: { ...snag.context, userAgent: "[redacted]" } }),
    });
    const { snag } = (await (await handler(post("/submit", submitBody()))).json()) as { snag: Snag };
    expect(snag.context.userAgent).toBe("[redacted]");
  });
});

describe("host-supplied meta", () => {
  it("keeps what the host attached", async () => {
    const { handler } = setup();
    const body = submitBody();
    (body.context as Record<string, unknown>).meta = { plan: "pro", build: "a1b2c3" };
    const { snag } = (await (await handler(await post("/submit", body))).json()) as { snag: Snag };
    expect(snag.context.meta).toEqual({ plan: "pro", build: "a1b2c3" });
  });

  it("coerces rather than discards, so a stray number still shows up", async () => {
    const { handler } = setup();
    const body = submitBody();
    (body.context as Record<string, unknown>).meta = { seats: 3, trial: true };
    const { snag } = (await (await handler(await post("/submit", body))).json()) as { snag: Snag };
    expect(snag.context.meta).toEqual({ seats: "3", trial: "true" });
  });

  it("bounds it, because it arrives from a browser", async () => {
    const handler = createSnagHandler({
      store: memoryStore(),
      resolveViewer: () => OWNER,
      limits: { metaKeys: 2, metaValueChars: 5 },
    });
    const body = submitBody();
    (body.context as Record<string, unknown>).meta = {
      a: "x".repeat(50),
      b: "y",
      c: "dropped",
      d: "dropped",
    };
    const response = await handler(await post("/submit", body));
    const { snag } = (await response.json()) as { snag: Snag };
    expect(Object.keys(snag.context.meta ?? {})).toEqual(["a", "b"]);
    expect(snag.context.meta?.a).toBe("xxxxx");
  });

  it("refuses nested objects, keeping it flat and readable in a terminal", async () => {
    const { handler } = setup();
    const body = submitBody();
    (body.context as Record<string, unknown>).meta = { ok: "yes", nested: { a: 1 }, list: [1, 2] };
    const { snag } = (await (await handler(await post("/submit", body))).json()) as { snag: Snag };
    expect(snag.context.meta).toEqual({ ok: "yes" });
  });

  it("is absent, not empty, when the host attached nothing", async () => {
    const { handler } = setup();
    const { snag } = (await (await handler(await post("/submit", submitBody()))).json()) as { snag: Snag };
    expect(snag.context.meta).toBeUndefined();
  });
});
