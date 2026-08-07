// ============================================================================
// SCREENSHOTS
// ============================================================================
// snagboard imports no screenshot library. That is deliberate, and it is the
// one place this library is less magic than it could be, on purpose.
//
// A library that dynamically imports an optional peer has two bad options: a
// literal `import("modern-screenshot")` breaks the build of every host that did
// not install it, and a computed specifier defeats the bundler and fails at
// runtime in the browser. So the host passes the module in, in one line:
//
//   import { domToPng } from "modern-screenshot"
//   import { modernScreenshotCapture } from "snagboard/react"
//
//   <SnagWidget adapter={snag} capture={modernScreenshotCapture(domToPng)} />
//
// Leave `capture` off and the camera button simply does not render. Everything
// else, including the reporter attaching their own screenshot from the OS,
// works exactly the same.
//
// USE modern-screenshot, NOT html2canvas. Both re-implement CSS rendering
// rather than asking the browser, but html2canvas stopped at a CSS snapshot
// that predates `oklch()` and `lab()`, and it throws on colours it cannot
// parse. Tailwind v4 emits oklch for every default colour, so on a large share
// of modern apps html2canvas returns a blank or broken image. The
// html2canvasCapture helper below is kept for hosts that already ship it and
// know their CSS is in range.
//
// FIDELITY, stated plainly because it will come up: neither library is a real
// screenshot. Cross-origin images, canvas, WebGL, and heavy filters come back
// imperfect or blank in both. This is a good hint of what the reporter was
// looking at, not a record of it. For a true capture, take a screen recording
// (useMediaCapture.ts), which is the browser's own compositor and always
// correct, or supply your own CaptureFn.
// ============================================================================

/** Cap the capture so a slow or stuck render can never freeze the send. */
export const CAPTURE_TIMEOUT_MS = 8000;

/** Anything that can turn the current page into an image blob. */
export type CaptureFn = () => Promise<Blob | null>;

/**
 * The widget marks its own DOM `data-snag-ignore`. Both capture helpers skip
 * those nodes, so a report never contains a picture of the composer that
 * produced it.
 */
const IGNORE_ATTR = "data-snag-ignore";

function isIgnored(node: unknown): boolean {
  return (
    typeof (node as Element)?.hasAttribute === "function" &&
    (node as Element).hasAttribute(IGNORE_ATTR)
  );
}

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

export type Html2CanvasCaptureOptions = ScreenshotOptions;

/**
 * Structurally typed for the same reason: this file never imports
 * modern-screenshot, which is what keeps it an optional peer.
 */
type DomToPngLike = (
  node: Node,
  options?: Record<string, unknown>,
) => Promise<string>;

export interface ScreenshotOptions {
  /** Cap the pixel ratio. A retina full-page shot is megabytes for no extra signal. Default 1.5. */
  maxScale?: number;
  /** Background for transparent areas. Default white. */
  backgroundColor?: string;
  /** Merged into the underlying call, last. */
  extra?: Record<string, unknown>;
}

/**
 * Build a CaptureFn from the `domToPng` you imported from modern-screenshot.
 * This is the recommended helper: see the note at the top of this file about
 * html2canvas and `oklch()`.
 */
export function modernScreenshotCapture(
  domToPng: DomToPngLike,
  options: ScreenshotOptions = {},
): CaptureFn {
  return async function capture() {
    if (typeof window === "undefined") return null;
    try {
      const dataUrl = await domToPng(document.body, {
        filter: (node: Node) => !isIgnored(node),
        scale: Math.min(window.devicePixelRatio || 1, options.maxScale ?? 1.5),
        backgroundColor: options.backgroundColor ?? "#ffffff",
        ...options.extra,
      });
      if (!dataUrl || !dataUrl.startsWith("data:")) return null;
      const response = await fetch(dataUrl);
      return await response.blob();
    } catch (error) {
      // A failed screenshot must never cost someone their report.
      console.warn("[snagboard] screenshot failed", error);
      return null;
    }
  };
}

/**
 * Build a CaptureFn from the html2canvas module you imported. Prefer
 * `modernScreenshotCapture` unless you already ship html2canvas and know your
 * CSS contains no `oklch()` or `lab()` colours.
 */
export function html2canvasCapture(
  html2canvas: Html2CanvasLike,
  options: Html2CanvasCaptureOptions = {},
): CaptureFn {
  return async function capture() {
    if (typeof window === "undefined") return null;
    try {
      const canvas = await html2canvas(document.body, {
        ignoreElements: (element: Element) => isIgnored(element),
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
