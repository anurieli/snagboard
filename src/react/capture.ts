// ============================================================================
// SCREENSHOTS
// ============================================================================
// snagboard does NOT import html2canvas. That is deliberate, and it is the one
// place this library is less magic than it could be, on purpose.
//
// A library that dynamically imports an optional peer has two bad options: a
// literal `import("html2canvas")` breaks the build of every host that did not
// install it, and a computed specifier defeats the bundler and fails at runtime
// in the browser. So the host passes the module in, in one line:
//
//   import html2canvas from "html2canvas"
//   import { html2canvasCapture } from "snagboard/react"
//
//   <SnagWidget adapter={snag} capture={html2canvasCapture(html2canvas)} />
//
// Leave `capture` off and the camera button simply does not render. Everything
// else, including the reporter attaching their own screenshot from the OS,
// works exactly the same.
//
// FIDELITY, stated plainly because it will come up: html2canvas re-implements
// CSS rendering rather than asking the browser, so heavy filters, some
// transforms, cross-origin images, and canvas/WebGL come back imperfect or
// blank. It is a good hint of what the reporter was looking at, not a record.
// Supply your own CaptureFn if you need better.
// ============================================================================

/** Cap the capture so a slow or stuck render can never freeze the send. */
export const CAPTURE_TIMEOUT_MS = 8000;

/** Anything that can turn the current page into an image blob. */
export type CaptureFn = () => Promise<Blob | null>;

/** Resolve to null after `ms` rather than hanging forever. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([
    promise,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

/**
 * Structurally typed so this file never has to import html2canvas, which is
 * what keeps it an optional peer rather than a hard dependency.
 */
type Html2CanvasLike = (
  element: HTMLElement,
  options?: Record<string, unknown>,
) => Promise<{ toBlob(callback: (blob: Blob | null) => void, type?: string): void }>;

export interface Html2CanvasCaptureOptions {
  /** Cap the pixel ratio. A retina full-page shot is megabytes for no extra signal. Default 1.5. */
  maxScale?: number;
  /** Background for transparent areas. Default white. */
  backgroundColor?: string;
  /** Merged into the html2canvas call, last. */
  extra?: Record<string, unknown>;
}

/**
 * Build a CaptureFn from the html2canvas module you imported.
 *
 * The widget marks its own DOM with `data-snag-ignore`, and this excludes any
 * element carrying that attribute, so a report never contains a picture of the
 * composer that produced it.
 */
export function html2canvasCapture(
  html2canvas: Html2CanvasLike,
  options: Html2CanvasCaptureOptions = {},
): CaptureFn {
  return async function capture() {
    if (typeof window === "undefined") return null;
    try {
      const canvas = await html2canvas(document.body, {
        ignoreElements: (element: Element) => element.hasAttribute?.("data-snag-ignore"),
        logging: false,
        useCORS: true,
        scale: Math.min(window.devicePixelRatio || 1, options.maxScale ?? 1.5),
        backgroundColor: options.backgroundColor ?? "#ffffff",
        width: window.innerWidth,
        height: window.innerHeight,
        x: window.scrollX,
        y: window.scrollY,
        windowWidth: document.documentElement.scrollWidth,
        windowHeight: document.documentElement.scrollHeight,
        ...options.extra,
      });
      return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    } catch (error) {
      // A failed screenshot must never cost someone their report.
      console.warn("[snagboard] screenshot failed", error);
      return null;
    }
  };
}

/**
 * Given how many images are already attached and a batch of incoming files,
 * return the subset to accept: non-images dropped, total capped at `max`.
 * Pure, so the rule is testable without mounting anything.
 */
export function acceptImageFiles<F extends { type: string }>(
  currentCount: number,
  files: Iterable<F>,
  max: number,
): F[] {
  const accepted: F[] = [];
  let count = currentCount;
  for (const file of files) {
    if (!file.type.startsWith("image/")) continue;
    if (count >= max) break;
    accepted.push(file);
    count++;
  }
  return accepted;
}
