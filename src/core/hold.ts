// ============================================================================
// HOLD: the soak window before anything becomes pickable.
// ============================================================================
// A feature request that has been on the board for ten seconds is one person's
// opinion. The same request after a day, with three other people having filed
// something like it, is a signal. The hold exists so that the second thing can
// happen before an agent starts building the first.
//
// It also buys the cheapest kind of deduplication there is: reports about the
// same thing tend to arrive in a cluster, and holding the first one means the
// second one finds it sitting there.
//
// Bugs hold for zero by default. A broken thing does not get better by waiting,
// and the cost of fixing the same bug twice is small compared to leaving it
// live for a day.
// ============================================================================

import type { SnagType } from "../types.js";

/** Milliseconds, or a suffixed string: `"30m"`, `"24h"`, `"2d"`, `"0"`. */
export type Duration = number | string;

const UNITS: Record<string, number> = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
};

export function parseDuration(value: Duration): number {
  if (typeof value === "number") return Math.max(0, value);
  const match = /^(\d+(?:\.\d+)?)\s*([smhd])?$/i.exec(value.trim());
  if (!match) throw new Error(`snagboard: cannot read duration "${value}" (try "24h")`);
  return Math.max(0, Number(match[1]) * (UNITS[(match[2] ?? "s").toLowerCase()] ?? 1000));
}

export type HoldConfig = Partial<Record<SnagType, Duration>>;

/**
 * Bugs are actionable immediately. Tweaks and features soak for a day so that
 * duplicates and second opinions can arrive first. Notes never become "work",
 * so they hold at zero and simply sit in the human lane.
 */
export const DEFAULT_HOLD: Required<HoldConfig> = {
  bug: 0,
  tweak: "24h",
  feature: "24h",
  note: 0,
};

/** When this snag becomes pickable. Equal to `now` when there is no hold. */
export function pickableAt(type: SnagType, config: HoldConfig = {}, now = Date.now()): number {
  const merged = { ...DEFAULT_HOLD, ...config };
  return now + parseDuration(merged[type] ?? 0);
}

/** True when the hold has expired and an agent may start. */
export function isPickable(snag: { pickableAt?: number }, now = Date.now()): boolean {
  return (snag.pickableAt ?? 0) <= now;
}

/** "holding, 14h left", or null once it is pickable. */
export function holdRemaining(snag: { pickableAt?: number }, now = Date.now()): string | null {
  const remaining = (snag.pickableAt ?? 0) - now;
  if (remaining <= 0) return null;
  if (remaining < 60 * 1000) return "under a minute";
  if (remaining < 60 * 60 * 1000) return `${Math.round(remaining / 60000)}m`;
  if (remaining < 24 * 60 * 60 * 1000) return `${Math.round(remaining / 3600000)}h`;
  return `${Math.round(remaining / 86400000)}d`;
}
