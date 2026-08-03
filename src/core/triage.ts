// ============================================================================
// TRIAGE: deciding whether a snag needs a human or just an agent.
// ============================================================================
// This is the one piece of judgement snagboard makes on its own, so it is
// deliberately dumb, ordered, and readable. No model runs here. Every decision
// carries a plain-English reason that shows on the board, so when it puts
// something in the wrong lane you can see exactly which rule did it.
//
// Rules are evaluated in order; first match wins. Hosts can prepend their own,
// replace the set entirely, or ignore all of it and pass a function.
// ============================================================================

import type { TriageInput, TriageResult, TriageRule, SnagLane } from "../types.js";

/**
 * The default rules, in evaluation order.
 *
 * The through-line: an agent can act when the report is about something
 * concrete that is already wrong. A human has to act when the report implies a
 * decision about what the product should be. Everything ambiguous goes to the
 * human, because an agent burning a cycle on a misrouted feature request is
 * worse than a human glancing at a misrouted bug.
 */
export const DEFAULT_RULES: TriageRule[] = [
  {
    name: "the reporter asked for a person",
    lane: "human",
    when: (i) => i.wantsHuman === true,
  },
  {
    name: "a feature ask is a product decision",
    lane: "human",
    when: (i) => i.type === "feature",
  },
  {
    name: "a note is an opinion, not a task",
    lane: "human",
    when: (i) => i.type === "note",
  },
  {
    name: "the page threw an error, so there is a stack trace to work from",
    lane: "agent",
    when: (i) => i.context.errors.length > 0,
  },
  {
    name: "a tweak is a small concrete change",
    lane: "agent",
    when: (i) => i.type === "tweak",
  },
  {
    name: "the report is long enough to be describing something subtle",
    lane: "human",
    when: (i) => i.text.trim().length > LONG_REPORT_CHARS,
  },
  {
    name: "a bug on a known page is actionable",
    lane: "agent",
    when: (i) => i.type === "bug" && i.context.route.length > 0,
  },
];

/**
 * Past this many characters a report is usually a story, not an instruction,
 * and stories need a person. Tuned from real submissions: one-line bug reports
 * run 40 to 200 characters, and anything past ~600 has almost always turned out
 * to carry a "and while I'm here..." that an agent would act on too literally.
 */
export const LONG_REPORT_CHARS = 600;

/** Where anything unmatched goes. Ambiguity is a human's problem, not an agent's. */
export const FALLBACK: TriageResult = {
  lane: "human",
  reason: "nothing matched, so a person should look first",
};

/**
 * A host-supplied override. Return a lane to decide, or `undefined` to fall
 * through to the rules below it.
 */
export type TriageFn = (input: TriageInput) => SnagLane | TriageResult | undefined;

export interface TriageConfig {
  /** Runs before every rule. Use this for app-specific knowledge. */
  override?: TriageFn;
  /** Replaces DEFAULT_RULES entirely when given. */
  rules?: TriageRule[];
  /** Appended after DEFAULT_RULES, before the fallback. */
  extraRules?: TriageRule[];
}

/** Decide the lane for one submission. Pure: same input, same answer, always. */
export function triage(input: TriageInput, config: TriageConfig = {}): TriageResult {
  if (config.override) {
    const decided = config.override(input);
    if (typeof decided === "string") {
      return { lane: decided, reason: "your triage override" };
    }
    if (decided) return decided;
  }

  const rules = [...(config.rules ?? DEFAULT_RULES), ...(config.extraRules ?? [])];
  for (const rule of rules) {
    if (rule.when(input)) return { lane: rule.lane, reason: rule.name };
  }
  return FALLBACK;
}
