// ============================================================================
// The landing page makes promises. These check they are still true.
// ============================================================================
// The demo tells a visitor to type a specific sentence and watch it get linked
// to an earlier report, or flagged against the changelog. Those are claims
// about thresholds in core/, and the first draft of the copy was already wrong:
// the seeded report was long enough that the suggested phrase scored 0.443
// against a 0.62 threshold and filed as a fresh bug in front of the reader.
//
// Tuning a threshold, rewording a seed, or changing the similarity metric can
// all break the demo silently, on a page whose entire job is being convincing.
// So the copy is data, and the data is tested.
import { describe, expect, it } from "vitest";
import { similarity } from "../src/core/similarity.js";
import { DEDUPE_DEFAULTS } from "../src/core/dedupe.js";
import { matchChangelog, parseChangelog } from "../src/core/changelog.js";
import {
  DEMO_CHANGELOG,
  DUPLICATE_SEED_TEXT,
  SUGGESTED_DUPLICATE_PHRASE,
  SUGGESTED_SHIPPED_PHRASE,
} from "../site/src/promises.js";

describe("the demo does what the page says it will", () => {
  it("links the suggested phrase to the seeded report", () => {
    const { score } = similarity(DUPLICATE_SEED_TEXT, SUGGESTED_DUPLICATE_PHRASE);
    expect(score).toBeGreaterThanOrEqual(DEDUPE_DEFAULTS.strong);
  });

  it("keeps enough headroom that a visitor need not type it exactly", () => {
    // Nobody copies the sentence character for character. These are the ways a
    // reader would naturally paraphrase it, and they all have to clear the bar,
    // with the same-route bonus unavailable because the visitor is on "/".
    const paraphrases = [
      "save button on settings does nothing",
      "the save button on settings does nothing for me",
      "The save button on settings does nothing!",
    ];
    for (const phrase of paraphrases) {
      const { score } = similarity(DUPLICATE_SEED_TEXT, phrase);
      expect(score, phrase).toBeGreaterThanOrEqual(DEDUPE_DEFAULTS.strong);
    }
  });

  it("flags the suggested report against the demo changelog", () => {
    const match = matchChangelog(SUGGESTED_SHIPPED_PHRASE, parseChangelog(DEMO_CHANGELOG));
    expect(match).not.toBeNull();
    expect(match?.line).toContain("CSV");
  });
});
