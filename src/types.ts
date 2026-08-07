// ============================================================================
// SNAGBOARD: the whole type surface, in one file.
// ============================================================================
// If you are an agent reading this repo cold: this file plus README.md tells you
// the entire system. Everything else is an implementation of something declared
// here.
//
// The three nouns:
//   Snag     one report. A bug, a tweak, a feature ask, or a note.
//   Lane     who should deal with it: an "agent" can just fix it, a "human" has
//            to decide something first. This is the split the board is built on.
//   Store    where snags and their images live. Always the HOST's storage.
//            There is no snagboard cloud, no account, no phone-home.
// ============================================================================

/**
 * What kind of report this is. Chosen by the reporter in the widget.
 *
 * This is a CLOSED set, on purpose, and it is the one place where snagboard is
 * opinionated about your product. Triage routes on it, the hold is configured
 * per type, and deduplication only ever compares like with like, so an
 * open-ended list of types would mean rules that cannot be written and
 * duplicates that cannot be found.
 *
 * You can still show fewer of them, and call them whatever your users call
 * them, with the widget's `types` prop. What you cannot do is invent a fifth,
 * and that constraint is what makes everything downstream work.
 */
export type SnagType = "bug" | "tweak" | "feature" | "note";

/** One choice in the composer. A bare SnagType means "use the default wording". */
export type TypeOption = SnagType | { key: SnagType; label?: string; hint?: string };

/**
 * Who should deal with it.
 *
 * `agent`: actionable without a product decision. A coding agent can pick it
 *           up, fix it, and close it. "Button is misaligned", "throws on save".
 * `human` : needs a person to decide something before any code is right.
 *           "Add a dark mode", "I found this confusing".
 *
 * Assigned automatically at submit time by the triage rules (see core/triage.ts),
 * and always overridable by hand on the board.
 */
export type SnagLane = "agent" | "human";

/**
 * Where it is in the loop.
 *
 * `open`    nobody has picked it up.
 * `claimed` someone (usually an agent) is working it. Carries `claimedBy`.
 * `done`    dealt with.
 */
export type SnagStatus = "open" | "claimed" | "done";

/** One JS error the page threw before the report was filed. */
export interface CapturedError {
  message: string;
  stack?: string;
  at: number;
}

/** Everything captured from the page without the reporter typing it. */
export interface SnagContext {
  /** Full URL at the moment of submit. */
  url: string;
  /** Path only, the thing you actually grep for. */
  route: string;
  /** document.title. */
  title: string;
  /** Whatever the host wants to call this screen. Free string, never parsed. */
  surface?: string;
  viewport: { w: number; h: number };
  userAgent: string;
  /** The page's recent JS/console errors, oldest first. */
  errors: CapturedError[];
  /**
   * Anything else YOUR app knows that would help whoever fixes this: plan tier,
   * feature flags, tenant, build sha, which experiment they are in. Supplied by
   * the host via the widget's `meta` prop, stored verbatim, shown on the board
   * and in `snag show`, and never parsed or interpreted by snagboard.
   *
   * Strings only, and deliberately so. The moment this takes arbitrary JSON it
   * becomes a schema, and a schema has to be versioned, migrated, and validated
   * across every store. Flat strings stay readable in a terminal forever.
   */
  meta?: Record<string, string>;
}

/**
 * A pointer to a stored file. OPAQUE. No component, and no code outside the
 * store that minted it, may parse this string. A file store hands back a
 * filename, a Convex store hands back a storage id, an S3 store hands back a
 * key. That rule is what keeps any one backend's storage model from leaking
 * into the component tree, and it is the load-bearing constraint of the whole
 * design.
 */
export type AttachmentRef = string;

/**
 * What kind of evidence this is, which is also how the board renders it.
 *
 * `photo`  the reporter attached an image themselves.
 * `shot`   a capture of the page, taken by the widget.
 * `voice`  the reporter talked instead of typing.
 * `screen` a recording of them reproducing it. The single highest-signal
 *          artifact in a bug report, and the reason the composer can minimise.
 */
export type AttachmentKind = "photo" | "shot" | "voice" | "screen";

export interface Attachment {
  ref: AttachmentRef;
  kind: AttachmentKind;
  contentType: string;
  /** Recordings only. Shown on the board so nobody opens a 30-second clip blind. */
  durationMs?: number;
}

/** Who filed it, or who is looking at the board. */
export interface Viewer {
  /** Stable id in the HOST's user system. */
  id: string;
  /** Display name. Falls back to the id if the host has nothing better. */
  label: string;
  email?: string;
  /**
   * Owner sees every reporter's snags. Everyone else sees only their own.
   * The host decides who counts as an owner; snagboard ships no roles.
   */
  isOwner: boolean;
  /** True when the principal is an agent holding a token, not a browser user. */
  isAgent?: boolean;
}

/** An append-only note on a snag. This is how an agent reports back. */
export interface SnagComment {
  id: string;
  at: number;
  /** Display label of whoever wrote it: a person, or an agent's name. */
  author: string;
  authorId: string;
  body: string;
}

/** A link out to whatever tracker this was forwarded to. */
export interface SnagForward {
  provider: string;
  id: string;
  identifier?: string;
  url: string;
  at: number;
}

/** One report. The only durable object in the system. */
export interface Snag {
  id: string;
  createdAt: number;

  type: SnagType;
  /** The reporter's own words. Never rewritten, summarised, or classified by a model. */
  text: string;

  lane: SnagLane;
  /** Why it landed in that lane, in plain words. Shown on the board. */
  laneReason: string;
  /** True once a human moved it by hand, so triage never silently moves it back. */
  lanePinned?: boolean;

  status: SnagStatus;
  claimedBy?: string;
  claimedAt?: number;
  doneAt?: number;

  /**
   * When this becomes pickable. Features and tweaks soak for a day by default,
   * so duplicates and second opinions can arrive before anyone builds anything.
   * Bugs are pickable immediately. See core/hold.ts.
   */
  pickableAt: number;

  /**
   * Set when this report duplicates an earlier open one. The row survives in
   * full, with its own reporter and words, and is simply linked. Duplicates are
   * not forwarded to your tracker, which is the point: five reports, one issue.
   */
  duplicateOf?: string;
  /** On the ORIGINAL: how many later reports were linked to it. */
  duplicateCount?: number;
  /** Set when this strongly matches a snag already marked done. */
  possiblyFixedBy?: string;
  /** Set when this strongly matches a recent changelog line. */
  possiblyShipped?: { line: string; section?: string; score: number };
  /** Weak matches, worth a glance, never acted on automatically. */
  similarTo?: { id: string; score: number; shared: string[] }[];
  /** Plain-English account of whatever the matching found. */
  matchReason?: string;

  reporter: { id: string; label: string; email?: string };
  context: SnagContext;
  attachments: Attachment[];
  comments: SnagComment[];
  forward?: SnagForward;
}

/** What the widget sends. Everything else on a Snag is derived server-side. */
export interface SnagSubmission {
  type: SnagType;
  text: string;
  context: SnagContext;
  attachments: Attachment[];
  /** The reporter may say "someone needs to look at this", forcing the human lane. */
  wantsHuman?: boolean;
}

export interface SnagFilter {
  lane?: SnagLane;
  status?: SnagStatus;
  type?: SnagType;
  /** Restrict to one reporter. The server sets this for non-owners; never trusted from a client. */
  reporterId?: string;
  /** Only snags whose hold has expired. This is what an agent asking "what can I work on" wants. */
  pickable?: boolean;
  /** Leave out rows linked as duplicates of something else. */
  excludeDuplicates?: boolean;
  limit?: number;
}

// ── Storage ────────────────────────────────────────────────────────────────
/**
 * Where snags live. Implement these nine methods and snagboard runs on your
 * backend. Two are shipped in the box: `fileStore` (zero config, writes to
 * `.snag/`) and `memoryStore` (tests). `sqlStore` covers anything with SQL.
 *
 * Note what is NOT here: no auth, no users, no roles. The store is dumb on
 * purpose. Access control happens one layer up, in the request handler, so it
 * cannot be got wrong differently in each store.
 */
export interface SnagStore {
  create(snag: Snag): Promise<Snag>;
  get(id: string): Promise<Snag | null>;
  list(filter: SnagFilter): Promise<Snag[]>;
  update(id: string, patch: Partial<Snag>): Promise<Snag | null>;
  addComment(id: string, comment: SnagComment): Promise<Snag | null>;
  putBlob(data: Uint8Array, contentType: string): Promise<AttachmentRef>;
  getBlob(ref: AttachmentRef): Promise<{ data: Uint8Array; contentType: string } | null>;
  /** Optional. Called once at startup so a store can create tables etc. */
  init?(): Promise<void>;
  /** Optional. Only used by `snag doctor`. */
  describe?(): string;
}

// ── Triage ─────────────────────────────────────────────────────────────────
/** What a triage rule gets to look at. */
export interface TriageInput {
  type: SnagType;
  text: string;
  context: SnagContext;
  attachments: Attachment[];
  wantsHuman?: boolean;
}

export interface TriageRule {
  /** Shown on the board as the reason. Keep it a short human sentence. */
  name: string;
  lane: SnagLane;
  when(input: TriageInput): boolean;
}

export interface TriageResult {
  lane: SnagLane;
  reason: string;
}

// ── The client seam ────────────────────────────────────────────────────────
/**
 * The ONLY thing the React components depend on. Swap this and the components
 * do not care where the data lives.
 *
 * Optional methods act as feature flags: if `comment` is absent, the board
 * renders no comment box. If `forward` is absent, no forward button. A host
 * that only wants capture implements the first four and nothing else.
 */
export interface SnagAdapter {
  viewer(): Promise<Viewer | null>;
  /** Store one image, voice note, or screen recording and get an opaque ref back. */
  upload(blob: Blob, contentType: string, kind: AttachmentKind): Promise<Attachment>;
  submit(submission: SnagSubmission): Promise<Snag>;
  list(filter?: SnagFilter): Promise<Snag[]>;
  get?(id: string): Promise<Snag | null>;
  setStatus?(id: string, status: SnagStatus): Promise<Snag | null>;
  setLane?(id: string, lane: SnagLane): Promise<Snag | null>;
  comment?(id: string, body: string): Promise<Snag | null>;
  forward?(id: string): Promise<Snag | null>;
  /** Turn an opaque ref into something an `<img>`, `<audio>`, or `<video>` src can use. */
  attachmentUrl(ref: AttachmentRef): string;
}
