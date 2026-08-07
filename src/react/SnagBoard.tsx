"use client";

// ============================================================================
// THE BOARD: the queue, split by who has to deal with it.
// ============================================================================
// Two lanes, and the split is the whole idea:
//
//   Agent   concrete and already wrong. A coding agent can pick it up, fix it,
//           and close it without asking anyone anything.
//   Human   implies a decision about what the product should be. No agent
//           should touch it until a person has weighed in.
//
// Every snag also shows WHY it landed in its lane, so when triage gets it wrong
// you can see which rule did it and move it in one click. A moved snag is
// pinned, and nothing moves it back.
//
// Mount this on any route you like; it takes no routing dependency. Whoever the
// host says is the owner sees everyone's reports. Everyone else sees their own,
// which makes it safe to mount on a page any user can reach.
// ============================================================================

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import type { Snag, SnagAdapter, SnagLane, SnagStatus, SnagType } from "../types.js";
import { holdRemaining } from "../core/hold.js";
import {
  IconCheck,
  IconExternal,
  IconMic,
  IconMonitor,
  IconPerson,
  IconRobot,
  IconSpinner,
} from "./icons.js";
import { formatSeconds } from "./useMediaCapture.js";

const LANES: { key: SnagLane | "all"; label: string }[] = [
  { key: "agent", label: "Agent can fix" },
  { key: "human", label: "Needs you" },
  { key: "all", label: "Everything" },
];
const STATUSES: { key: SnagStatus | "all"; label: string }[] = [
  { key: "open", label: "Open" },
  { key: "claimed", label: "In progress" },
  { key: "done", label: "Done" },
  { key: "all", label: "All" },
];
const TYPE_LABEL: Record<SnagType, string> = {
  bug: "Bug",
  tweak: "Tweak",
  feature: "Feature",
  note: "Note",
};

export interface SnagBoardProps {
  adapter: SnagAdapter;
  /** Re-fetch every N ms. 0 turns polling off. Default 15000. */
  pollMs: number | undefined;
  /** Start on this lane. Default "agent". */
  initialLane?: SnagLane | "all";
}

export function SnagBoard({ adapter, pollMs = 15000, initialLane = "agent" }: SnagBoardProps) {
  const [items, setItems] = useState<Snag[] | null>(null);
  const [lane, setLane] = useState<SnagLane | "all">(initialLane);
  const [status, setStatus] = useState<SnagStatus | "all">("open");
  const [busy, setBusy] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setItems(await adapter.list({}));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "could not load the board");
    }
  }, [adapter]);

  useEffect(() => {
    void refresh();
    if (!pollMs) return;
    const timer = setInterval(() => void refresh(), pollMs);
    return () => clearInterval(timer);
  }, [refresh, pollMs]);

  /** Replace one row in place, so acting on a card never reorders the list under the cursor. */
  const replace = (updated: Snag | null) => {
    if (!updated) return;
    setItems((current) => (current ?? []).map((s) => (s.id === updated.id ? updated : s)));
  };

  const act = async (id: string, work: () => Promise<Snag | null>) => {
    setBusy(id);
    try {
      replace(await work());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "that did not work");
    } finally {
      setBusy(null);
    }
  };

  const counts = useMemo(() => {
    const open = (items ?? []).filter((s) => s.status === "open");
    return {
      agent: open.filter((s) => s.lane === "agent").length,
      human: open.filter((s) => s.lane === "human").length,
    };
  }, [items]);

  const visible = useMemo(
    () =>
      (items ?? []).filter(
        (s) => (lane === "all" || s.lane === lane) && (status === "all" || s.status === status),
      ),
    [items, lane, status],
  );

  return (
    <div className="sb sb-board">
      <div className="sb-board-head">
        <div className="sb-tabs">
          {LANES.map((option) => (
            <button
              type="button"
              key={option.key}
              onClick={() => setLane(option.key)}
              className={`sb-tab-button ${lane === option.key ? "sb-tab-on" : ""}`}
            >
              {option.key === "agent" && <IconRobot width={14} height={14} />}
              {option.key === "human" && <IconPerson width={14} height={14} />}
              {option.label}
              {option.key !== "all" && counts[option.key as SnagLane] > 0 && (
                <span className="sb-count">{counts[option.key as SnagLane]}</span>
              )}
            </button>
          ))}
        </div>
        <div className="sb-tabs sb-tabs-quiet">
          {STATUSES.map((option) => (
            <button
              type="button"
              key={option.key}
              onClick={() => setStatus(option.key)}
              className={`sb-tab-button ${status === option.key ? "sb-tab-on" : ""}`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="sb-error">{error}</p>}

      <div className="sb-list">
        {items === null ? (
          <p className="sb-empty">Loading…</p>
        ) : visible.length === 0 ? (
          <p className="sb-empty">
            {lane === "agent"
              ? "Nothing for an agent to pick up."
              : lane === "human"
                ? "Nothing is waiting on you."
                : "Nothing here."}
          </p>
        ) : (
          visible.map((snag) => (
            <SnagCard
              key={snag.id}
              snag={snag}
              adapter={adapter}
              busy={busy === snag.id}
              expanded={expanded === snag.id}
              onToggle={() => setExpanded((current) => (current === snag.id ? null : snag.id))}
              onAct={act}
            />
          ))
        )}
      </div>
    </div>
  );
}

function SnagCard({
  snag,
  adapter,
  busy,
  expanded,
  onToggle,
  onAct,
}: {
  snag: Snag;
  adapter: SnagAdapter;
  busy: boolean;
  expanded: boolean;
  onToggle(): void;
  onAct(id: string, work: () => Promise<Snag | null>): Promise<void>;
}) {
  const [comment, setComment] = useState("");
  const held = holdRemaining(snag);
  // Images tile; recordings get a player each. Splitting here keeps the render
  // below flat rather than branching per attachment inside one list.
  const images = snag.attachments.filter((a) => a.kind === "photo" || a.kind === "shot");
  const recordings = snag.attachments.filter((a) => a.kind === "voice" || a.kind === "screen");

  const setStatus = (status: SnagStatus) =>
    adapter.setStatus ? onAct(snag.id, () => adapter.setStatus!(snag.id, status)) : undefined;
  const flip = () =>
    adapter.setLane
      ? onAct(snag.id, () => adapter.setLane!(snag.id, snag.lane === "agent" ? "human" : "agent"))
      : undefined;

  const postComment = async () => {
    const body = comment.trim();
    if (!body || !adapter.comment) return;
    await onAct(snag.id, () => adapter.comment!(snag.id, body));
    setComment("");
  };

  return (
    <article className={`sb-card ${snag.status === "done" ? "sb-card-done" : ""}`}>
      <div className="sb-card-meta">
        <span className={`sb-badge sb-badge-${snag.type}`}>{TYPE_LABEL[snag.type]}</span>
        <span className={`sb-lane sb-lane-${snag.lane}`} title={snag.laneReason}>
          {snag.lane === "agent" ? <IconRobot width={12} height={12} /> : <IconPerson width={12} height={12} />}
          {snag.lane}
        </span>
        <code className="sb-route">{snag.context.route || "/"}</code>
        <span>{new Date(snag.createdAt).toLocaleString()}</span>
        <span className="sb-who">{snag.reporter.label}</span>
        {snag.context.errors.length > 0 && (
          <span className="sb-errors-flag">
            {snag.context.errors.length} error{snag.context.errors.length > 1 ? "s" : ""}
          </span>
        )}
        {snag.status !== "open" && (
          <span className="sb-status">
            {snag.status === "claimed" ? `claimed by ${snag.claimedBy ?? "someone"}` : "done"}
          </span>
        )}
        {snag.forward && (
          <a className="sb-link" href={snag.forward.url} target="_blank" rel="noreferrer">
            <IconExternal width={12} height={12} />
            {snag.forward.identifier ?? snag.forward.provider}
          </a>
        )}
      </div>

      <p className="sb-card-text">{snag.text}</p>
      <p className="sb-why" title="Why it is in this lane">
        {snag.lanePinned ? "pinned: " : "triage: "}
        {snag.laneReason}
      </p>

      {/* Everything that should stop someone starting work. Kept together and
          above the actions, because the whole point is that it is seen first. */}
      {(held || snag.duplicateOf || snag.duplicateCount || snag.possiblyShipped || snag.possiblyFixedBy) && (
        <div className="sb-flags">
          {held && (
            <span className="sb-flag sb-flag-hold" title="Soaking so duplicates and second opinions can arrive first">
              on hold · {held} left
            </span>
          )}
          {snag.duplicateOf && (
            <span className="sb-flag" title={snag.matchReason}>
              duplicate of {snag.duplicateOf}
            </span>
          )}
          {Boolean(snag.duplicateCount) && (
            <span className="sb-flag sb-flag-loud" title="Other people reported the same thing">
              {snag.duplicateCount! + 1} people reported this
            </span>
          )}
          {snag.possiblyShipped && (
            <span className="sb-flag" title={`Changelog: ${snag.possiblyShipped.line}`}>
              may already be shipped
            </span>
          )}
          {snag.possiblyFixedBy && (
            <span className="sb-flag" title="Looks like something already marked done">
              may be fixed by {snag.possiblyFixedBy}
            </span>
          )}
        </div>
      )}

      {images.length > 0 && (
        <div className="sb-card-images">
          {images.map((attachment) => (
            <a
              key={attachment.ref}
              href={adapter.attachmentUrl(attachment.ref)}
              target="_blank"
              rel="noreferrer"
              title={attachment.kind === "shot" ? "Screenshot of the page" : "Attached image"}
            >
              <img src={adapter.attachmentUrl(attachment.ref)} alt={attachment.kind} />
            </a>
          ))}
        </div>
      )}

      {/* Recordings play in place. Nobody opens a clip in a new tab to find out
          whether it is the one they need, so `preload="metadata"` and the
          duration on the label are what make them worth attaching at all. */}
      {recordings.length > 0 && (
        <div className="sb-card-media">
          {recordings.map((attachment) => (
            <div className="sb-media" key={attachment.ref}>
              <span className="sb-media-label">
                {attachment.kind === "voice" ? <IconMic width={12} height={12} /> : <IconMonitor width={12} height={12} />}
                {attachment.kind === "voice" ? "Voice note" : "Screen recording"}
                {attachment.durationMs ? ` · ${formatSeconds(attachment.durationMs / 1000)}` : ""}
              </span>
              {attachment.kind === "voice" ? (
                <audio controls preload="metadata" src={adapter.attachmentUrl(attachment.ref)} />
              ) : (
                <video controls preload="metadata" src={adapter.attachmentUrl(attachment.ref)} />
              )}
            </div>
          ))}
        </div>
      )}

      <button type="button" className="sb-more" onClick={onToggle}>
        {expanded ? "Less" : "More"}
      </button>

      {expanded && (
        <div className="sb-detail">
          <dl className="sb-facts">
            <dt>URL</dt>
            <dd>{snag.context.url}</dd>
            {snag.context.surface && (
              <>
                <dt>Surface</dt>
                <dd>{snag.context.surface}</dd>
              </>
            )}
            <dt>Viewport</dt>
            <dd>
              {snag.context.viewport.w} x {snag.context.viewport.h}
            </dd>
            <dt>Agent</dt>
            <dd className="sb-ua">{snag.context.userAgent}</dd>
            {/* Whatever the host attached: plan, build sha, tenant, flags. */}
            {Object.entries(snag.context.meta ?? {}).map(([key, value]) => (
              <Fragment key={key}>
                <dt>{key}</dt>
                <dd>{value}</dd>
              </Fragment>
            ))}
            <dt>Id</dt>
            <dd>
              <code>{snag.id}</code>
            </dd>
          </dl>
          {snag.context.errors.length > 0 && (
            <pre className="sb-errors">
              {snag.context.errors
                .map((e) => (e.stack ? `${e.message}\n${e.stack}` : e.message))
                .join("\n\n")}
            </pre>
          )}
        </div>
      )}

      {snag.comments.length > 0 && (
        <ul className="sb-comments">
          {snag.comments.map((entry) => (
            <li key={entry.id}>
              <strong>{entry.author}</strong>
              <span className="sb-comment-time">{new Date(entry.at).toLocaleString()}</span>
              <p>{entry.body}</p>
            </li>
          ))}
        </ul>
      )}

      <div className="sb-card-actions">
        {busy && <IconSpinner width={14} height={14} />}
        {adapter.setStatus && snag.status === "open" && (
          <button type="button" className="sb-button" onClick={() => void setStatus("claimed")}>
            Claim
          </button>
        )}
        {adapter.setStatus && snag.status !== "done" && (
          <button type="button" className="sb-button sb-button-primary" onClick={() => void setStatus("done")}>
            <IconCheck width={13} height={13} /> Done
          </button>
        )}
        {adapter.setStatus && snag.status === "done" && (
          <button type="button" className="sb-button" onClick={() => void setStatus("open")}>
            Reopen
          </button>
        )}
        {adapter.setLane && (
          <button type="button" className="sb-button" onClick={() => void flip()}>
            Move to {snag.lane === "agent" ? "human" : "agent"}
          </button>
        )}
        {adapter.forward && !snag.forward && (
          <button
            type="button"
            className="sb-button"
            onClick={() => void onAct(snag.id, () => adapter.forward!(snag.id))}
          >
            Forward
          </button>
        )}
      </div>

      {adapter.comment && (
        <div className="sb-comment-box">
          <input
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void postComment();
            }}
            placeholder="Add a note…"
          />
          <button type="button" className="sb-button" onClick={() => void postComment()} disabled={!comment.trim()}>
            Post
          </button>
        </div>
      )}
    </article>
  );
}
