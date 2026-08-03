// The one place filtering + ordering is implemented, shared by every store that
// cannot push the filter down into a query engine. Keeping it here means the
// file store and the memory store cannot drift from each other, and it means a
// store author has one less thing to get subtly wrong.

import type { Snag, SnagFilter } from "../types.js";

/** Newest first, then the filter, then the limit. */
export function applyFilter(all: Snag[], filter: SnagFilter = {}, now = Date.now()): Snag[] {
  const out = all
    .filter((s) => {
      if (filter.lane && s.lane !== filter.lane) return false;
      if (filter.status && s.status !== filter.status) return false;
      if (filter.type && s.type !== filter.type) return false;
      if (filter.reporterId && s.reporter.id !== filter.reporterId) return false;
      if (filter.pickable && (s.pickableAt ?? 0) > now) return false;
      if (filter.excludeDuplicates && s.duplicateOf) return false;
      return true;
    })
    .sort((a, b) => b.createdAt - a.createdAt);

  return filter.limit ? out.slice(0, filter.limit) : out;
}
