"use client";

// ============================================================================
// THE WIDGET: where the composer sits, and nothing about the form itself.
// ============================================================================
// Mount it once inside your authenticated shell. Three presentations, all
// rendering the same SnagComposer:
//
//   mode="tab"     a small draggable tab against the edge of the page, opening
//                  a floating card that can itself be dragged anywhere by its
//                  header. The default, and the right answer for an app whose
//                  chrome you do not want to touch.
//   mode="panel"   a full-height panel docked to the edge. The right answer
//                  when feedback is a real destination in your app rather than
//                  an overlay, and when reports tend to be long.
//   mode="inline"  just the composer, no chrome and no positioning, for
//                  dropping into a sidebar or a settings page you already own.
//                  You control visibility; there is no launcher.
//
// Which one is right is a property of the host app, not of snagboard, which is
// why it is one prop and not a fork.
//
// A half-written report is never thrown away by the chrome. Putting the card
// away leaves the composer mounted with its text, its images and its
// recordings intact, and the tab carries a dot to say so. Only sending it, or
// reloading the page, clears it.
//
// It never renders unless there is a viewer, because an anonymous report has no
// one to reply to and no way to scope the board.
// ============================================================================

import { useEffect, useRef, useState } from "react";
import type { SnagAdapter, TypeOption, Viewer } from "../types.js";
import { SnagComposer, SnagRecordingBar } from "./SnagComposer.js";
import { useMediaCapture } from "./useMediaCapture.js";
import { watchOutbox } from "./outbox.js";
import type { CaptureFn } from "./capture.js";

const POSITION_KEY = "snagboard.tab.top";
const CARD_KEY = "snagboard.card.pos";
const TAB_HEIGHT = 132;
const CARD_WIDTH = 340;
const DEFAULT_TOP_FRACTION = 0.42;
/** Below this the card is full-width by stylesheet, so a dragged position is
 *  meaningless and is ignored rather than fought with. Matches the media query
 *  in styles.css. */
const NARROW = 640;

export type SnagMode = "tab" | "panel" | "inline";

/** Where the floating card has been dragged to, in viewport pixels. */
type CardPos = { left: number; top: number };

export interface SnagWidgetProps {
  adapter: SnagAdapter;
  /**
   * How it presents. Default "tab". See the note at the top of this file.
   * This is the one setting worth deciding deliberately: everything else has a
   * default that is right most of the time.
   */
  mode?: SnagMode;
  /** What screen this is. Free string, stored and shown, never parsed. */
  surface?: string;
  /**
   * Which choices the composer offers, and what to call them. Defaults to all
   * four. `types={["bug", "feature"]}` shows two;
   * `types={[{ key: "bug", label: "Something's broken" }]}` renames one.
   */
  types?: TypeOption[];
  /**
   * Extra facts about this user or build attached to every report, e.g.
   * `meta={{ plan: user.plan, build: BUILD_SHA }}`. Pass a function for
   * anything that changes between opening the composer and sending.
   */
  meta?: Record<string, string> | (() => Record<string, string>);
  /** Text on the tab and the composer heading. Default "Feedback". */
  label?: string;
  /**
   * Which edge to dock against. Default "right". Ignored when mode is
   * "inline", and in "tab" mode it only decides where the card starts: once
   * dragged, the card stays where it was put.
   */
  side?: "left" | "right";
  /** Max images per report. Default 4. Recordings are counted separately. */
  maxImages?: number;
  /**
   * How to screenshot the page. Without it, the camera button is not rendered.
   *
   *   import { domToPng } from "modern-screenshot"
   *   capture={modernScreenshotCapture(domToPng)}
   */
  capture?: CaptureFn;
  /** Hide the "someone should look at this" checkbox. Default false. */
  hideHumanFlag?: boolean;
  /** Longest screen recording. Default 30s. */
  screenLimitSeconds?: number;
  /**
   * Drive the open state yourself, e.g. from your own nav item. Leave it out
   * and the widget manages its own, opened by the tab. Required in "inline"
   * mode if you want it to ever close.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Render nothing at all when this is false, e.g. to keep it out of production. */
  enabled?: boolean;
}

export function SnagWidget({
  adapter,
  mode = "tab",
  surface,
  types,
  meta,
  label = "Feedback",
  side = "right",
  maxImages = 4,
  capture,
  hideHumanFlag = false,
  screenLimitSeconds,
  open: controlledOpen,
  onOpenChange,
  enabled = true,
}: SnagWidgetProps) {
  const [mounted, setMounted] = useState(false);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(mode === "inline");
  const [minimised, setMinimised] = useState(false);
  const [hasDraft, setHasDraft] = useState(false);
  const [top, setTop] = useState(0);
  const [cardPos, setCardPos] = useState<CardPos | null>(null);

  const media = useMediaCapture({ screenLimitSeconds });
  const drag = useRef<{ startY: number; startTop: number; moved: boolean } | null>(null);
  const cardDrag = useRef<{ startX: number; startY: number; from: CardPos } | null>(null);

  const controlled = controlledOpen !== undefined;
  const open = controlled ? controlledOpen : uncontrolledOpen;
  const setOpen = (next: boolean) => {
    if (!controlled) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  const clampTop = (value: number) =>
    Math.max(12, Math.min(value, Math.max(12, window.innerHeight - TAB_HEIGHT - 12)));

  const clampCard = (pos: CardPos): CardPos => ({
    left: Math.max(12, Math.min(pos.left, Math.max(12, window.innerWidth - CARD_WIDTH - 12))),
    // Only the header has to stay reachable. Clamping to the full card height
    // would forbid perfectly usable positions near the bottom of a short window.
    top: Math.max(12, Math.min(pos.top, Math.max(12, window.innerHeight - 80))),
  });

  // Restore state after mount rather than during render, so server and client
  // markup match and hydration stays quiet.
  useEffect(() => {
    if (!enabled) return;
    const saved = Number(window.localStorage.getItem(POSITION_KEY));
    setTop(clampTop(saved > 0 ? saved : window.innerHeight * DEFAULT_TOP_FRACTION));
    const savedCard = window.localStorage.getItem(CARD_KEY);
    if (savedCard) {
      try {
        const parsed = JSON.parse(savedCard) as CardPos;
        if (Number.isFinite(parsed?.left) && Number.isFinite(parsed?.top)) {
          setCardPos(clampCard(parsed));
        }
      } catch {
        /* a corrupted position is not worth failing to render over */
      }
    }
    setMounted(true);
    void adapter.viewer().then(setViewer);
  }, [adapter, enabled]);

  // Anything parked by a failed send goes out as soon as it can, whether or not
  // the composer is open, so the reporter never has to think about it again.
  useEffect(() => {
    if (!enabled || !viewer) return;
    return watchOutbox(adapter);
  }, [adapter, enabled, viewer]);

  useEffect(() => {
    const onResize = () => {
      setTop((t) => clampTop(t));
      setCardPos((p) => (p ? clampCard(p) : p));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Once the recording stops there is nothing left to be out of the way of, so
  // the composer comes back by itself with the recording attached to it.
  useEffect(() => {
    if (!media.recording && minimised) setMinimised(false);
  }, [media.recording, minimised]);

  const onPointerDown = (event: React.PointerEvent) => {
    // Capture keeps the drag alive if the pointer leaves the tab, but it is
    // missing in some embedded browsers and throws for a pointer that has
    // already been released. Neither is a reason to lose the gesture.
    try {
      (event.target as Element).setPointerCapture?.(event.pointerId);
    } catch {
      /* dragging still works without it */
    }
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

  // ── Dragging the card itself, by its header ────────────────────────────────
  // Only in "tab" mode: a docked panel has one correct position, and inline
  // belongs to the host.
  const cardDraggable = mode === "tab";

  const onHeadPointerDown = (event: React.PointerEvent) => {
    if (!cardDraggable || window.innerWidth <= NARROW) return;
    // The header carries the minimise button. A press on it is a press on it.
    if ((event.target as Element).closest?.("button")) return;
    const rect = event.currentTarget.closest(".sb-panel")?.getBoundingClientRect();
    if (!rect) return;
    try {
      (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
    } catch {
      /* dragging still works without it */
    }
    cardDrag.current = {
      startX: event.clientX,
      startY: event.clientY,
      from: { left: rect.left, top: rect.top },
    };
    // Without this the drag selects the heading text instead of moving the card.
    event.preventDefault();
  };
  const onHeadPointerMove = (event: React.PointerEvent) => {
    const state = cardDrag.current;
    if (!state) return;
    setCardPos(
      clampCard({
        left: state.from.left + (event.clientX - state.startX),
        top: state.from.top + (event.clientY - state.startY),
      }),
    );
  };
  const onHeadPointerUp = () => {
    if (!cardDrag.current) return;
    cardDrag.current = null;
    setCardPos((p) => {
      if (p) window.localStorage.setItem(CARD_KEY, JSON.stringify(p));
      return p;
    });
  };

  /**
   * Put the card away. The composer stays mounted, so the draft, the images
   * and any recording are all still there when the tab is clicked again.
   * Nothing here throws work away; only sending or a reload does.
   */
  const putAway = () => {
    setOpen(false);
    setMinimised(false);
  };

  if (!enabled || !mounted || !viewer) return null;

  const composer = (
    <SnagComposer
      adapter={adapter}
      media={media}
      surface={surface}
      types={types}
      meta={meta}
      title={label}
      maxImages={maxImages}
      capture={capture}
      hideHumanFlag={hideHumanFlag}
      // Inline has no chrome of its own to go back to, so it keeps a close
      // button and no minimise. Everywhere else it is the other way round:
      // one control, which puts the card away without losing anything.
      onClose={mode === "inline" && (controlled || onOpenChange) ? putAway : undefined}
      onMinimise={mode === "inline" ? undefined : putAway}
      onHide={media.screenSupported ? () => setMinimised(true) : undefined}
      onDraftChange={setHasDraft}
      onHeaderPointerDown={cardDraggable ? onHeadPointerDown : undefined}
      onHeaderPointerMove={cardDraggable ? onHeadPointerMove : undefined}
      onHeaderPointerUp={cardDraggable ? onHeadPointerUp : undefined}
      onDone={() => {
        if (mode !== "inline") setOpen(false);
      }}
      stayOpen={mode === "inline"}
    />
  );

  // Inline: no chrome, no positioning, no launcher. The host decides everything
  // about where this lives and when it is visible.
  if (mode === "inline") {
    if (!open) return null;
    return (
      <div className="sb sb-inline sb-mode-inline" data-snag-ignore>
        {minimised && media.recording ? (
          <SnagRecordingBar media={media} onExpand={() => setMinimised(false)} />
        ) : (
          composer
        )}
      </div>
    );
  }

  const floatingTop = Math.max(12, Math.min(top - 40, window.innerHeight - 420));
  const dragged = cardPos !== null && window.innerWidth > NARROW;
  const cardStyle =
    mode !== "tab"
      ? undefined
      : dragged
        ? { top: cardPos.top, left: cardPos.left, right: "auto" as const }
        : { top: floatingTop };

  // Open, but temporarily out of the way of a recording, is not closed: the
  // card is hidden and the bar stands in for it until the recording stops.
  const showing = open && !minimised;

  return (
    <div className={`sb sb-root sb-${side} sb-mode-${mode}`} data-snag-ignore>
      {!controlled && (
        <button
          type="button"
          className={`sb-tab ${showing ? "sb-tab-hidden" : ""}`}
          style={{ top }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          title={hasDraft ? `${label} (unsent draft, drag to move)` : `${label} (drag to move)`}
          aria-label={hasDraft ? `${label}, unsent draft` : label}
        >
          <span className="sb-tab-text">{label}</span>
          {/* Says the draft outlived being put away, which is the only way to
              tell from the outside that nothing was thrown away. */}
          {hasDraft && <span className="sb-tab-dot" aria-hidden="true" />}
        </button>
      )}

      {/* Minimised mid-recording, the whole thing collapses to the bar so the
          composer is not in the picture being recorded. */}
      {minimised && media.recording && (
        <div className="sb-recbar-dock" style={mode === "tab" ? { top: floatingTop } : undefined}>
          <SnagRecordingBar media={media} onExpand={() => setMinimised(false)} />
        </div>
      )}

      {/* Always mounted, never unmounted by the chrome. This is what makes an
          unsent report survive being put away. */}
      <div
        className={`${mode === "panel" ? "sb-dock" : "sb-panel"} ${showing ? "sb-open" : ""}`}
        style={cardStyle}
        role="dialog"
        aria-label={label}
        aria-hidden={!showing}
      >
        {composer}
      </div>
    </div>
  );
}
