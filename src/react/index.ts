"use client";

// Everything that runs in the browser.
//
//   import { SnagWidget, SnagBoard, createHttpAdapter, installErrorBuffer } from "snagboard/react"
//   import "snagboard/styles.css"

export { SnagWidget } from "./SnagWidget.js";
export type { SnagWidgetProps, SnagMode } from "./SnagWidget.js";
export { SnagComposer, SnagRecordingBar, resolveTypes } from "./SnagComposer.js";
export type { SnagComposerProps, ComposerOutcome } from "./SnagComposer.js";
export { SnagBoard } from "./SnagBoard.js";
export type { SnagBoardProps } from "./SnagBoard.js";
export { createHttpAdapter } from "./http.js";
export type { HttpAdapterOptions } from "./http.js";
export { installErrorBuffer, snapshotErrors, clearErrorBuffer } from "./errorBuffer.js";
export type { ErrorBufferOptions } from "./errorBuffer.js";
export {
  modernScreenshotCapture,
  html2canvasCapture,
  acceptImageFiles,
  withTimeout,
  CAPTURE_TIMEOUT_MS,
} from "./capture.js";
export type { CaptureFn, ScreenshotOptions, Html2CanvasCaptureOptions } from "./capture.js";
export { useDictation } from "./useDictation.js";
export type { Dictation } from "./useDictation.js";
export { useMediaCapture, formatSeconds } from "./useMediaCapture.js";
export type { MediaCapture, MediaCaptureOptions, RecordingState, Recording } from "./useMediaCapture.js";
export { flushOutbox, listQueued, watchOutbox } from "./outbox.js";
export type { QueuedSnag, FlushResult } from "./outbox.js";

export type {
  Attachment,
  AttachmentKind,
  TypeOption,
  Snag,
  SnagAdapter,
  SnagFilter,
  SnagLane,
  SnagStatus,
  SnagSubmission,
  SnagType,
  Viewer,
} from "../types.js";
