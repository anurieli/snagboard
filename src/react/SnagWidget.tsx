"use client";

// ============================================================================
// THE WIDGET: a tab on the edge of the page, and the composer behind it.
// ============================================================================
// Mount it once inside your authenticated shell. It renders a small draggable
// tab against the right edge; tapping it opens a composer. What the reporter
// supplies is a type, some words, and optionally images. What it captures
// without being asked is the URL, the route, the title, the viewport, the user
// agent, and the JS errors the page just threw.
//
// It never renders unless there is a viewer, because an anonymous report has no
// one to reply to and no way to scope the board.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import type { Attachment, SnagAdapter, SnagType, Viewer } from "../types.js";
import { useDictation } from "./useDictation.js";
import { snapshotErrors } from "./errorBuffer.js";
import { CAPTURE_TIMEOUT_MS, acceptImageFiles, withTimeout, type CaptureFn } from "./capture.js";
import { IconCamera, IconCheck, IconClose, IconImage, IconMic, IconSend, IconSpinner } from "./icons.js";

const POSITION_KEY = "snagboard.tab.top";
const TYPE_KEY = "snagboard.last.type";
const TAB_HEIGHT = 132;
const DEFAULT_TOP_FRACTION = 0.42;

const TYPES: { key: SnagType; label: string; hint: string }[] = [
  { key: "bug", label: "Bug", hint: "Something is broken" },
  { key: "tweak", label: "Tweak", hint: "Something that exists should be better" },
  { key: "feature", label: "Feature", hint: "Something new" },
  { key: "note", label: "Note", hint: "A thought, not a task" },
];

type Pending = { file: File; url: string; kind: "photo" | "shot" };

export interface SnagWidgetProps {
  adapter: SnagAdapter;
  /** What screen this is. Free string, stored and shown, never parsed. */
  surface?: string;
  /** Text on the tab. Default "Feedback". */
  label?: string;
  /** Which edge to dock against. Default "right". */
  side?: "left" | "right";
  /** Max images per report. Default 4. */
  maxImages?: number;
  /**
   * How to screenshot the page. Without it, the camera button is not rendered.
   *
   *   import html2canvas from "html2canvas"
   *   capture={html2canvasCapture(html2canvas)}
   */
  capture?: CaptureFn;
  /** Hide the "someone should look at this" checkbox. Default false. */
  hideHumanFlag?: boolean;
  /** Render nothing at all when this is false, e.g. to keep it out of production. */
  enabled?: boolean;
}

export function SnagWidget({
  adapter,
  surface,
  label = "Feedback",
  side = "right",
  maxImages = 4,
  capture,
  hideHumanFlag = false,
  enabled = true,
}: SnagWidgetProps) {
  const dictation = useDictation();

  const [mounted, setMounted] = useState(false);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const canScreenshot = Boolean(capture);
  const [open, setOpen] = useState(false);
  const [top, setTop] = useState(0);
  const [type, setType] = useState<SnagType>("bug");
  const [text, setText] = useState("");
  const [wantsHuman, setWantsHuman] = useState(false);
  const [images, setImages] = useState<Pending[]>([]);
  const [capturing, setCapturing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [failed, setFailed] = useState(false);

  const drag = useRef<{ startY: number; startTop: number; moved: boolean } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const clampTop = (value: number) =>
    Math.max(12, Math.min(value, Math.max(12, window.innerHeight - TAB_HEIGHT - 12)));

  // Restore state after mount rather than during render, so server and client
  // markup match and hydration stays quiet.
  useEffect(() => {
    if (!enabled) return;
    const saved = Number(window.localStorage.getItem(POSITION_KEY));
    setTop(clampTop(saved > 0 ? saved : window.innerHeight * DEFAULT_TOP_FRACTION));
    const savedType = window.localStorage.getItem(TYPE_KEY) as SnagType | null;
    if (savedType && TYPES.some((t) => t.key === savedType)) setType(savedType);
    setMounted(true);
    void adapter.viewer().then(setViewer);
  }, [adapter, enabled]);

  useEffect(() => {
    const onResize = () => setTop((t) => clampTop(t));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Revoke object URLs on unmount so a long-lived page does not leak blobs.
  useEffect(() => {
    return () => images.forEach((image) => URL.revokeObjectURL(image.url));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onPointerDown = (event: React.PointerEvent) => {
    (event.target as Element).setPointerCapture(event.pointerId);
    drag.current = { startY: event.clientY, startTop: top, moved: false };
  };
  const onPointerMove = (event: React.PointerEvent) => {
    const state = drag.current;
    if (!state) return;
    const delta = event.clientY - state.startY;
    if (Math.abs(delta) > 4) state.moved = true;
    if (state.moved) setTop(clampTop(state.startTop + delta));
  };
  const onPointerUp = () => {
    const state = drag.current;
    drag.current = null;
    if (!state) return;
    // A drag repositions the tab; a tap opens the composer. Same gesture, and
    // the 4px threshold above is what tells them apart.
    if (state.moved) window.localStorage.setItem(POSITION_KEY, String(clampTop(top)));
    else setOpen(true);
  };

  const pickType = (next: SnagType) => {
    setType(next);
    window.localStorage.setItem(TYPE_KEY, next);
  };

  const liveText = dictation.listening
    ? `${text} ${dictation.finalText} ${dictation.interim}`.replace(/\s+/g, " ").trimStart()
    : text;

  const toggleMic = () => {
    if (dictation.listening) {
      const heard = dictation.stop();
      setText((current) => `${current} ${heard}`.replace(/\s+/g, " ").trim());
      dictation.reset();
    } else {
      dictation.start();
    }
  };

  const addImages = (files: Iterable<File>) => {
    setImages((previous) => {
      const accepted = acceptImageFiles(previous.length, files, maxImages);
      if (accepted.length === 0) return previous;
      return [
        ...previous,
        ...accepted.map((file) => ({
          file,
          url: URL.createObjectURL(file),
          kind: "photo" as const,
        })),
      ];
    });
  };

  const onPaste = (event: React.ClipboardEvent) => {
    const files = Array.from(event.clipboardData.files).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) return;
    event.preventDefault();
    addImages(files);
  };

  const removeImage = (index: number) => {
    setImages((previous) => {
      URL.revokeObjectURL(previous[index].url);
      return previous.filter((_, i) => i !== index);
    });
  };

  const takeScreenshot = useCallback(async () => {
    if (!capture || capturing || images.length >= maxImages) return;
    setCapturing(true);
    try {
      const blob = await withTimeout(capture(), CAPTURE_TIMEOUT_MS);
      if (!blob) return;
      const file = new File([blob], `screenshot-${Date.now()}.png`, { type: "image/png" });
      setImages((previous) =>
        previous.length >= maxImages
          ? previous
          : [...previous, { file, url: URL.createObjectURL(file), kind: "shot" }],
      );
    } finally {
      setCapturing(false);
    }
  }, [capture, capturing, images.length, maxImages]);

  const onSubmit = async () => {
    const body = liveText.trim();
    if (!body || submitting) return;
    if (dictation.listening) dictation.stop();
    setSubmitting(true);
    setFailed(false);

    // Uploads run in parallel and independently: one failed image must not
    // cost the reporter their words.
    const uploaded = await Promise.all(
      images.map(async (image): Promise<Attachment | null> => {
        try {
          const attachment = await adapter.uploadImage(
            image.file,
            image.file.type || "image/png",
          );
          return { ...attachment, kind: image.kind };
        } catch (error) {
          console.warn("[snagboard] image upload failed", error);
          return null;
        }
      }),
    );

    try {
      await adapter.submit({
        type,
        text: body,
        wantsHuman: wantsHuman || undefined,
        attachments: uploaded.filter((a): a is Attachment => a !== null),
        context: {
          url: window.location.href,
          route: window.location.pathname,
          title: document.title,
          surface,
          viewport: { w: window.innerWidth, h: window.innerHeight },
          userAgent: navigator.userAgent,
          errors: snapshotErrors(),
        },
      });
      images.forEach((image) => URL.revokeObjectURL(image.url));
      setText("");
      setImages([]);
      setWantsHuman(false);
      dictation.reset();
      setSent(true);
      setTimeout(() => {
        setSent(false);
        setOpen(false);
      }, 1400);
    } catch (error) {
      // Keep everything they typed on screen. Losing a report to a failed
      // request is the one unforgivable bug in a feedback tool.
      console.error("[snagboard] submit failed", error);
      setFailed(true);
    } finally {
      setSubmitting(false);
    }
  };

  const close = () => {
    if (dictation.listening) dictation.stop();
    setOpen(false);
    setSent(false);
    setFailed(false);
  };

  if (!enabled || !mounted || !viewer) return null;

  const panelTop = Math.max(12, Math.min(top - 40, window.innerHeight - 420));

  return (
    <div className={`sb sb-root sb-${side}`} data-snag-ignore>
      <button
        type="button"
        className={`sb-tab ${open ? "sb-tab-hidden" : ""}`}
        style={{ top }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        title={`${label} (drag to move)`}
        aria-label={label}
      >
        <span className="sb-tab-text">{label}</span>
      </button>

      <div
        className={`sb-panel ${open ? "sb-panel-open" : ""}`}
        style={{ top: panelTop }}
        role="dialog"
        aria-label={label}
        aria-hidden={!open}
      >
        <div className="sb-panel-head">
          <span className="sb-panel-title">{label}</span>
          <button type="button" className="sb-icon-button" onClick={close} aria-label="Close">
            <IconClose />
          </button>
        </div>

        {sent ? (
          <div className="sb-sent">
            <span className="sb-sent-mark">
              <IconCheck width={20} height={20} />
            </span>
            <span>Thanks. Got it.</span>
          </div>
        ) : (
          <div className="sb-panel-body">
            <div className="sb-types">
              {TYPES.map((option) => (
                <button
                  type="button"
                  key={option.key}
                  title={option.hint}
                  onClick={() => pickType(option.key)}
                  className={`sb-type ${type === option.key ? "sb-type-on" : ""}`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <textarea
              className="sb-text"
              rows={4}
              value={liveText}
              readOnly={dictation.listening}
              onChange={(event) => setText(event.target.value)}
              onPaste={onPaste}
              placeholder={dictation.listening ? "Listening…" : "What happened?"}
            />

            {images.length > 0 && (
              <div className="sb-thumbs">
                {images.map((image, index) => (
                  <div className="sb-thumb" key={image.url}>
                    <img src={image.url} alt={image.kind === "shot" ? "page screenshot" : "attachment"} />
                    {image.kind === "shot" && <span className="sb-thumb-tag">page</span>}
                    <button
                      type="button"
                      className="sb-thumb-remove"
                      onClick={() => removeImage(index)}
                      aria-label="Remove image"
                    >
                      <IconClose width={11} height={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {!hideHumanFlag && (
              <label className="sb-check">
                <input
                  type="checkbox"
                  checked={wantsHuman}
                  onChange={(event) => setWantsHuman(event.target.checked)}
                />
                <span>A person should look at this</span>
              </label>
            )}

            <div className="sb-actions">
              {dictation.supported && (
                <button
                  type="button"
                  onClick={toggleMic}
                  className={`sb-icon-button sb-bordered ${dictation.listening ? "sb-on" : ""}`}
                  title={dictation.listening ? "Stop dictation" : "Dictate"}
                  aria-label={dictation.listening ? "Stop dictation" : "Dictate"}
                >
                  <IconMic />
                </button>
              )}
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                disabled={images.length >= maxImages}
                className="sb-icon-button sb-bordered"
                title="Attach an image"
                aria-label="Attach an image"
              >
                <IconImage />
              </button>
              {canScreenshot && (
                <button
                  type="button"
                  onClick={() => void takeScreenshot()}
                  disabled={capturing || images.length >= maxImages}
                  className="sb-icon-button sb-bordered"
                  title="Screenshot this page"
                  aria-label="Screenshot this page"
                >
                  {capturing ? <IconSpinner /> : <IconCamera />}
                </button>
              )}
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(event) => {
                  if (event.target.files) addImages(event.target.files);
                  event.target.value = ""; // let the same file be picked twice
                }}
              />
              <button
                type="button"
                className="sb-submit"
                onClick={() => void onSubmit()}
                disabled={!liveText.trim() || submitting}
              >
                {submitting ? <IconSpinner /> : <IconSend />}
                {submitting ? "Sending…" : "Send"}
              </button>
            </div>

            {failed && (
              <p className="sb-error">
                That did not send. Your text is still here, try again.
              </p>
            )}
            {dictation.error === "not-allowed" && (
              <p className="sb-hint">Mic is blocked. Type instead.</p>
            )}
            <p className="sb-hint">
              This page, and any errors it threw, are attached automatically.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
