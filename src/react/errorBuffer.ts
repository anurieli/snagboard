// A small ring buffer of the page's recent JS errors, so a report carries
// whatever went wrong right before someone hit send. This is the single highest
// value thing snagboard captures: it is the difference between "the save button
// is broken" and a stack trace pointing at the line.
//
// Install once, at app start. SSR-safe and idempotent.

import type { CapturedError } from "../types.js";

const MAX = 25;
const buffer: CapturedError[] = [];
let installed = false;

function push(message: string, stack?: string) {
  buffer.push({ message: message.slice(0, 2000), stack: stack?.slice(0, 4000), at: Date.now() });
  if (buffer.length > MAX) buffer.shift();
}

export interface ErrorBufferOptions {
  /**
   * Wrap console.error as well as the window error events. On by default,
   * because most React errors surface there and nowhere else.
   *
   * Turn it off if something else in your stack also wraps console.error and
   * you would rather not have two wrappers.
   */
  wrapConsole?: boolean;
  /**
   * Last look at every captured message before it is buffered. Return null to
   * drop it. Use this to keep tokens, emails, or ids out of reports.
   */
  redact?: (error: CapturedError) => CapturedError | null;
}

let redactFn: ErrorBufferOptions["redact"];

/**
 * Wire global error listeners. Safe to call repeatedly; only the first call
 * does anything.
 */
export function installErrorBuffer(options: ErrorBufferOptions = {}): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  redactFn = options.redact;

  const record = (message: string, stack?: string) => {
    const entry: CapturedError = { message, stack, at: Date.now() };
    const kept = redactFn ? redactFn(entry) : entry;
    if (kept) push(kept.message, kept.stack);
  };

  window.addEventListener("error", (event) => {
    const message = event.message || String(event.error ?? "error");
    record(message, event.error instanceof Error ? event.error.stack : undefined);
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = (event as PromiseRejectionEvent).reason;
    if (reason instanceof Error) record(reason.message, reason.stack);
    else record(`Unhandled rejection: ${String(reason)}`);
  });

  if (options.wrapConsole !== false) {
    const original = console.error.bind(console);
    console.error = (...args: unknown[]) => {
      const first = args[0];
      record(
        args.map((a) => (a instanceof Error ? a.message : String(a))).join(" "),
        first instanceof Error ? first.stack : undefined,
      );
      original(...args);
    };
  }
}

/** A copy of the buffer, oldest first. */
export function snapshotErrors(): CapturedError[] {
  return buffer.slice();
}

/** Drop everything buffered. Mostly useful in tests. */
export function clearErrorBuffer(): void {
  buffer.length = 0;
}
