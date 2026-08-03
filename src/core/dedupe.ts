// ============================================================================
// DEDUPE: five people report the same broken button, you get one thing to fix.
// ============================================================================
// Runs at submit time against the snags already on the board.
//
// Three outcomes, and the difference between them matters:
//
//   duplicate    strong match against an OPEN or CLAIMED snag. The new report
//                is linked to the original and does not get forwarded to your
//                tracker, so five reports make one issue. The row still exists
//                in full, with the reporter's own words, because "who else hit
//                this" is information you want.
//
//   possibly     strong match against a snag already marked DONE. Not a
//   fixed      duplicate: it is a signal that either your fix did not work or
//                this person is on a stale build. Flagged, never suppressed.
//
//   similar      weak match. Nothing happens automatically. The board shows a
//                "looks like these" hint and a person decides.
//
// NOTHING IS EVER DELETED OR MERGED. The reporter's words are the artefact.
// Linking is reversible; losing a report is not.
// ============================================================================

import type { Snag } from "../types.js";
import { similarity } from "./similarity.js";

export interface DedupeConfig {
  /** At or above this, link as a duplicate. Default 0.62. */
  strong?: number;
  /**
   * At or above this, record as a hint only. Default 0.3, deliberately
   * generous: a wrong hint costs a glance, a missed one costs duplicated work.
   */
  weak?: number;
  /** Added to the score when both reports came from the same route. Default 0.08. */
  sameRouteBonus?: number;
  /** Ignore snags older than this when comparing. Default 30 days. */
  maxAgeMs?: number;
  /** How many recent snags to compare against. Default 300. */
  window?: number;
  /** Set false to turn duplicate linking off entirely. Default true. */
  enabled?: boolean;
}

export const DEDUPE_DEFAULTS = {
  strong: 0.62,
  weak: 0.3,
  sameRouteBonus: 0.08,
  maxAgeMs: 30 * 24 * 60 * 60 * 1000,
  window: 300,
  enabled: true,
} satisfies Required<DedupeConfig>;

export interface SimilarRef {
  id: string;
  score: number;
  /** The words both reports used. This is the reason, in the reporter's own vocabulary. */
  shared: string[];
}

export interface DedupeResult {
  /** Id of the open snag this duplicates, if any. */
  duplicateOf?: string;
  /** Id of the already-done snag this looks like, if any. */
  possiblyFixedBy?: string;
  /** Weak matches worth a human glance. Highest first, capped at 3. */
  similarTo: SimilarRef[];
  /** Plain-English account of what matched, for the board and the CLI. */
  reason?: string;
}

interface Candidate {
  text: string;
  route: string;
  type: Snag["type"];
}

/**
 * Compare one incoming report against the board.
 *
 * Only compares like with like: a bug never duplicates a feature request, even
 * when the words line up, because the work they imply is different.
 */
export function findDuplicate(
  candidate: Candidate,
  existing: Snag[],
  config: DedupeConfig = {},
): DedupeResult {
  const settings = { ...DEDUPE_DEFAULTS, ...config };
  if (!settings.enabled) return { similarTo: [] };

  const cutoff = Date.now() - settings.maxAgeMs;
  const pool = existing
    .filter((snag) => snag.createdAt >= cutoff)
    .filter((snag) => snag.type === candidate.type)
    // Never chain: a duplicate points at the canonical original, never at
    // another duplicate, so the count on the original stays true.
    .filter((snag) => !snag.duplicateOf)
    .slice(0, settings.window);

  const scored = pool
    .map((snag) => {
      const detail = similarity(candidate.text, snag.text);
      const sameRoute = Boolean(candidate.route) && snag.context.route === candidate.route;
      const score = Math.min(1, detail.score + (sameRoute ? settings.sameRouteBonus : 0));
      return { snag, score, shared: detail.shared };
    })
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  if (!best || best.score < settings.weak) return { similarTo: [] };

  const similarTo: SimilarRef[] = scored
    .filter((entry) => entry.score >= settings.weak)
    .slice(0, 3)
    .map((entry) => ({ id: entry.snag.id, score: round(entry.score), shared: entry.shared }));

  if (best.score >= settings.strong) {
    const words = best.shared.slice(0, 5).join(", ");
    if (best.snag.status === "done") {
      return {
        possiblyFixedBy: best.snag.id,
        similarTo,
        reason: `looks like ${best.snag.id}, which is already marked done (shared: ${words})`,
      };
    }
    return {
      duplicateOf: best.snag.id,
      similarTo,
      reason: `same as ${best.snag.id} (shared: ${words})`,
    };
  }

  return { similarTo, reason: `might relate to ${best.snag.id} (shared: ${best.shared.slice(0, 5).join(", ")})` };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
