// ============================================================================
// CHANGELOG CHECK: "we already shipped that".
// ============================================================================
// A steady share of reports are about something fixed last week by someone on a
// cached build, or about a thing you shipped and forgot you shipped. Checking
// the new report against your recent changelog costs nothing and catches both.
//
// It never blocks a submission. It attaches a note saying which changelog line
// it resembles, and a person or an agent decides what that means. The most
// likely correct action is "ask them to reload", and no tool should do that
// automatically.
// ============================================================================

import { similarity } from "./similarity.js";

export interface ChangelogEntry {
  /** The line as written. */
  line: string;
  /** Which heading it sat under, when there was one. Usually a version or date. */
  section?: string;
}

/**
 * Pull candidate lines out of a markdown changelog.
 *
 * Assumes the near-universal convention that a changelog is newest-first, so
 * "recent" means "near the top". Takes bullet points and bold lead-ins, skips
 * headings, code fences, and link definitions.
 */
export function parseChangelog(markdown: string, limit = 60): ChangelogEntry[] {
  const entries: ChangelogEntry[] = [];
  let section: string | undefined;
  let inFence = false;

  for (const raw of markdown.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !line) continue;

    if (line.startsWith("#")) {
      section = line.replace(/^#+\s*/, "").trim();
      continue;
    }
    const bullet = /^[-*+]\s+(.*)$/.exec(line);
    const text = bullet ? bullet[1] : line;
    // Strip markdown noise so the words compare cleanly.
    const cleaned = text
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[`*_]/g, "")
      .trim();
    if (cleaned.length < 12) continue;

    entries.push({ line: cleaned, section });
    if (entries.length >= limit) break;
  }
  return entries;
}

export interface ChangelogMatch {
  line: string;
  section?: string;
  score: number;
  shared: string[];
}

/**
 * At least this many shared content words before a changelog line counts as a
 * match. Containment scoring makes a one-word report match anything containing
 * that word, and "slow" against "sped up the dashboard" is not evidence of
 * anything. Two words is the difference between a coincidence and a claim.
 */
export const MIN_SHARED_WORDS = 2;

/**
 * Best changelog line matching this report, or null.
 *
 * Compared by containment rather than the balanced score used for duplicates:
 * a changelog line is terse and a bug report rambles, so measuring shared
 * vocabulary against the shorter side is the only way a real match survives the
 * length difference.
 */
export function matchChangelog(
  text: string,
  entries: ChangelogEntry[],
  threshold = 0.5,
): ChangelogMatch | null {
  let best: ChangelogMatch | null = null;
  for (const entry of entries) {
    const detail = similarity(text, entry.line, "containment");
    if (detail.shared.length < MIN_SHARED_WORDS) continue;
    if (detail.score >= threshold && (!best || detail.score > best.score)) {
      best = {
        line: entry.line,
        section: entry.section,
        score: Math.round(detail.score * 100) / 100,
        shared: detail.shared,
      };
    }
  }
  return best;
}
