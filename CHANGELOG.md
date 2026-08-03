# Changelog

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
