import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileStore } from "../src/stores/file.js";
import { memoryStore } from "../src/stores/memory.js";
import { sqlStore } from "../src/stores/sql.js";
import { newId } from "../src/core/id.js";
import type { Snag, SnagStore } from "../src/types.js";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "snagboard-"));
  dirs.push(dir);
  return dir;
}

function makeSnag(overrides: Partial<Snag> = {}): Snag {
  const now = Date.now();
  return {
    id: newId(),
    createdAt: now,
    type: "bug",
    text: "something broke",
    lane: "agent",
    laneReason: "test",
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

/** Every store must behave identically. Running one suite against all of them is what guarantees it. */
function contractTests(name: string, make: () => Promise<SnagStore>) {
  describe(`${name} store`, () => {
    it("round-trips a snag", async () => {
      const store = await make();
      await store.init?.();
      const snag = makeSnag();
      await store.create(snag);
      const loaded = await store.get(snag.id);
      expect(loaded?.text).toBe("something broke");
      expect(loaded?.context.route).toBe("/x");
    });

    it("returns null for an unknown id rather than throwing", async () => {
      const store = await make();
      await store.init?.();
      expect(await store.get("nope")).toBeNull();
      expect(await store.update("nope", { status: "done" })).toBeNull();
      expect(
        await store.addComment("nope", { id: "c", at: 1, author: "a", authorId: "a", body: "b" }),
      ).toBeNull();
    });

    it("lists newest first and applies filters", async () => {
      const store = await make();
      await store.init?.();
      await store.create(makeSnag({ createdAt: 1000, text: "older" }));
      await store.create(makeSnag({ createdAt: 2000, text: "newer", lane: "human" }));

      const all = await store.list({});
      expect(all.map((s) => s.text)).toEqual(["newer", "older"]);
      expect(await store.list({ lane: "human" })).toHaveLength(1);
      expect(await store.list({ status: "done" })).toHaveLength(0);
      expect(await store.list({ limit: 1 })).toHaveLength(1);
    });

    it("filters out held and duplicate rows", async () => {
      const store = await make();
      await store.init?.();
      await store.create(makeSnag({ text: "ready", pickableAt: Date.now() - 1000 }));
      await store.create(makeSnag({ text: "held", pickableAt: Date.now() + 600_000 }));
      await store.create(makeSnag({ text: "dupe", duplicateOf: "abc" }));

      const pickable = await store.list({ pickable: true, excludeDuplicates: true });
      expect(pickable.map((s) => s.text)).toEqual(["ready"]);
    });

    it("patches without losing untouched fields", async () => {
      const store = await make();
      await store.init?.();
      const snag = makeSnag();
      await store.create(snag);
      const updated = await store.update(snag.id, { status: "done" });
      expect(updated?.status).toBe("done");
      expect(updated?.text).toBe("something broke");
      expect(updated?.id).toBe(snag.id);
    });

    it("appends comments in order", async () => {
      const store = await make();
      await store.init?.();
      const snag = makeSnag();
      await store.create(snag);
      await store.addComment(snag.id, { id: "1", at: 1, author: "a", authorId: "a", body: "first" });
      const after = await store.addComment(snag.id, {
        id: "2",
        at: 2,
        author: "b",
        authorId: "b",
        body: "second",
      });
      expect(after?.comments.map((c) => c.body)).toEqual(["first", "second"]);
    });

    it("round-trips a blob", async () => {
      const store = await make();
      await store.init?.();
      const data = new Uint8Array([1, 2, 3, 4]);
      const ref = await store.putBlob(data, "image/png");
      const loaded = await store.getBlob(ref);
      expect(loaded?.contentType).toBe("image/png");
      expect(Array.from(loaded!.data)).toEqual([1, 2, 3, 4]);
    });

    it("returns null for an unknown blob", async () => {
      const store = await make();
      await store.init?.();
      expect(await store.getBlob("missing.png")).toBeNull();
    });

    it("tells a voice note apart from a screen recording", async () => {
      // Both are WebM. A store that collapses them serves a voice note as a
      // video, which no browser will play.
      const store = await make();
      await store.init?.();
      const audio = await store.putBlob(new Uint8Array([1]), "audio/webm");
      const video = await store.putBlob(new Uint8Array([2]), "video/webm");
      expect((await store.getBlob(audio))?.contentType).toBe("audio/webm");
      expect((await store.getBlob(video))?.contentType).toBe("video/webm");
    });

    it("ignores the codec parameter MediaRecorder adds", async () => {
      const store = await make();
      await store.init?.();
      const ref = await store.putBlob(new Uint8Array([1]), "audio/webm;codecs=opus");
      const loaded = await store.getBlob(ref);
      expect(loaded?.contentType).toMatch(/^audio\/webm/);
    });
  });
}

contractTests("memory", async () => memoryStore());
contractTests("file", async () => fileStore({ dir: await tempDir() }));
contractTests("sql", async () => {
  // A tiny in-process SQL engine would be a dependency; instead, drive the real
  // SQL builder against a fake that records and answers queries in memory. This
  // proves the store's shape and placeholder handling, not the database.
  const rows = new Map<string, Record<string, unknown>>();
  const blobs = new Map<string, Record<string, unknown>>();
  return sqlStore({
    dialect: "sqlite",
    query: async (sql, params) => {
      const statement = sql.trim().toLowerCase();
      if (statement.startsWith("create")) return [];
      if (statement.startsWith("insert into snags")) {
        const [id, createdAt, reporterId, lane, status, type, pickable, duplicateOf, data] = params;
        rows.set(String(id), {
          id,
          created_at: createdAt,
          reporter_id: reporterId,
          lane,
          status,
          type,
          pickable_at: pickable,
          duplicate_of: duplicateOf,
          data,
        });
        return [];
      }
      if (statement.startsWith("insert into snag_blobs")) {
        const [ref, contentType, data] = params;
        blobs.set(String(ref), { content_type: contentType, data });
        return [];
      }
      if (statement.includes("from snag_blobs")) {
        const found = blobs.get(String(params[0]));
        return found ? [found] : [];
      }
      if (statement.includes("where id =")) {
        const found = rows.get(String(params[0]));
        return found ? [{ data: found.data }] : [];
      }
      // list: apply the same predicates the real engine would.
      let all = [...rows.values()];
      const conditions = /where (.+?) order by/.exec(statement)?.[1] ?? "";
      let index = 0;
      for (const part of conditions.split(" and ").filter(Boolean)) {
        if (part.includes("duplicate_of is null")) {
          all = all.filter((row) => !row.duplicate_of);
          continue;
        }
        const column = part.split(/\s*(=|<=)\s*/)[0].trim();
        const value = params[index++];
        all = all.filter((row) =>
          part.includes("<=") ? Number(row[column]) <= Number(value) : row[column] === value,
        );
      }
      all.sort((a, b) => Number(b.created_at) - Number(a.created_at));
      if (statement.includes("limit")) all = all.slice(0, Number(params[index]));
      return all.map((row) => ({ data: row.data }));
    },
  });
});

describe("file store specifics", () => {
  it("refuses a blob ref that tries to escape the directory", async () => {
    const store = fileStore({ dir: await tempDir() });
    await store.init?.();
    expect(await store.getBlob("../../../etc/passwd")).toBeNull();
    expect(await store.getBlob("/etc/passwd")).toBeNull();
  });

  it("refuses an id that tries to escape the directory", async () => {
    const store = fileStore({ dir: await tempDir() });
    await store.init?.();
    expect(await store.get("../../secret")).toBeNull();
  });

  it("survives a corrupt file rather than failing the whole list", async () => {
    const dir = await tempDir();
    const store = fileStore({ dir });
    await store.init?.();
    await store.create(makeSnag({ text: "good" }));
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path.join(dir, "items", "broken.json"), "{ not json", "utf8");
    const all = await store.list({});
    expect(all.map((s) => s.text)).toEqual(["good"]);
  });

  it("does not interleave concurrent comment writes", async () => {
    const store = fileStore({ dir: await tempDir() });
    await store.init?.();
    const snag = makeSnag();
    await store.create(snag);
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        store.addComment(snag.id, {
          id: String(i),
          at: i,
          author: "a",
          authorId: "a",
          body: `note ${i}`,
        }),
      ),
    );
    const loaded = await store.get(snag.id);
    expect(loaded?.comments).toHaveLength(20);
  });

  it("writes a .gitignore so reports never get committed by accident", async () => {
    const dir = await tempDir();
    const store = fileStore({ dir });
    await store.init?.();
    const { readFile } = await import("node:fs/promises");
    expect(await readFile(path.join(dir, ".gitignore"), "utf8")).toContain("*");
  });
});
