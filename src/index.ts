// The isomorphic entry point: types and pure logic only. Safe to import
// anywhere, including edge runtimes and the browser. Nothing here touches the
// filesystem, the DOM, or React.
//
//   import { triage, DEFAULT_RULES } from "snagboard"
//   import { SnagWidget }            from "snagboard/react"
//   import { createSnagHandler }     from "snagboard/server"
//   import { fileStore }             from "snagboard/stores/file"

export type {
  Attachment,
  AttachmentRef,
  TypeOption,
  CapturedError,
  Snag,
  SnagAdapter,
  SnagComment,
  SnagContext,
  SnagFilter,
  SnagForward,
  SnagLane,
  SnagStatus,
  SnagStore,
  SnagSubmission,
  SnagType,
  TriageInput,
  TriageResult,
  TriageRule,
  Viewer,
} from "./types.js";

export { triage, DEFAULT_RULES, FALLBACK, LONG_REPORT_CHARS } from "./core/triage.js";
export type { TriageConfig, TriageFn } from "./core/triage.js";
export { findDuplicate, DEDUPE_DEFAULTS } from "./core/dedupe.js";
export type { DedupeConfig, DedupeResult, SimilarRef } from "./core/dedupe.js";
export { similarity, normalize, contentWords, trigrams } from "./core/similarity.js";
export type { SimilarityDetail } from "./core/similarity.js";
export { pickableAt, isPickable, holdRemaining, parseDuration, DEFAULT_HOLD } from "./core/hold.js";
export type { Duration, HoldConfig } from "./core/hold.js";
export { parseChangelog, matchChangelog } from "./core/changelog.js";
export type { ChangelogEntry, ChangelogMatch } from "./core/changelog.js";
export { newId } from "./core/id.js";
export { applyFilter } from "./stores/filter.js";
