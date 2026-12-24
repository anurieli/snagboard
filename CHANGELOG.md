# Changelog

## 2026-12-24: Contributor instructions (CUT-4101)

The package now ships one guide to installation, board work and contributor checks. Claude loads the same guide through its local import.

## 2026-09-06: the card goes where you put it, and keeps what you started

Three changes to the chrome around the composer. The form itself is untouched,
so a report filed today is the same object as a report filed yesterday.

- **The floating card is draggable.** In `mode="tab"` the heading is a handle:
  drag the card anywhere on screen and it stays there, across opens and across
  reloads. The tab already moved; the card it opened did not, which meant the
  one thing you were trying to describe was as likely as not underneath it.
  Below 640px the card is full width by stylesheet, so a dragged position is
  ignored rather than fought with.

- **Images can be dropped on the composer.** Anywhere on it, not a strip at the
  bottom. A screenshot sitting on the desktop is the most common attachment
  there is, and routing it through a file picker was the slowest way to get it
  in. Paste and the attach button are unchanged, and all three now go through
  the same `acceptImageFiles`, so `maxImages` and the image filtering apply
  identically. A drag carrying text or a link is left alone.

- **Putting the composer away no longer looks like discarding it.** It never
  did discard anything, because the composer stays mounted, but nothing on
  screen said so and the button was labelled "get out of the way". Now the
  minimise button is present in every mode, its title says the draft is kept,
  and the tab carries a dot while there is something waiting. Only sending it
  or reloading the page clears it.

The last one splits a prop that was doing two jobs. `onMinimise` is now the
reporter deciding to come back later, and the new `onHide` is the automatic
get-out-of-the-picture at the start of a screen recording, which is temporary
and undone when the recording stops. A host passing only `onMinimise` gets a
minimise button and a screen recording with the composer still in shot, which
is why both are wired up in `SnagWidget`. `onDraftChange` reports whether
anything is waiting, for hosts rendering their own launcher.

## 2026-09-05: the Linear forwarder can file into a project, and prefix the body

Two fields, both of which only show up once a real workspace is on the other
end of the forwarder.

- **`projectId`.** Without it every issue lands at team level. In a workspace
  that uses projects that means the issues exist but appear on no board, which
  looks exactly like forwarding being broken.

- **`bodyPrefix`.** A string or a function of the snag, placed above the
  reporter's words. This is for the case the README's agent lane is actually
  for: an agent reading issues out of a tracker usually has to be told which
  repo to work in, and the issue body is the only channel it has. Hardcoding a
  convention would have been the wrong call, so the host supplies the line.

Neither changes existing behaviour. Omit both and the issue is byte-identical
to what 0.4.1 produced.

## 2026-08-09: a landing page that runs the product instead of describing it

`site/` is a Vite build deployed to GitHub Pages, and the demo on it is not a
mock. snagboard's server has no Node dependencies, so `createSnagHandler` and
`memoryStore` run in the visitor's tab and the adapter reaches them through an
injected transport. A report filed on the page goes through the real triage, the
real hold, and the real duplicate matching. Nothing is uploaded and nothing
persists.

Three things fell out of actually using the library this way, and all three were
real defects rather than site problems.

- **`createHttpAdapter` now takes a `fetch`.** It called the global directly,
  which made the handler unreachable without a network. Useful well beyond the
  demo: tests can drive the client and the server against each other, and
  `tests/adapter.test.ts` now does exactly that, with the global `fetch`
  replaced by a throw to prove nothing dials out. That test is the first one
  covering the two halves agreeing on the wire format.

- **The theming instructions were false.** Both the stylesheet header and
  `docs/configuration.md` said to set the custom properties on `:root` or any
  ancestor. That cannot work: `.sb` declares the defaults on itself, and a
  property declared on an element always beats one inherited from an ancestor,
  whatever the ancestor's specificity. Anyone who followed the docs got silence.
  Corrected to `:root .sb`, with two cascade tests, one of which was checked
  against the old advice first to confirm it fails there.

- **The demo's copy is now data, and it is tested.** The page tells visitors to
  type a sentence and watch it get linked to an earlier report. The first draft
  promised something that did not happen: the seeded report was long enough to
  dilute the score to 0.443 against a 0.62 threshold, so the "duplicate" filed
  as a fresh bug in front of the reader. The sentences and the seed data now
  live in `site/src/promises.ts`, and `tests/site.test.ts` asserts the dedupe
  and changelog claims still hold, with headroom for paraphrases.

Also: CI exists now (`.github/workflows/ci.yml`), the Pages deploy is gated on
the test suite and the e2e run rather than sitting beside them, and
`package.json` gained `repository` and `bugs`. 161 tests.

**Docs touched:** `README.md` (live demo link), `CLAUDE.md` (the site as a thing
library changes can break), `docs/configuration.md` (Styling), `site/README.md`
(new), `src/react/styles.css` (header).

## 2026-08-09: 0.4.1, the skill stops being a package directory

`skills/` no longer ships as a top-level directory in the npm package. Nobody
installing from npm has a reason to browse it as a package file.

It is still installed into host projects, because that is the part that matters:
the build copies the one authored copy (`skills/snagboard/SKILL.md`, which is
also what people read on GitHub) to `dist/cli/skill.md`, and `snag init` writes
it out from there. One source of truth, no second copy to drift, and the file
travels inside `dist` rather than as its own entry in `files`.

Verified by packing a real tarball, installing it into a clean project, and
confirming `skills/` is absent from `node_modules/snagboard/` while
`.claude/skills/snagboard/SKILL.md` still lands in the project. Two tests guard
it: one asserts `files` excludes `skills`, the other asserts the built copy is
byte-identical to the authored one.

## 2026-08-09: 0.4.0, the install survives the session that did it

The docs told an agent how to install snagboard well. Nothing told the NEXT
agent that a board existed. An agent in a host project reads that project's
`CLAUDE.md`, never `node_modules/snagboard/AGENTS.md`, so the queue would fill
up and no one would run `snag next` again. Three fixes, all in `snag init`.

- **The agent skill installs itself.** `snag init` now copies
  `skills/snagboard/SKILL.md` into `.claude/skills/snagboard/SKILL.md`, whether
  or not it could scaffold anything else. It was shipping in the package and
  nobody would ever have found it.
- **`snag init --wire-agents`** appends a short block to the project's own
  `AGENTS.md` / `CLAUDE.md`: what the two lanes are, the three commands, and the
  rules that keep an agent out of trouble. Fenced with
  `<!-- snagboard:start -->` markers, keeps existing content, never duplicates
  on re-run. Opt-in, because appending to a file snagboard did not write should
  be a decision rather than a surprise, and `init` now says so out loud when it
  finds an unwired `CLAUDE.md` instead of leaving the gap silent.
- **`snag init --json` is actionable.** It reports `agentDocsWired`,
  `agentDocsAvailable`, and `agentPointer`, and the `next` array now names the
  real next steps (`resolveViewer`, swapping `fileStore` for `sqlStore`) rather
  than telling you to install the package you just ran.

Also fixed: the printed "Next" list started with `npm i snagboard`, which you
had necessarily already done to run `snag init` at all.

`AGENTS.md` was stale: it documented `mode` but not `types` or `meta`, and said
nothing about the skill. It now covers both, and tells an agent that a request
for a fifth report type means `meta`, not a patch to `SnagType`.

150 tests, including eight driving `runInit` against real temp directories:
scaffolding, refusing to overwrite, skill installation, leaving agent docs alone
by default, wiring them when asked while keeping their content, idempotency on
re-run, and the JSON shape.

## 2026-08-07: 0.3.0, the composer is configurable

The four tabs were hardcoded and there was no way to attach anything your app
knows about the person reporting. Both are now props.

### `types`: which tabs, and what they say

```tsx
<SnagWidget adapter={snag} types={["bug", "feature"]} />
<SnagWidget adapter={snag} types={[{ key: "bug", label: "Something's broken" }]} />
```

Show a subset, in your order, renamed to your users' vocabulary.

**You still cannot invent a fifth type, and that is the design rather than a
limitation.** `SnagType` stays a closed set because everything downstream routes
on it: triage rules are written per type, the hold is configured per type, and
deduplication only ever compares like with like. An open-ended list would mean
triage rules that cannot be written and duplicates that cannot be found, which
is most of what anyone installs this for. Anyone wanting a fifth type wants
`meta`.

An unknown key is dropped rather than rendered, and a list resolving to nothing
falls back to all four, because a composer with no way to file a report is never
what was meant.

### `meta`: everything your app knows and the reporter should not have to type

```tsx
<SnagWidget adapter={snag} meta={{ plan: user.plan, build: BUILD_SHA }} />
<SnagWidget adapter={snag} meta={() => ({ experiment: currentVariant() })} />
```

Plan tier, tenant, build sha, feature flags, experiment arm. Stored verbatim,
shown on the board under the report's details and in `snag show`, never parsed
or interpreted.

Flat strings only. Nested objects and arrays are dropped; non-strings are
coerced (`3` becomes `"3"`) rather than discarded, so a stray number still shows
up instead of silently vanishing. The moment this accepts arbitrary JSON it
becomes a schema, and a schema has to be versioned, migrated, and validated in
every store. Flat strings stay readable in a terminal forever.

Bounded server-side (`limits.metaKeys` 24, `limits.metaValueChars` 512) even
though the host supplies it, because it arrives over the wire from a browser and
a report is not somewhere to park a megabyte of keys.

### Also

- A remembered last-used type is only restored if the host still offers it,
  rather than leaving nothing highlighted.
- `docs/configuration.md` gained a **Keys and secrets** section, spelling out
  that forwarder credentials are host-supplied, read server-side only, and never
  reachable from the browser bundle: the forwarder runs inside the request
  handler, and there is nowhere for snagboard to keep a key even if it wanted
  one.

142 tests.

## 2026-08-07: 0.2.1, first browser pass

Everything below was found by rendering the components in a real browser for the
first time, against a scratch app, before the first publish. The jsdom tests
could not have caught any of it, which is the point.

- **Fixed: `mode="panel"` was cut off at the edge of the screen.** `.sb-right
  .sb-dock` sets the closed transform and is two classes; the open state was a
  bare `.sb-open`, one class, so it lost the specificity fight and the panel
  stayed shifted 24px off the viewport while being open in every other respect.
  The open rule is now qualified. `tests/styles.test.ts` reads the shipped
  stylesheet and asserts computed transform, opacity, and pointer-events for
  both presentations on both sides, so a specificity regression fails in CI
  instead of in someone's browser. Verified the test fails on the old CSS.
- **Fixed: dictation and voice note shared the mic icon**, so the two buttons
  were indistinguishable. They do completely different things (one types for
  you, one attaches audio). Dictation keeps the mic; the voice note gets a
  waveform, which reads as "a recording" rather than "speak now".
- The README now has screenshots. A UI tool without them is a hard sell, and
  they were the largest remaining gap before showing this to anyone.
- `CLAUDE.md`, `llms.txt`, and `CHANGELOG.md` now ship in the package. CLAUDE.md
  is the install guide and llms.txt exists so an agent can discover what this
  is; neither was in the published files list, so both were reachable only by
  cloning.

Also confirmed in a real browser: the voice and screen recording buttons render
where `MediaRecorder` exists, which is the degradation path the jsdom tests only
exercise in the negative direction.

## 2026-08-07: 0.2.0, three presentations and things you can record

Prompted by reading how Fragment (`~/code/fragment-cloud`) built its own feedback
panel. Fragment put feedback in the sidebar rather than behind a floating tab,
and captured things snagboard could not. Both of those turned out to be right.

### The widget presents three ways

`SnagWidget` gained one prop, `mode`:

- **`"tab"`** the draggable edge tab. Unchanged, still the default, still needs
  no space in the host's layout.
- **`"panel"`** a full-height panel docked to an edge. For apps where feedback
  is a destination rather than an overlay, and where reports run long.
- **`"inline"`** the bare composer with no chrome and no positioning, for a
  sidebar, drawer, or settings page the host already owns. This is Fragment's
  shape, and the one that needed a real seam to support.

The form itself moved into `SnagComposer`, which every mode renders. A report
filed one way is the same object as a report filed another, through the same
code path. `mode` changes the box and never the form, which is now rule 4 in
CLAUDE.md. Passing `open`/`onOpenChange` drives it from the host's own nav and
removes the built-in tab entirely.

### Voice notes and screen recordings

Some bugs are far cheaper to show than to describe. Both use the browser's own
`MediaRecorder`, so neither adds a dependency, and both buttons are simply
absent where the browser cannot record (WebViews, embedded browsers, plain
HTTP) rather than failing when pressed.

Screen recordings are capped at 30 seconds. The cap is the feature: an
untrimmed four-minute clip is where a bug report goes to die. Starting one
minimises the composer automatically, leaving a small bar behind to stop it,
because otherwise the composer is in the picture.

Dictation and voice notes are different things and both stayed. Dictation puts
*words* in the report, which triage, deduplication, and the changelog check can
all read. A voice note attaches *audio*, which none of them can. One is input,
the other is evidence. Text is still required to send, because a report made of
audio alone cannot be deduplicated against anything.

### The outbox

Feedback gets filed at the moment the app is misbehaving, and sometimes the
reason the report will not send is the reason they are filing it. A failed send
now goes into IndexedDB and retries on window focus and on reconnect. IndexedDB
rather than localStorage because the queue holds blobs. Where there is no
IndexedDB (private mode, some WebViews) the composer falls back to keeping every
word on screen. Reports are dropped only after six failed attempts or seven
days, and never silently in between.

### modern-screenshot replaces html2canvas as the recommendation

html2canvas cannot parse `oklch()` or `lab()`, and Tailwind v4 emits `oklch` for
every default colour, so the previous recommendation returned a blank or broken
image on a large share of modern apps. `modernScreenshotCapture(domToPng)` is
now the documented path; `html2canvasCapture` remains exported for hosts that
already ship it. Both now exclude `[data-snag-ignore]`, so the composer is never
in its own screenshot.

### Also

- `Attachment.kind` gained `voice` and `screen`, plus an optional `durationMs`.
  The board plays recordings in place with the duration on the label, because
  nobody opens a clip to find out whether it is the one they need. `snag show`
  prints the kind and length.
- `SnagAdapter.uploadImage` is now `upload(blob, contentType, kind)` and
  `imageUrl` is now `attachmentUrl`, since neither is image-only any more.
- Recordings get their own server limit (`limits.recordingBytes`, 48MB) apart
  from images (8MB). One shared ceiling would either reject recordings or wave
  through enormous images.
- The blob endpoint accepts `audio/*` and `video/*`. That allowlist is the
  perimeter for an endpoint that takes bytes from anyone with a session.
- Attachment `kind` and `contentType` arriving from a client are now validated.
  An unrecognised kind normalises to `photo` rather than dropping the
  attachment: mislabelled is cosmetic, discarded is a lost report.
- **Fixed:** the file store mapped content types to extensions non-uniquely, so
  a voice note (`audio/webm`) and a screen recording (`video/webm`) collided and
  one read back as the other. It also ignored the `;codecs=opus` parameter
  `MediaRecorder` actually emits, storing both as unplayable `.bin`. Now a
  bijection, with the codec parameter stripped before lookup.
- **Fixed:** `setPointerCapture` is now guarded. It is missing in some embedded
  browsers, and losing the drag gesture over it was avoidable.

### Verified

124 unit tests, up from 91. The new ones cover the outbox against a real
IndexedDB (`fake-indexeddb`), including that overlapping `focus` and `online`
triggers cannot send the same report twice, and **the React components rendered
for the first time** (`jsdom` + Testing Library, 16 tests): all three modes, the
drag-versus-tap threshold, the controlled `open`, the submit payload, the outbox
fallback, the no-IndexedDB fallback, and the degradation where the browser
cannot record. The end-to-end script additionally drives a screen recording
through upload, submit, playback, and `snag show`.

Known limits unchanged, plus: the blob route does not implement HTTP Range, so
seeking within a recording relies on the browser buffering the whole clip. Fine
for 30 seconds, not fine if you raise the cap a lot.

## 2026-08-03: 0.1.0, the first version

The feedback widget from LifeGuide, rebuilt as a standalone open-source package with the thing that was missing: a board an AI coding agent can actually work.

### What it does

**Capture.** A draggable tab on the edge of the page opens a composer: four report types, dictation where the browser supports it, paste or attach up to four images, and a one-tap page screenshot. Every report leaves with the URL, route, title, viewport, user agent, and the last 25 JavaScript errors the page threw.

**Two lanes.** Seven ordered triage rules decide whether a report is something an agent can fix alone or something needing a human decision, and record in plain words which rule decided. A bug carrying a stack trace goes to the agent. A feature request goes to the human. Anything ambiguous goes to the human, because an agent confidently building the wrong thing is worse than a person glancing at a misrouted bug.

**A hold before pickup.** Tweaks and features soak for 24 hours before an agent may start, so duplicates and second opinions arrive first. Bugs are pickable immediately. Configurable per type.

**Deduplication.** The fifth report of one broken button links to the first instead of becoming a fifth issue in the tracker, and the original records how many people hit it. Matching is character trigrams plus stemmed content-word overlap: deterministic, instant, free, and readable. A strong match against an already-done snag is flagged as possibly-fixed rather than suppressed.

**A changelog check.** Reports resembling a recent changelog line are flagged as possibly already shipped, using containment scoring so a terse changelog entry can still match a rambling bug report.

**The agent interface.** `npx snag next --json` returns one report already filtered to work that is safe to start. Then `npx snag done <id> -m "..."`. Locally it reads `.snag/` directly with no server and no token; remotely it uses `SNAG_URL` and `SNAG_TOKEN`. A Claude Code skill ships in `skills/snagboard/`.

**Portability.** React components depend on one adapter interface and nothing else. Three stores ship (`fileStore`, `sqlStore`, `memoryStore`) and a fourth is nine methods. `AttachmentRef` is opaque, which is what keeps any one backend's storage model out of the component tree. Styling is one stylesheet with `sb-` prefixed classes and six CSS variables, with no Tailwind requirement.

**Forwarding.** GitHub Issues and Linear ship in the box, both labelling by lane. Duplicates are never forwarded.

### Decisions worth recording

- **No model anywhere in the capture path.** Triage, deduplication, and the changelog check are all deterministic string work. It costs nothing, adds no key, adds no latency, and never replaces the reporter's words with a paraphrase.
- **Access control lives in the request handler and nowhere else.** Stores are deliberately dumb so the owner-versus-self rule exists exactly once and cannot be got wrong differently per backend.
- **An unauthorised snag is 404, never 403.** A 403 confirms the id exists.
- **Agents cannot file reports.** An agent-filed report carries a paraphrase and none of the page context that makes a report worth having.
- **snagboard does not import html2canvas.** A dynamic import of an optional peer either breaks the build of hosts that skipped it or fails at runtime in the browser. The host passes the module in, in one line, or gets no camera button.
- **Long reports are truncated, never rejected.** Losing what someone typed is the one unforgivable bug in a feedback tool.

### Verified

91 unit tests covering triage, similarity, deduplication, hold, changelog parsing, all three stores against one shared contract suite, and the handler's access control. An end-to-end script (`npm run test:e2e`) drives the built CLI against a real file store through the whole loop: submit, dedupe, hold, changelog flag, `next`, claim, done. `snag init` verified against a Next.js App Router layout, including its refusal to overwrite.

### Known limits

- Deduplication is lexical. It will not catch paraphrase with no shared vocabulary ("I can't log in" against "authentication is busted"). This is why a weak match only suggests and never links.
- The file store does not work on serverless, where filesystems are ephemeral. `snag doctor` detects this and fails.
- The board polls every 15 seconds. There is no realtime transport.
- Not published to npm yet, and the repo is not yet public.
