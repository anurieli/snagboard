import { describe, expect, it } from "vitest";
import { triage, DEFAULT_RULES } from "../src/core/triage.js";
import { similarity, contentWords, stem } from "../src/core/similarity.js";
import { findDuplicate } from "../src/core/dedupe.js";
import { parseDuration, pickableAt, isPickable, holdRemaining } from "../src/core/hold.js";
import { parseChangelog, matchChangelog } from "../src/core/changelog.js";
import { acceptImageFiles } from "../src/react/capture.js";
import { resolveTypes } from "../src/react/SnagComposer.js";
import { newId } from "../src/core/id.js";
import type { Snag, SnagContext, TriageInput } from "../src/types.js";

function context(overrides: Partial<SnagContext> = {}): SnagContext {
  return {
    url: "https://app.test/settings",
    route: "/settings",
    title: "Settings",
    viewport: { w: 1440, h: 900 },
    userAgent: "test",
    errors: [],
    ...overrides,
  };
}

function input(overrides: Partial<TriageInput> = {}): TriageInput {
  return { type: "bug", text: "the save button does nothing", context: context(), attachments: [], ...overrides };
}

function snag(overrides: Partial<Snag> = {}): Snag {
  const now = Date.now();
  return {
    id: newId(),
    createdAt: now,
    type: "bug",
    text: "the save button does nothing",
    lane: "agent",
    laneReason: "test",
    status: "open",
    pickableAt: now,
    reporter: { id: "u1", label: "Ari" },
    context: context(),
    attachments: [],
    comments: [],
    ...overrides,
  };
}

describe("triage", () => {
  it("sends feature requests to a human", () => {
    expect(triage(input({ type: "feature", text: "add dark mode" })).lane).toBe("human");
  });

  it("sends notes to a human", () => {
    expect(triage(input({ type: "note", text: "this screen feels busy" })).lane).toBe("human");
  });

  it("sends a bug with a captured stack trace to an agent", () => {
    const result = triage(
      input({ context: context({ errors: [{ message: "TypeError: x is not a function", at: 1 }] }) }),
    );
    expect(result.lane).toBe("agent");
    expect(result.reason).toContain("stack trace");
  });

  it("sends a plain bug on a known route to an agent", () => {
    expect(triage(input()).lane).toBe("agent");
  });

  it("honours the reporter asking for a person, even on a bug with errors", () => {
    const result = triage(
      input({
        wantsHuman: true,
        context: context({ errors: [{ message: "boom", at: 1 }] }),
      }),
    );
    expect(result.lane).toBe("human");
  });

  it("sends a very long report to a human", () => {
    expect(triage(input({ type: "bug", text: "x".repeat(700) })).lane).toBe("human");
  });

  it("lets a host override everything", () => {
    const result = triage(input({ type: "feature" }), { override: () => "agent" });
    expect(result.lane).toBe("agent");
  });

  it("falls through when an override returns undefined", () => {
    expect(triage(input({ type: "feature" }), { override: () => undefined }).lane).toBe("human");
  });

  it("falls back to a human when no rule matches", () => {
    const result = triage(input({ type: "bug", context: context({ route: "" }) }), { rules: DEFAULT_RULES });
    expect(result.lane).toBe("human");
  });
});

describe("similarity", () => {
  it("scores rewordings of the same report highly", () => {
    const result = similarity("the save button does nothing", "save button doesnt do anything");
    expect(result.score).toBeGreaterThan(0.4);
    expect(result.shared).toContain("save");
  });

  it("scores unrelated reports near zero", () => {
    expect(similarity("the save button does nothing", "please add dark mode").score).toBeLessThan(0.2);
  });

  it("survives typos", () => {
    expect(similarity("the save buton is broken", "the save button is broken").score).toBeGreaterThan(0.6);
  });

  it("drops stopwords from content words", () => {
    expect([...contentWords("the save button is broken")]).toEqual(["save", "button", "broken"]);
  });

  it("does not call two short unrelated strings similar", () => {
    expect(similarity("slow", "green").score).toBeLessThanOrEqual(0.2);
  });

  it("stems inflections onto a common root", () => {
    expect(stem("buffers")).toBe("buffer");
    expect(stem("buffering")).toBe("buffer");
    expect(stem("buffered")).toBe("buffer");
    // Short words are left alone rather than mangled.
    expect(stem("does")).toBe("does");
    expect(stem("is")).toBe("is");
  });

  it("matches a report against a differently inflected description", () => {
    const result = similarity(
      "the csv export buffers everything and is slow",
      "rewrote the csv export to stream instead of buffering",
      "containment",
    );
    expect(result.shared).toContain("buffer");
    expect(result.score).toBeGreaterThan(0.5);
  });

  it("containment ignores the length difference that jaccard punishes", () => {
    const long = "when I click the save button on the settings page absolutely nothing happens at all";
    const short = "fixed the save button";
    expect(similarity(long, short, "containment").score).toBeGreaterThan(
      similarity(long, short).score,
    );
  });
});

describe("dedupe", () => {
  it("links a strong match against an open snag", () => {
    const original = snag({ text: "the save button does nothing when I click it" });
    const result = findDuplicate(
      { text: "save button does nothing when clicked", route: "/settings", type: "bug" },
      [original],
    );
    expect(result.duplicateOf).toBe(original.id);
    expect(result.reason).toContain(original.id);
  });

  it("never links across types", () => {
    const original = snag({ type: "feature", text: "the save button does nothing" });
    const result = findDuplicate(
      { text: "the save button does nothing", route: "/settings", type: "bug" },
      [original],
    );
    expect(result.duplicateOf).toBeUndefined();
  });

  it("flags a match against a done snag as possibly fixed rather than duplicate", () => {
    const done = snag({ status: "done", text: "the save button does nothing when I click it" });
    const result = findDuplicate(
      { text: "save button does nothing when clicked", route: "/settings", type: "bug" },
      [done],
    );
    expect(result.duplicateOf).toBeUndefined();
    expect(result.possiblyFixedBy).toBe(done.id);
  });

  it("never chains: a duplicate is not a dedupe target", () => {
    const original = snag({ text: "the save button does nothing when I click it" });
    const alreadyDuplicate = snag({
      text: "the save button does nothing when I click it",
      duplicateOf: original.id,
    });
    const result = findDuplicate(
      { text: "save button does nothing when clicked", route: "/settings", type: "bug" },
      [alreadyDuplicate, original],
    );
    expect(result.duplicateOf).toBe(original.id);
  });

  it("reports weak matches as hints without linking", () => {
    const original = snag({ text: "the save button on the profile form is slow" });
    const result = findDuplicate(
      { text: "the save button colour is wrong", route: "/other", type: "bug" },
      [original],
    );
    expect(result.duplicateOf).toBeUndefined();
    expect(result.similarTo.length).toBeGreaterThan(0);
  });

  it("ignores snags older than the window", () => {
    const old = snag({ createdAt: Date.now() - 60 * 24 * 60 * 60 * 1000 });
    const result = findDuplicate(
      { text: "the save button does nothing", route: "/settings", type: "bug" },
      [old],
    );
    expect(result.duplicateOf).toBeUndefined();
  });

  it("can be turned off", () => {
    const original = snag();
    const result = findDuplicate(
      { text: "the save button does nothing", route: "/settings", type: "bug" },
      [original],
      { enabled: false },
    );
    expect(result.duplicateOf).toBeUndefined();
    expect(result.similarTo).toEqual([]);
  });
});

describe("hold", () => {
  it("parses durations", () => {
    expect(parseDuration("30m")).toBe(1_800_000);
    expect(parseDuration("24h")).toBe(86_400_000);
    expect(parseDuration("2d")).toBe(172_800_000);
    expect(parseDuration(0)).toBe(0);
  });

  it("rejects nonsense", () => {
    expect(() => parseDuration("soon")).toThrow();
  });

  it("holds features and tweaks but not bugs", () => {
    const now = 1_000_000;
    expect(pickableAt("bug", {}, now)).toBe(now);
    expect(pickableAt("feature", {}, now)).toBe(now + 86_400_000);
    expect(pickableAt("tweak", {}, now)).toBe(now + 86_400_000);
  });

  it("lets the host change the window", () => {
    const now = 1_000_000;
    expect(pickableAt("feature", { feature: "48h" }, now)).toBe(now + 172_800_000);
    expect(pickableAt("bug", { bug: "1h" }, now)).toBe(now + 3_600_000);
  });

  it("knows what is pickable", () => {
    expect(isPickable({ pickableAt: Date.now() - 1000 })).toBe(true);
    expect(isPickable({ pickableAt: Date.now() + 60_000 })).toBe(false);
    expect(holdRemaining({ pickableAt: Date.now() - 1 })).toBeNull();
    expect(holdRemaining({ pickableAt: Date.now() + 7_200_000 })).toBe("2h");
  });
});

describe("changelog", () => {
  const markdown = `# Changelog

## 2026-08-01
- Fixed the save button on the settings screen doing nothing
- Added dark mode to the whole application

## 2026-07-20
- Sped up the dashboard
`;

  it("parses entries and remembers their section", () => {
    const entries = parseChangelog(markdown);
    expect(entries).toHaveLength(3);
    expect(entries[0].line).toContain("save button");
    expect(entries[0].section).toBe("2026-08-01");
  });

  it("skips code fences", () => {
    const entries = parseChangelog("# c\n\n```\nnot a changelog entry at all here\n```\n\n- a real entry line\n");
    expect(entries.map((e) => e.line)).toEqual(["a real entry line"]);
  });

  it("matches a report against something already shipped", () => {
    const match = matchChangelog("the save button on settings does nothing", parseChangelog(markdown));
    expect(match?.line).toContain("save button");
    expect(match?.section).toBe("2026-08-01");
  });

  it("does not match an unrelated report", () => {
    expect(matchChangelog("the export to csv is broken", parseChangelog(markdown))).toBeNull();
  });

  it("refuses to match on a single shared word", () => {
    // "dashboard" alone is a coincidence, not evidence that this was shipped.
    expect(matchChangelog("dashboard", parseChangelog(markdown))).toBeNull();
  });
});

describe("acceptImageFiles", () => {
  it("drops non-images and caps the total", () => {
    const files = [
      { type: "image/png" },
      { type: "application/pdf" },
      { type: "image/jpeg" },
      { type: "image/gif" },
    ];
    expect(acceptImageFiles(2, files, 4)).toEqual([{ type: "image/png" }, { type: "image/jpeg" }]);
  });

  it("accepts nothing when already full", () => {
    expect(acceptImageFiles(4, [{ type: "image/png" }], 4)).toEqual([]);
  });
});

describe("ids", () => {
  it("sorts lexicographically in creation order", () => {
    const first = newId(1_700_000_000_000);
    const second = newId(1_700_000_001_000);
    expect(first < second).toBe(true);
  });

  it("does not collide", () => {
    const ids = new Set(Array.from({ length: 2000 }, () => newId()));
    expect(ids.size).toBe(2000);
  });
});

describe("configurable types", () => {
  it("offers all four by default", () => {
    expect(resolveTypes().map((t) => t.key)).toEqual(["bug", "tweak", "feature", "note"]);
  });

  it("shows only the subset a host asked for, in their order", () => {
    expect(resolveTypes(["feature", "bug"]).map((t) => t.key)).toEqual(["feature", "bug"]);
  });

  it("lets a host rename one without inventing it", () => {
    const [first] = resolveTypes([{ key: "bug", label: "Something's broken" }]);
    expect(first.key).toBe("bug");
    expect(first.label).toBe("Something's broken");
    // An unspecified hint keeps the default rather than going blank.
    expect(first.hint).toBe("Something is broken");
  });

  it("drops a key that is not a SnagType", () => {
    expect(resolveTypes(["bug", "epic" as never]).map((t) => t.key)).toEqual(["bug"]);
  });

  it("falls back rather than shipping a form nobody can submit", () => {
    expect(resolveTypes([]).map((t) => t.key)).toHaveLength(4);
    expect(resolveTypes(["nonsense" as never]).map((t) => t.key)).toHaveLength(4);
  });
});
