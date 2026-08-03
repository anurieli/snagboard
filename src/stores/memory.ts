// In-memory store. For tests, and for a demo you do not want to leave anything
// behind. Everything is lost on restart, which is the point.

import type { Snag, SnagComment, SnagFilter, SnagStore, AttachmentRef } from "../types.js";
import { newId } from "../core/id.js";
import { applyFilter } from "./filter.js";

export function memoryStore(): SnagStore {
  const items = new Map<string, Snag>();
  const blobs = new Map<string, { data: Uint8Array; contentType: string }>();

  return {
    describe: () => "memory (nothing is persisted)",

    async create(snag) {
      items.set(snag.id, snag);
      return snag;
    },

    async get(id) {
      return items.get(id) ?? null;
    },

    async list(filter: SnagFilter) {
      return applyFilter([...items.values()], filter);
    },

    async update(id, patch) {
      const existing = items.get(id);
      if (!existing) return null;
      const next = { ...existing, ...patch, id: existing.id };
      items.set(id, next);
      return next;
    },

    async addComment(id, comment: SnagComment) {
      const existing = items.get(id);
      if (!existing) return null;
      const next = { ...existing, comments: [...existing.comments, comment] };
      items.set(id, next);
      return next;
    },

    async putBlob(data, contentType) {
      const ref: AttachmentRef = newId();
      blobs.set(ref, { data, contentType });
      return ref;
    },

    async getBlob(ref) {
      return blobs.get(ref) ?? null;
    },
  };
}
