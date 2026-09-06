"use client";

// ============================================================================
// THE COMPOSER: the form, and nothing about where it sits.
// ============================================================================
// Every presentation snagboard ships renders this same component. A tab on the
// edge of the page, a docked side panel, and an inline block inside your own
// sidebar differ only in the box around it, so a report filed one way is
// identical to a report filed another, and there is one place to fix a bug in
// the form.
//
// It does NOT own the media recorders. `media` comes in from the parent, so a
// recording survives the composer being minimised or unmounted, which is the
// whole point of being able to minimise: the composer is in front of the thing
// they are trying to record.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import type { Attachment, Snag, SnagAdapter, SnagType, TypeOption } from "../types.js";
import { useDictation } from "./useDictation.js";
import { snapshotErrors } from "./errorBuffer.js";
import { CAPTURE_TIMEOUT_MS, acceptImageFiles, withTimeout, type CaptureFn } from "./capture.js";
import { formatSeconds, type MediaCapture } from "./useMediaCapture.js";
import { queueSnag, type QueuedMedia } from "./outbox.js";
import { newId } from "../core/id.js";
import {
  IconCamera,
  IconCheck,
  IconClose,
  IconImage,
  IconMic,
  IconMinimise,
  IconMonitor,
  IconSend,
  IconSpinner,
  IconStop,
  IconWaveform,
} from "./icons.js";

const TYPE_KEY = "snagboard.last.type";

type ResolvedType = { key: SnagType; label: string; hint: string };

const DEFAULT_TYPES: ResolvedType[] = [
  { key: "bug", label: "Bug", hint: "Something is broken" },
  { key: "tweak", label: "Tweak", hint: "Something that exists should be better" },
  { key: "feature", label: "Feature", hint: "Something new" },
  { key: "note", label: "Note", hint: "A thought, not a task" },
];

/**
 * Turn the host's `types` prop into what the composer renders. A host may show
 * a subset and rename any of them, but may not invent one: the key stays a
 * SnagType so triage, the hold, and deduplication keep working on it.
 */
export function resolveTypes(types?: TypeOption[]): ResolvedType[] {
  if (!types || types.length === 0) return DEFAULT_TYPES;
  const resolved = types
    .map((option) => {
      const key = typeof option === "string" ? option : option.key;
      const fallback = DEFAULT_TYPES.find((t) => t.key === key);
      if (!fallback) return null; // an unknown key is dropped, never rendered
      return typeof option === "string"
        ? fallback
        : { key, label: option.label ?? fallback.label, hint: option.hint ?? fallback.hint };
    })
    .filter((t): t is ResolvedType => t !== null);
  // Emptying the composer of every way to file a report is never what was
  // meant, so a list that resolves to nothing falls back rather than shipping
  // a form nobody can submit.
  return resolved.length > 0 ? resolved : DEFAULT_TYPES;
}

type Pending = { file: File; url: string; kind: "photo" | "shot" };

/** What the composer just did, so the shell around it can react. */
export type ComposerOutcome = "sent" | "queued";

export interface SnagComposerProps {
  adapter: SnagAdapter;
  media: MediaCapture;
  /** What screen this is. Free string, stored and shown, never parsed. */
  surface?: string;
  /**
   * Which choices the composer offers, and what to call them. Defaults to all
   * four. Show fewer, or rename them to your users' vocabulary:
   *
   *   types={["bug", "feature"]}
   *   types={[{ key: "bug", label: "Something's broken" }, "feature"]}
   *
   * Keys stay SnagTypes because triage and deduplication route on them.
   */
  types?: TypeOption[];
  /**
   * Extra facts about this user or build, attached to every report. A static
   * object, or a function called at submit time for things that change.
   *
   *   meta={{ plan: user.plan, build: process.env.BUILD_SHA }}
   *   meta={() => ({ route: router.pathname, experiment: currentVariant() })}
   */
  meta?: Record<string, string> | (() => Record<string, string>);
  /** Heading text. Default "Feedback". */
  title?: string;
  /** Max images per report. Default 4. Recordings are counted separately. */
  maxImages?: number;
  /** How to screenshot the page. Without it, the camera button is not rendered. */
  capture?: CaptureFn;
  /** Hide the "someone should look at this" checkbox. Default false. */
  hideHumanFlag?: boolean;
  /** Renders a close button when given. */
  onClose?: () => void;
  /**
   * Renders a minimise button when given. Putting the composer away is not
   * the same as discarding it: this component keeps its own state, so as long
   * as the host leaves it mounted the draft is still here when it comes back.
   */
  onMinimise?: () => void;
  /**
   * Called automatically the moment a screen recording starts, so the composer
   * is not in the picture being recorded. Renders no control of its own.
   * Without it, a screen recording is taken with the composer still on screen.
   */
  onHide?: () => void;
  /**
   * Told whether there is anything in the draft worth coming back for, so the
   * host can show that on whatever it puts the composer away behind.
   */
  onDraftChange?: (hasDraft: boolean) => void;
  /**
   * Make the heading a drag handle. The composer does not decide where it
   * sits, so it only forwards the gesture; the host does the moving.
   */
  onHeaderPointerDown?: (event: React.PointerEvent) => void;
  onHeaderPointerMove?: (event: React.PointerEvent) => void;
  onHeaderPointerUp?: (event: React.PointerEvent) => void;
  /** After a successful send, or after a failed one was safely queued. */
  onDone?: (outcome: ComposerOutcome, snag: Snag | null) => void;
  /** Keep the composer mounted after sending instead of reporting done. Default false. */
  stayOpen?: boolean;
}

export function SnagComposer({
  adapter,
  media,
  surface,
  types,
  meta,
  title = "Feedback",
  maxImages = 4,
  capture,
  hideHumanFlag = false,
  onClose,
  onMinimise,
  onHide,
  onDraftChange,
  onHeaderPointerDown,
  onHeaderPointerMove,
  onHeaderPointerUp,
  onDone,
  stayOpen = false,
}: SnagComposerProps) {
  const dictation = useDictation();
  const options = resolveTypes(types);

  const [type, setType] = useState<SnagType>(options[0].key);
  const [text, setText] = useState("");
  const [wantsHuman, setWantsHuman] = useState(false);
  const [images, setImages] = useState<Pending[]>([]);
  const [capturing, setCapturing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<ComposerOutcome | null>(null);
  const [failed, setFailed] = useState(false);

  const fileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const saved = window.localStorage.getItem(TYPE_KEY) as SnagType | null;
    // Only if this host still offers it. A remembered type that is no longer on
    // screen would leave nothing highlighted.
    if (saved && options.some((t) => t.key === saved)) setType(saved);
    const timer = setTimeout(() => textarea.current?.focus(), 120);
    return () => clearTimeout(timer);
  }, []);

  // Revoke object URLs on unmount so a long-lived page does not leak blobs.
  useEffect(() => {
    return () => images.forEach((image) => URL.revokeObjectURL(image.url));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Whether there is anything here worth coming back for. The host uses it to
  // mark whatever the composer was put away behind, so a report left half
  // written is visible from the outside instead of quietly forgotten.
  const hasDraft =
    text.trim().length > 0 ||
    images.length > 0 ||
    media.voiceNote !== null ||
    media.screenRecording !== null;
  useEffect(() => {
    onDraftChange?.(hasDraft);
  }, [hasDraft, onDraftChange]);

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

  // ── Dropping images straight onto the composer ─────────────────────────────
  // Reaching for a file picker to attach a screenshot that is already sitting
  // on the desktop is the slowest way to file a report. Dragging it in is the
  // fastest, and it is what everyone tries first.
  //
  // dragenter/dragleave fire for every child element the pointer crosses, so a
  // plain boolean flickers as the cursor moves over the textarea and the
  // buttons. Counting entries against leaves is what makes the state hold.
  const dragDepth = useRef(0);
  const [dropping, setDropping] = useState(false);

  /** True when the drag carries files, rather than selected text or a link. */
  const carriesFiles = (event: React.DragEvent) =>
    Array.from(event.dataTransfer.types ?? []).includes("Files");

  const onDragEnter = (event: React.DragEvent) => {
    if (!carriesFiles(event)) return;
    dragDepth.current += 1;
    setDropping(true);
  };
  const onDragOver = (event: React.DragEvent) => {
    if (!carriesFiles(event)) return;
    // Without this the browser navigates away to the dropped file.
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };
  const onDragLeave = (event: React.DragEvent) => {
    if (!carriesFiles(event)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDropping(false);
  };
  const onDrop = (event: React.DragEvent) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDropping(false);
    // acceptImageFiles does the filtering and the maxImages arithmetic, so a
    // folder of mixed junk drops as just the images that fit.
    addImages(event.dataTransfer.files);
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

  // Recording the screen with the composer covering it is the one thing this
  // affordance exists to prevent, so getting out of the way is automatic. Note
  // onHide and not onMinimise: this is temporary and undone when the recording
  // stops, where minimising is the reporter deciding to come back later.
  const startScreen = async () => {
    onHide?.();
    await media.startScreen();
  };

  const reset = () => {
    images.forEach((image) => URL.revokeObjectURL(image.url));
    setText("");
    setImages([]);
    setWantsHuman(false);
    media.clearAll();
    dictation.reset();
  };

  const onSubmit = async () => {
    const body = liveText.trim();
    if (!body || submitting) return;
    if (dictation.listening) dictation.stop();
    if (media.recording) {
      media.stopVoice();
      media.stopScreen();
    }
    setSubmitting(true);
    setFailed(false);

    const draft = {
      type,
      text: body,
      wantsHuman: wantsHuman || undefined,
      context: {
        url: window.location.href,
        route: window.location.pathname,
        title: document.title,
        surface,
        viewport: { w: window.innerWidth, h: window.innerHeight },
        userAgent: navigator.userAgent,
        errors: snapshotErrors(),
        meta: typeof meta === "function" ? meta() : meta,
      },
    };

    const media_: QueuedMedia[] = [
      ...images.map((image) => ({
        blob: image.file as Blob,
        contentType: image.file.type || "image/png",
        kind: image.kind,
      })),
      ...(media.voiceNote
        ? [
            {
              blob: media.voiceNote.blob,
              contentType: media.voiceNote.blob.type || "audio/webm",
              kind: "voice" as const,
              durationMs: media.voiceNote.durationMs,
            },
          ]
        : []),
      ...(media.screenRecording
        ? [
            {
              blob: media.screenRecording.blob,
              contentType: media.screenRecording.blob.type || "video/webm",
              kind: "screen" as const,
              durationMs: media.screenRecording.durationMs,
            },
          ]
        : []),
    ];

    try {
      // Uploads run independently: one failed image must not cost the reporter
      // their words. A failed RECORDING is different, since it is usually the
      // whole report, so that one takes the outbox path with everything else.
      const uploaded: Attachment[] = [];
      for (const item of media_) {
        try {
          const attachment = await adapter.upload(item.blob, item.contentType, item.kind);
          uploaded.push(item.durationMs ? { ...attachment, durationMs: item.durationMs } : attachment);
        } catch (error) {
          if (item.kind === "voice" || item.kind === "screen") throw error;
          console.warn("[snagboard] image upload failed", error);
        }
      }

      const snag = await adapter.submit({ ...draft, attachments: uploaded });
      reset();
      setOutcome("sent");
      if (!stayOpen) {
        setTimeout(() => {
          setOutcome(null);
          onDone?.("sent", snag);
        }, 1400);
      } else {
        onDone?.("sent", snag);
      }
    } catch (error) {
      console.error("[snagboard] submit failed", error);
      // Feedback gets filed at the moment the app is misbehaving, so a failed
      // send is expected, not exceptional. Park it and let it go out on its own.
      const queued = await queueSnag({
        id: newId(),
        at: Date.now(),
        attempts: 0,
        lastError: error instanceof Error ? error.message : String(error),
        draft,
        media: media_,
      });
      if (queued) {
        reset();
        setOutcome("queued");
        if (!stayOpen) {
          setTimeout(() => {
            setOutcome(null);
            onDone?.("queued", null);
          }, 2200);
        } else {
          onDone?.("queued", null);
        }
      } else {
        // No outbox available. Keep every word on screen: losing a report to a
        // failed request is the one unforgivable bug in a feedback tool.
        setFailed(true);
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (outcome) {
    return (
      <div className="sb-composer">
        <div className="sb-sent">
          <span className="sb-sent-mark">
            <IconCheck width={20} height={20} />
          </span>
          <span>
            {outcome === "sent"
              ? "Thanks. Got it."
              : "Saved. It will send itself when you are back online."}
          </span>
        </div>
      </div>
    );
  }

  const imagesFull = images.length >= maxImages;

  return (
    <div
      className={`sb-composer ${dropping ? "sb-dropping" : ""}`}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div
        className={`sb-panel-head ${onHeaderPointerDown ? "sb-head-grab" : ""}`}
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={onHeaderPointerUp}
      >
        <span className="sb-panel-title">{title}</span>
        <div className="sb-head-actions">
          {onMinimise && (
            <button
              type="button"
              className="sb-icon-button"
              onClick={onMinimise}
              aria-label="Minimise"
              title="Minimise. Your draft is kept until you send it or reload."
            >
              <IconMinimise />
            </button>
          )}
          {onClose && (
            <button type="button" className="sb-icon-button" onClick={onClose} aria-label="Close">
              <IconClose />
            </button>
          )}
        </div>
      </div>

      {/* pointer-events stay off it so the drop lands on the composer and the
          enter/leave counting above is not thrown off by the hint itself. */}
      {dropping && (
        <div className="sb-drop" aria-hidden="true">
          <span>Drop {imagesFull ? "images (attachments are full)" : "to attach"}</span>
        </div>
      )}

      <div className="sb-panel-body">
        <div className="sb-types">
          {options.map((option) => (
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
          ref={textarea}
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

        {(media.voiceNote || media.screenRecording) && (
          <div className="sb-chips">
            {media.voiceNote && (
              <MediaChip
                icon={<IconMic width={11} height={11} />}
                label={`voice ${formatSeconds(media.voiceNote.durationMs / 1000)}`}
                onRemove={media.clearVoice}
              />
            )}
            {media.screenRecording && (
              <MediaChip
                icon={<IconMonitor width={11} height={11} />}
                label={`screen ${formatSeconds(media.screenRecording.durationMs / 1000)}`}
                onRemove={media.clearScreen}
              />
            )}
          </div>
        )}

        {media.recording && (
          <p className="sb-recording">
            <span className="sb-dot" />
            {media.voice === "recording"
              ? `Recording you, ${formatSeconds(media.voiceSeconds)}`
              : `Recording the screen, ${formatSeconds(media.screenSeconds)} of ${formatSeconds(media.screenLimitSeconds)}`}
            <button
              type="button"
              className="sb-link-button"
              onClick={() => {
                media.stopVoice();
                media.stopScreen();
              }}
            >
              Stop
            </button>
          </p>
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
              title={dictation.listening ? "Stop dictation" : "Dictate into the box"}
              aria-label={dictation.listening ? "Stop dictation" : "Dictate into the box"}
            >
              <IconMic />
            </button>
          )}
          {media.voiceSupported && (
            <button
              type="button"
              onClick={() =>
                media.voice === "recording" ? media.stopVoice() : void media.startVoice()
              }
              disabled={media.voice === "done" || media.screen === "recording"}
              className={`sb-icon-button sb-bordered ${media.voice === "recording" ? "sb-rec" : ""}`}
              title={media.voice === "recording" ? "Stop the voice note" : "Attach a voice note"}
              aria-label={media.voice === "recording" ? "Stop the voice note" : "Attach a voice note"}
            >
              {media.voice === "recording" ? <IconStop /> : <IconWaveform />}
            </button>
          )}
          {media.screenSupported && (
            <button
              type="button"
              onClick={() =>
                media.screen === "recording" ? media.stopScreen() : void startScreen()
              }
              disabled={media.screen === "done" || media.voice === "recording"}
              className={`sb-icon-button sb-bordered ${media.screen === "recording" ? "sb-rec" : ""}`}
              title={
                media.screen === "recording"
                  ? "Stop the recording"
                  : `Record the screen, up to ${media.screenLimitSeconds}s`
              }
              aria-label={media.screen === "recording" ? "Stop the recording" : "Record the screen"}
            >
              {media.screen === "recording" ? <IconStop /> : <IconMonitor />}
            </button>
          )}
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={imagesFull}
            className="sb-icon-button sb-bordered"
            title="Attach an image"
            aria-label="Attach an image"
          >
            <IconImage />
          </button>
          {capture && (
            <button
              type="button"
              onClick={() => void takeScreenshot()}
              disabled={capturing || imagesFull}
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
          <p className="sb-error">That did not send. Your text is still here, try again.</p>
        )}
        {media.error && <p className="sb-error">{media.error}</p>}
        {dictation.error === "not-allowed" && <p className="sb-hint">Mic is blocked. Type instead.</p>}
        <p className="sb-hint">This page, and any errors it threw, are attached automatically.</p>
      </div>
    </div>
  );
}

function MediaChip({
  icon,
  label,
  onRemove,
}: {
  icon: React.ReactNode;
  label: string;
  onRemove: () => void;
}) {
  return (
    <span className="sb-chip">
      {icon}
      <span>{label}</span>
      <button type="button" onClick={onRemove} aria-label={`Remove ${label}`}>
        <IconClose width={10} height={10} />
      </button>
    </span>
  );
}

/**
 * What replaces the composer while it is minimised mid-recording. Small on
 * purpose: it exists so the recording can be stopped without the composer
 * being in the shot.
 */
export function SnagRecordingBar({
  media,
  onExpand,
}: {
  media: MediaCapture;
  onExpand: () => void;
}) {
  if (!media.recording) return null;
  const voice = media.voice === "recording";
  return (
    <div className="sb-recbar">
      <span className="sb-dot" />
      <span className="sb-recbar-text">
        {voice
          ? `Recording you, ${formatSeconds(media.voiceSeconds)}`
          : `Recording, ${formatSeconds(media.screenSeconds)} of ${formatSeconds(media.screenLimitSeconds)}`}
      </span>
      <button
        type="button"
        className="sb-icon-button"
        onClick={() => {
          media.stopVoice();
          media.stopScreen();
          onExpand();
        }}
        title="Stop and go back"
        aria-label="Stop and go back"
      >
        <IconStop />
      </button>
    </div>
  );
}
