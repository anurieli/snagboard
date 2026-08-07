// ============================================================================
// THE REQUEST HANDLER: one function, every route, all the access control.
// ============================================================================
// Framework-agnostic: it takes a Web `Request` and returns a Web `Response`, so
// it drops into Next.js App Router, Remix, Hono, Bun, Deno, Cloudflare Workers,
// and Express (with a two-line shim) without changing anything.
//
// ACCESS CONTROL LIVES HERE AND NOWHERE ELSE. Stores are deliberately dumb, so
// that the owner-versus-self rule is implemented exactly once and cannot be got
// wrong differently in each backend. The rule:
//
//   • the owner sees and acts on every reporter's snags
//   • everyone else sees and acts on only their own
//   • a snag you may not see reads as 404, never 403
//
// That last one is not politeness. A 403 tells a stranger that the id exists,
// which over a few thousand guesses tells them how much feedback you get and
// when. 404 tells them nothing.
// ============================================================================

import type {
  Snag,
  SnagFilter,
  SnagStatus,
  SnagLane,
  SnagStore,
  SnagSubmission,
  Viewer,
} from "../types.js";
import { newId } from "../core/id.js";
import { triage, type TriageConfig } from "../core/triage.js";
import { findDuplicate, type DedupeConfig } from "../core/dedupe.js";
import { pickableAt, type HoldConfig } from "../core/hold.js";
import { matchChangelog, parseChangelog, type ChangelogEntry } from "../core/changelog.js";

/** Somewhere to send a snag once it exists. Best-effort, never blocks the reporter. */
export type Forwarder = (snag: Snag) => Promise<{
  provider: string;
  id: string;
  identifier?: string;
  url: string;
} | null>;

export interface SnagServerConfig {
  store: SnagStore;
  /**
   * Who is making this request. Return `null` for "not signed in", and the
   * handler answers 401 for everything. This is the ONLY thing snagboard knows
   * about your auth: it ships no login, no user table, and no roles.
   */
  resolveViewer(request: Request): Promise<Viewer | null> | Viewer | null;
  /** Where the routes are mounted. Default `/api/snag`. */
  basePath?: string;
  /** Lane routing. See core/triage.ts. */
  triage?: TriageConfig;
  /**
   * How long each type soaks before an agent may pick it up. Defaults hold
   * tweaks and features for 24h and bugs for zero. See core/hold.ts.
   */
  hold?: HoldConfig;
  /** Duplicate linking thresholds, or `{ enabled: false }` to turn it off. See core/dedupe.ts. */
  dedupe?: DedupeConfig;
  /**
   * Your changelog, so a report about something you already shipped gets
   * flagged instead of queued. Pass the markdown, or a function returning it
   * (the result is cached for five minutes).
   *
   *   changelog: () => readFile("CHANGELOG.md", "utf8")
   */
  changelog?: string | (() => Promise<string | null> | string | null);
  /**
   * Shared secret for agent access, e.g. `process.env.SNAG_AGENT_TOKEN`.
   * A request with `Authorization: Bearer <token>` gets an owner-level agent
   * principal that can read, comment, claim, and resolve, but CANNOT submit.
   * Leave unset and there is no agent access at all.
   */
  agentToken?: string;
  /** Display name for anything the agent writes. Default "agent". */
  agentName?: string;
  /** Called after a snag is stored. Failures are swallowed and logged. */
  forward?: Forwarder;
  /** Run every snag through this before it leaves the server. Strip anything sensitive. */
  redact?: (snag: Snag) => Snag;
  limits?: Partial<typeof DEFAULT_LIMITS>;
}

export const DEFAULT_LIMITS = {
  /** Longer reports are truncated, not rejected: never lose someone's words to a limit. */
  textChars: 10_000,
  attachments: 6,
  /** Images. Generous: a full-page retina PNG is bigger than people expect. */
  blobBytes: 8 * 1024 * 1024,
  /**
   * Voice notes and screen recordings, which are an order of magnitude larger.
   * Thirty seconds of VP9 screen capture is usually 2-6MB, but a busy page with
   * video on it can be several times that, and a rejected recording is a report
   * the person will not file twice.
   */
  recordingBytes: 48 * 1024 * 1024,
  listLimit: 500,
  /** Host-supplied `meta` entries kept per report. */
  metaKeys: 24,
  /** Longest value kept for one `meta` entry. */
  metaValueChars: 512,
};

/**
 * Bound the host's `meta` without discarding it. Values are coerced to strings
 * rather than rejected, because a host passing a number by accident should get
 * `"3"` on the board, not a dropped field they never find out about.
 */
function sanitiseMeta(
  raw: unknown,
  limits: typeof DEFAULT_LIMITS,
): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= limits.metaKeys) break;
    if (!key || value === null || value === undefined) continue;
    if (typeof value === "object") continue; // flat strings only, by design
    out[key.slice(0, 64)] = String(value).slice(0, limits.metaValueChars);
    count++;
  }
  return count > 0 ? out : undefined;
}

/** What the blob endpoint will store, and which limit applies to each. */
function blobPolicy(contentType: string): "image" | "recording" | null {
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("audio/") || contentType.startsWith("video/")) return "recording";
  return null;
}

const JSON_HEADERS = { "content-type": "application/json" };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}
const notFound = () => json({ error: "not found" }, 404);
const unauthorized = () => json({ error: "not authenticated" }, 401);
const badRequest = (m: string) => json({ error: m }, 400);

/** Constant-time-ish compare, so a token cannot be recovered one byte at a time. */
function tokenMatches(given: string, expected: string): boolean {
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export function createSnagHandler(config: SnagServerConfig) {
  const basePath = (config.basePath ?? "/api/snag").replace(/\/$/, "");
  const limits = { ...DEFAULT_LIMITS, ...config.limits };
  const agentName = config.agentName ?? "agent";
  let initialised = false;

  /** Agent token first, then the host's own resolver. */
  async function whoIs(request: Request): Promise<Viewer | null> {
    const auth = request.headers.get("authorization");
    if (config.agentToken && auth?.startsWith("Bearer ")) {
      if (tokenMatches(auth.slice(7).trim(), config.agentToken)) {
        return { id: `agent:${agentName}`, label: agentName, isOwner: true, isAgent: true };
      }
      return null; // a wrong token is not a fall-through to session auth
    }
    return await config.resolveViewer(request);
  }

  /** Load a snag the viewer is allowed to touch, or null. Callers answer 404 on null. */
  async function readable(id: string, viewer: Viewer): Promise<Snag | null> {
    const snag = await config.store.get(id);
    if (!snag) return null;
    if (!viewer.isOwner && snag.reporter.id !== viewer.id) return null;
    return snag;
  }

  const out = (snag: Snag): Snag => (config.redact ? config.redact(snag) : snag);

  // The changelog is re-read at most every five minutes: often enough to pick
  // up a fresh release, rarely enough that it never sits in a request path.
  let changelogCache: { at: number; entries: ChangelogEntry[] } | null = null;
  async function changelogEntries(): Promise<ChangelogEntry[]> {
    if (!config.changelog) return [];
    if (changelogCache && Date.now() - changelogCache.at < 5 * 60 * 1000) {
      return changelogCache.entries;
    }
    try {
      const raw =
        typeof config.changelog === "string" ? config.changelog : await config.changelog();
      const entries = raw ? parseChangelog(raw) : [];
      changelogCache = { at: Date.now(), entries };
      return entries;
    } catch (error) {
      // A missing changelog must never cost someone their bug report.
      console.warn("[snagboard] could not read the changelog", error);
      changelogCache = { at: Date.now(), entries: [] };
      return [];
    }
  }

  return async function handle(request: Request): Promise<Response> {
    if (!initialised) {
      initialised = true;
      await config.store.init?.();
    }

    const url = new URL(request.url);
    const rest = url.pathname.startsWith(basePath)
      ? url.pathname.slice(basePath.length).replace(/^\//, "")
      : url.pathname.replace(/^\//, "");
    const segments = rest.split("/").filter(Boolean);
    const method = request.method.toUpperCase();

    const viewer = await whoIs(request);
    if (!viewer) return unauthorized();

    // GET /viewer: who am I. The widget calls this once to decide what to render.
    if (segments[0] === "viewer" && method === "GET") {
      return json({ viewer });
    }

    // POST /blobs: upload an image, voice note, or screen recording, get an
    // opaque ref back. Nothing else is storable: this endpoint takes anonymous
    // bytes from anyone with a session, so the type allowlist is the perimeter.
    if (segments[0] === "blobs" && segments.length === 1 && method === "POST") {
      const contentType = request.headers.get("content-type") ?? "application/octet-stream";
      const policy = blobPolicy(contentType);
      if (!policy) return badRequest("images, audio, and video only");
      const buffer = new Uint8Array(await request.arrayBuffer());
      if (buffer.byteLength === 0) return badRequest("empty body");
      const cap = policy === "image" ? limits.blobBytes : limits.recordingBytes;
      if (buffer.byteLength > cap) {
        return badRequest(policy === "image" ? "image too large" : "recording too large");
      }
      const ref = await config.store.putBlob(buffer, contentType);
      return json({ ref, contentType });
    }

    // GET /blobs/:ref: serve an image back.
    if (segments[0] === "blobs" && segments.length === 2 && method === "GET") {
      const ref = decodeURIComponent(segments[1]);
      // Non-owners may only read blobs their own snags reference. Owners read any.
      if (!viewer.isOwner) {
        const mine = await config.store.list({ reporterId: viewer.id, limit: limits.listLimit });
        const allowed = mine.some((s) => s.attachments.some((a) => a.ref === ref));
        if (!allowed) return notFound();
      }
      const blob = await config.store.getBlob(ref);
      if (!blob) return notFound();
      return new Response(blob.data as unknown as BodyInit, {
        headers: {
          "content-type": blob.contentType,
          // Refs are unguessable and content never changes under one.
          "cache-control": "private, max-age=31536000, immutable",
        },
      });
    }

    // POST /submit: file a report.
    if (segments[0] === "submit" && method === "POST") {
      // An agent filing feedback would carry the agent's paraphrase instead of
      // the person's words, and none of the page context that makes a report
      // worth having. The whole product rests on raw first-hand reports.
      if (viewer.isAgent) return json({ error: "agents cannot file reports" }, 403);

      let body: SnagSubmission;
      try {
        body = (await request.json()) as SnagSubmission;
      } catch {
        return badRequest("invalid json");
      }
      const text = String(body.text ?? "").slice(0, limits.textChars).trim();
      if (!text) return badRequest("text is required");
      if (!["bug", "tweak", "feature", "note"].includes(body.type)) return badRequest("bad type");

      const context = {
        url: String(body.context?.url ?? ""),
        route: String(body.context?.route ?? ""),
        title: String(body.context?.title ?? ""),
        surface: body.context?.surface ? String(body.context.surface) : undefined,
        viewport: {
          w: Number(body.context?.viewport?.w ?? 0),
          h: Number(body.context?.viewport?.h ?? 0),
        },
        userAgent: String(body.context?.userAgent ?? ""),
        errors: Array.isArray(body.context?.errors) ? body.context.errors.slice(-25) : [],
        // Host-supplied and stored verbatim, but it arrives over the wire from
        // a browser, so it is bounded here rather than trusted: a report is not
        // a place for anyone to park a megabyte of arbitrary keys.
        meta: sanitiseMeta(body.context?.meta, limits),
      };
      // Refs are minted by the store above, but `kind` and `contentType` come
      // straight from the client, and the board renders on `kind`. Anything
      // unrecognised becomes a photo rather than being dropped: a mislabelled
      // attachment is a cosmetic problem, a discarded one is a lost report.
      const attachments = (Array.isArray(body.attachments) ? body.attachments : [])
        .slice(0, limits.attachments)
        .filter((a): a is NonNullable<typeof a> => Boolean(a) && typeof a.ref === "string")
        .map((a) => ({
          ref: a.ref,
          kind: (["photo", "shot", "voice", "screen"] as const).includes(a.kind) ? a.kind : "photo",
          contentType: typeof a.contentType === "string" ? a.contentType : "application/octet-stream",
          durationMs:
            typeof a.durationMs === "number" && Number.isFinite(a.durationMs)
              ? Math.max(0, Math.round(a.durationMs))
              : undefined,
        }));

      const decision = triage(
        { type: body.type, text, context, attachments, wantsHuman: body.wantsHuman },
        config.triage,
      );

      // Has someone already reported this? Compare against the same type only;
      // the pool is small and this is a few hundred string comparisons.
      const recent = await config.store.list({
        type: body.type,
        limit: config.dedupe?.window ?? 300,
      });
      const match = findDuplicate(
        { text, route: context.route, type: body.type },
        recent,
        config.dedupe,
      );

      // Did we already ship a fix for it?
      const shipped = matchChangelog(text, await changelogEntries());

      const now = Date.now();
      const snag: Snag = {
        id: newId(),
        createdAt: now,
        type: body.type,
        text,
        lane: decision.lane,
        laneReason: decision.reason,
        status: "open",
        // A duplicate is never picked up on its own, so it needs no hold.
        pickableAt: match.duplicateOf ? now : pickableAt(body.type, config.hold, now),
        duplicateOf: match.duplicateOf,
        possiblyFixedBy: match.possiblyFixedBy,
        possiblyShipped: shipped
          ? { line: shipped.line, section: shipped.section, score: shipped.score }
          : undefined,
        similarTo: match.similarTo.length > 0 ? match.similarTo : undefined,
        matchReason: match.reason,
        reporter: { id: viewer.id, label: viewer.label, email: viewer.email },
        context,
        attachments,
        comments: [],
      };
      const created = await config.store.create(snag);

      if (match.duplicateOf) {
        // Count it on the original and say who else hit it. "Three people have
        // now reported this" is exactly the information the hold exists to
        // collect, and it is worth more than a second issue in your tracker.
        const original = await config.store.get(match.duplicateOf);
        if (original) {
          await config.store.update(original.id, {
            duplicateCount: (original.duplicateCount ?? 0) + 1,
          });
          await config.store.addComment(original.id, {
            id: newId(),
            at: now,
            author: "snagboard",
            authorId: "snagboard",
            body: `Also reported by ${viewer.label} (${created.id}): ${text.slice(0, 300)}`,
          });
        }
      }

      // Forwarding is best-effort and must never make the reporter wait or see
      // an error: their report is already safely stored by this point.
      // Duplicates are deliberately NOT forwarded, so five reports of one bug
      // make one issue in your tracker.
      if (config.forward && !match.duplicateOf) {
        void (async () => {
          try {
            const result = await config.forward!(created);
            if (result) {
              await config.store.update(created.id, { forward: { ...result, at: Date.now() } });
            }
          } catch (error) {
            console.error("[snagboard] forward failed", error);
          }
        })();
      }

      return json({ snag: out(created) }, 201);
    }

    // GET /items: the board.
    if (segments[0] === "items" && segments.length === 1 && method === "GET") {
      const q = url.searchParams;
      const filter: SnagFilter = {
        lane: (q.get("lane") as SnagLane) ?? undefined,
        status: (q.get("status") as SnagStatus) ?? undefined,
        type: (q.get("type") as SnagFilter["type"]) ?? undefined,
        pickable: q.get("pickable") === "true" || undefined,
        excludeDuplicates: q.get("excludeDuplicates") === "true" || undefined,
        limit: Math.min(Number(q.get("limit")) || limits.listLimit, limits.listLimit),
        // Never taken from the query string: the server decides whose snags you see.
        reporterId: viewer.isOwner ? undefined : viewer.id,
      };
      const items = await config.store.list(filter);
      return json({ items: items.map(out) });
    }

    if (segments[0] === "items" && segments.length >= 2) {
      const id = segments[1];

      // GET /items/:id
      if (segments.length === 2 && method === "GET") {
        const snag = await readable(id, viewer);
        return snag ? json({ snag: out(snag) }) : notFound();
      }

      // PATCH /items/:id: { status?, lane? }
      if (segments.length === 2 && method === "PATCH") {
        const snag = await readable(id, viewer);
        if (!snag) return notFound();
        let patch: { status?: SnagStatus; lane?: SnagLane };
        try {
          patch = (await request.json()) as typeof patch;
        } catch {
          return badRequest("invalid json");
        }
        const next: Partial<Snag> = {};
        if (patch.status) {
          if (!["open", "claimed", "done"].includes(patch.status)) return badRequest("bad status");
          next.status = patch.status;
          if (patch.status === "claimed") {
            next.claimedBy = viewer.label;
            next.claimedAt = Date.now();
          }
          if (patch.status === "done") next.doneAt = Date.now();
          if (patch.status === "open") {
            next.claimedBy = undefined;
            next.claimedAt = undefined;
            next.doneAt = undefined;
          }
        }
        if (patch.lane) {
          if (!["agent", "human"].includes(patch.lane)) return badRequest("bad lane");
          next.lane = patch.lane;
          next.laneReason = `moved by ${viewer.label}`;
          // Pinned so nothing later second-guesses a human's call.
          next.lanePinned = true;
        }
        const updated = await config.store.update(id, next);
        return updated ? json({ snag: out(updated) }) : notFound();
      }

      // POST /items/:id/comments: how an agent reports back.
      if (segments.length === 3 && segments[2] === "comments" && method === "POST") {
        const snag = await readable(id, viewer);
        if (!snag) return notFound();
        let body: { body?: string };
        try {
          body = (await request.json()) as typeof body;
        } catch {
          return badRequest("invalid json");
        }
        const text = String(body.body ?? "").slice(0, limits.textChars).trim();
        if (!text) return badRequest("body is required");
        const updated = await config.store.addComment(id, {
          id: newId(),
          at: Date.now(),
          author: viewer.label,
          authorId: viewer.id,
          body: text,
        });
        return updated ? json({ snag: out(updated) }) : notFound();
      }

      // POST /items/:id/forward: push to the configured tracker on demand.
      if (segments.length === 3 && segments[2] === "forward" && method === "POST") {
        if (!config.forward) return json({ error: "no forwarder configured" }, 501);
        const snag = await readable(id, viewer);
        if (!snag) return notFound();
        try {
          const result = await config.forward(snag);
          if (!result) return json({ error: "forwarder declined" }, 502);
          const updated = await config.store.update(id, {
            forward: { ...result, at: Date.now() },
          });
          return updated ? json({ snag: out(updated) }) : notFound();
        } catch (error) {
          console.error("[snagboard] forward failed", error);
          return json({ error: "forward failed" }, 502);
        }
      }
    }

    return notFound();
  };
}
