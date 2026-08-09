// ============================================================================
// The things the landing page tells a visitor to try.
// ============================================================================
// The page says "type this and watch it get linked to an earlier report".
// That is a promise about real behaviour, made by marketing copy, and it broke
// the first time it was written: the seeded report was long enough that the
// suggested phrase scored 0.443 against a 0.62 threshold and quietly filed as
// a fresh bug.
//
// So the copy and the seed data both come from here, and tests/site.test.ts
// asserts they still behave as advertised. A demo that lies is worse than no
// demo.
//
// Deliberately free of imports: the library's test runner reads this file
// directly, without the site's build aliases.
// ============================================================================

/**
 * The seeded report a visitor's duplicate should be linked to.
 *
 * Kept short on purpose. Similarity is balanced rather than containment-based
 * for duplicates, so every extra clause in here dilutes the score of a short
 * report typed by a real person and pushes it under the threshold.
 */
export const DUPLICATE_SEED_TEXT = "The save button on settings does nothing when I tap it.";

/** What the page tells them to type. */
export const SUGGESTED_DUPLICATE_PHRASE = "the save button on settings does nothing";

/** The line in the demo's changelog, and the report that should match it. */
export const DEMO_CHANGELOG = "## 0.4.1\n\n- Fixed CSV export downloading an empty file.\n";
export const SUGGESTED_SHIPPED_PHRASE = "CSV export downloads an empty file";
