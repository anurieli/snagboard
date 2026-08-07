// ============================================================================
// FILE STORE: the zero-setup default.
// ============================================================================
// Snags become JSON files under `.snag/items/`, images become files under
// `.snag/blobs/`. No database, no migration, no credentials, nothing to
// provision. Point it at a directory and it works.
//
// This is what makes the common case a five-minute install: you are a developer
// building your own app on localhost, you want the tab and the board, and you
// do not want to add a table to anything. It is also the reason the CLI can
// work the board with no server running and no token at all: an agent on the
// same machine just reads the directory.
//
// WHERE IT DOES NOT WORK: any deployment with an ephemeral or read-only
// filesystem, which includes most serverless hosting (Vercel, Lambda,
// Cloudflare). Reports would vanish on the next deploy. `snag doctor` warns
// about this, and the moment real users are filing reports you want `sqlStore`
// or a store of your own. See docs/stores.md.
//
// Concurrency: every mutation goes through a promise chain, so two writes to the
// same file cannot interleave within one process. Across processes there is no
// lock, which is fine for its intended use (one dev server, one agent) and not
// fine for a cluster. Another reason production wants a real store.
// ============================================================================

import { mkdir, readFile, writeFile, readdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import type { Snag, SnagComment, SnagFilter, SnagStore, AttachmentRef } from "../types.js";
import { newId } from "../core/id.js";
import { applyFilter } from "./filter.js";

export interface FileStoreOptions {
  /** Defaults to `.snag` in the current working directory. */
  dir?: string;
}

// The file store has nowhere to put a content type except the filename, so the
// map has to be a bijection: `audio/webm` and `video/webm` cannot both be
// `.webm` or a voice note reads back as a video. `.weba` is the standard
// extension for WebM audio and exists for exactly this reason.
const EXT_BY_TYPE: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "audio/webm": "weba",
  "audio/ogg": "oga",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/wav": "wav",
  "video/webm": "webm",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
};

/**
 * MediaRecorder reports `audio/webm;codecs=opus`, not `audio/webm`. The codec
 * matters to the encoder and to nothing else here, so the lookup uses the base
 * type. Getting this wrong is how a voice note becomes an unplayable `.bin`.
 */
function baseType(contentType: string): string {
  return contentType.split(";")[0].trim().toLowerCase();
}

/** Reject anything that could escape the blob directory. Refs we mint are safe; refs off the wire are not. */
function safeRef(ref: string): string | null {
  return /^[a-z0-9]+\.[a-z0-9]+$/i.test(ref) ? ref : null;
}

export function fileStore(options: FileStoreOptions = {}): SnagStore {
  const root = path.resolve(options.dir ?? path.join(process.cwd(), ".snag"));
  const itemsDir = path.join(root, "items");
  const blobsDir = path.join(root, "blobs");

  // Serialises every mutation in this process. Reads are not queued; a read may
  // see a slightly stale item, which for a feedback queue is harmless.
  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  }

  async function ensure() {
    await mkdir(itemsDir, { recursive: true });
    await mkdir(blobsDir, { recursive: true });
    // A store full of bug reports and screenshots of your app is not something
    // you want to push by accident.
    const ignore = path.join(root, ".gitignore");
    if (!existsSync(ignore)) {
      await writeFile(
        ignore,
        "# Written by snagboard. Reports and screenshots stay on this machine.\n*\n",
        "utf8",
      );
    }
  }

  async function readItem(id: string): Promise<Snag | null> {
    if (!/^[a-z0-9]+$/i.test(id)) return null;
    try {
      return JSON.parse(await readFile(path.join(itemsDir, `${id}.json`), "utf8")) as Snag;
    } catch {
      return null;
    }
  }

  async function writeItem(snag: Snag): Promise<Snag> {
    await ensure();
    await writeFile(path.join(itemsDir, `${snag.id}.json`), JSON.stringify(snag, null, 2), "utf8");
    return snag;
  }

  return {
    describe: () => `file (${root})`,

    async init() {
      await ensure();
    },

    async create(snag) {
      return serial(() => writeItem(snag));
    },

    get: readItem,

    async list(filter: SnagFilter) {
      await ensure();
      const files = (await readdir(itemsDir)).filter((f) => f.endsWith(".json"));
      const all: Snag[] = [];
      for (const f of files) {
        const snag = await readItem(f.replace(/\.json$/, ""));
        // A half-written or hand-edited file should not take down the board.
        if (snag) all.push(snag);
      }
      return applyFilter(all, filter);
    },

    async update(id, patch) {
      return serial(async () => {
        const existing = await readItem(id);
        if (!existing) return null;
        return writeItem({ ...existing, ...patch, id: existing.id });
      });
    },

    async addComment(id, comment: SnagComment) {
      return serial(async () => {
        const existing = await readItem(id);
        if (!existing) return null;
        return writeItem({ ...existing, comments: [...existing.comments, comment] });
      });
    },

    async putBlob(data, contentType) {
      await ensure();
      const ext = EXT_BY_TYPE[baseType(contentType)] ?? "bin";
      const ref = `${newId()}.${ext}`;
      await writeFile(path.join(blobsDir, ref), data);
      return ref;
    },

    async getBlob(ref: AttachmentRef) {
      const safe = safeRef(ref);
      if (!safe) return null;
      try {
        const data = await readFile(path.join(blobsDir, safe));
        const ext = safe.split(".").pop() ?? "";
        const contentType =
          Object.entries(EXT_BY_TYPE).find(([, e]) => e === ext)?.[0] ?? "application/octet-stream";
        return { data: new Uint8Array(data), contentType };
      } catch {
        return null;
      }
    },
  };
}

/** Delete everything the file store has written. Used by `snag reset` and tests. */
export async function clearFileStore(dir?: string): Promise<void> {
  await rm(path.resolve(dir ?? path.join(process.cwd(), ".snag")), { recursive: true, force: true });
}
