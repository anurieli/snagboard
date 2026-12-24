# Snagboard contributor guide

Use Part 1 for a host app install, Part 2 for working reports and Part 3 for changing this package.

## Part 1: installing it into a host app

For a new integration, give your agent this request.

> Install snagboard in this project. Read node_modules/snagboard/AGENTS.md
> first. Run `npx snag init --wire-agents`, replace the `resolveViewer` TODO
> with our real session lookup, mount `<SnagWidget>` inside the signed-in tree
> and `<SnagBoard>` on an admin route, then run `npx snag doctor` and show me
> the output.

### Step 0. Decide the store first

This is the only decision with a wrong answer.

| Where the app runs | Store | Why |
|---|---|---|
| Local development only | `fileStore()` | No setup at all. Writes to `.snag/`. |
| Deployed to Vercel, Netlify, Lambda, Cloudflare | `sqlStore({ query })` | Those filesystems are ephemeral. `fileStore` loses every report on deploy. |
| Deployed with a real filesystem or a volume | either | `fileStore` works but does not survive multiple instances. |

**If the app is deployed to serverless and you use `fileStore`, you have installed it wrong.** `npx snag doctor` detects this and fails.

### Step 1. Install

```bash
npm i snagboard
# only if the user wants the one-tap page screenshot:
npm i modern-screenshot
```

Do NOT reach for `html2canvas` instead. It cannot parse `oklch()` or `lab()`,
Tailwind v4 emits `oklch` for every default colour, and the result is a blank or
broken screenshot on most modern apps. Voice notes and screen recordings need
nothing installed: they use the browser's own `MediaRecorder`.

### Step 2. Scaffold

```bash
npx snag init            # add --json if you want to parse the result
```

For a Next.js App Router project this writes `app/api/snag/[...route]/route.ts`, `lib/snag.ts`, and `app/feedback/page.tsx`. It never overwrites an existing file. For anything else it writes nothing and prints what to do, so follow Step 3 by hand.

It always installs the Claude Code skill to `.claude/skills/snagboard/SKILL.md`, whether or not it could scaffold anything.

**Then wire the host's own agent docs**, which is the step that decides whether snagboard survives this session:

```bash
npx snag init --wire-agents
```

You are reading snagboard's AGENTS.md right now because someone pointed you at it. The *next* agent in this project will not be. It will read the project's own `CLAUDE.md` or `AGENTS.md`, which say nothing about a feedback board, so the queue will quietly fill up and nobody will ever run `snag next`. `--wire-agents` appends a short block between `<!-- snagboard:start -->` markers to whichever of those files exists, keeping their content and never duplicating on re-run.

It is opt-in because appending to a file snagboard did not write should be a decision, not a surprise. Ask the human once, then do it.

### Step 3. Wire the handler

Mount `createSnagHandler` on a catch-all route that can hand it a Web `Request`. Export it for GET, POST, and PATCH.

```ts
import { createSnagHandler } from "snagboard/server";
import { fileStore } from "snagboard/stores/file";

const handler = createSnagHandler({
  store: fileStore(),
  async resolveViewer(request) {
    // REPLACE THIS with the host app's real session lookup.
    const session = await auth(request);
    if (!session) return null;
    return {
      id: session.user.id,
      label: session.user.name ?? session.user.email,
      email: session.user.email,
      isOwner: session.user.email === process.env.SNAG_OWNER_EMAIL,
    };
  },
  agentToken: process.env.SNAG_AGENT_TOKEN,
});

export const GET = handler;
export const POST = handler;
export const PATCH = handler;
```

**Find the host app's existing auth before writing this.** Look for `auth()`, `getServerSession`, `getUser`, a middleware that sets a user on the request, or a session cookie helper. Do not invent an auth system, and do not leave the scaffold's hardcoded `{ id: "dev", isOwner: true }` in place in anything that will be deployed. If you genuinely cannot find the app's auth, stop and ask rather than guessing.

`isOwner` decides who sees every reporter's snags rather than only their own. If the app has no notion of an admin, compare against an env var holding the owner's email.

### Step 4. Mount the widget and the error buffer

In the app's root layout or providers file, inside whatever wrapper means "signed in":

```tsx
"use client";
import { SnagWidget, installErrorBuffer, createHttpAdapter } from "snagboard/react";
import "snagboard/styles.css";

const snag = createHttpAdapter(); // defaults to /api/snag

installErrorBuffer(); // module scope is fine, it is idempotent and SSR-safe

export function Providers({ children }) {
  return (
    <>
      {children}
      <SnagWidget adapter={snag} />
    </>
  );
}
```

`installErrorBuffer()` must run once at app start. Without it, reports carry no JS errors, which is most of their value.

**Pick a presentation.** Default `mode="tab"` needs no space in the host's
layout and is the safe choice when you do not know the app well. If the app
already has a sidebar, drawer, or settings page and the user wants feedback to
live there, use `mode="inline"` and render it inside that container yourself:

```tsx
<SnagWidget adapter={snag} mode="inline" />                       // in their own chrome
<SnagWidget adapter={snag} mode="panel" />                        // full-height docked panel
<SnagWidget adapter={snag} mode="panel" open={o} onOpenChange={setO} />  // driven by their nav
```

All three render the same composer and produce identical reports. Passing `open`
removes the built-in tab, so the host's own button is the only way in. Do not
build a second composer, and do not fork the component to change the container:
if a presentation is missing, that is a change to `SnagWidget`, not a copy of it.

**Fit it to the host's product.** Two props worth setting on the way in:

```tsx
<SnagWidget
  adapter={snag}
  types={["bug", { key: "feature", label: "I wish it could…" }]}
  meta={{ plan: user.plan, build: process.env.BUILD_SHA }}
/>
```

`types` picks which tabs appear and what they are called. `meta` attaches
anything the host app already knows (plan, tenant, build sha, feature flags) so
the reporter never has to type it; it shows on the board and in `snag show`.

If the host asks for a report type that is not `bug`, `tweak`, `feature`, or
`note`, **do not try to add one**. The set is closed because triage, the hold,
and deduplication all route on it. What they want is `meta`. Say so rather than
patching `SnagType`.

### Step 5. Mount the board

Any route. It takes no routing dependency, and it is safe on a page any user can reach because non-owners only ever see their own reports.

```tsx
import { SnagBoard } from "snagboard/react";
<SnagBoard adapter={snag} />;
```

### Step 6. Verify

```bash
npx snag doctor
```

Fix whatever it reports. Then confirm by hand: load a page, tap the tab, send a report, and check it appears on the board. Do not report the install as finished on the strength of `doctor` alone.

### Step 7. Turn on agent access

```bash
# in the app's .env
SNAG_AGENT_TOKEN=$(openssl rand -hex 32)
```

Wherever the agent runs:

```bash
export SNAG_URL=https://the-app.com/api/snag
export SNAG_TOKEN=<the same value>
```

Locally, neither is needed: the CLI reads `.snag/` directly.

### Common install mistakes

| Symptom | Cause |
|---|---|
| Everything 401s | `resolveViewer` returns null. Check the session lookup actually works server-side. |
| The widget never appears | It renders nothing when there is no viewer. Same cause. Also check it is inside the signed-in tree. |
| The board is empty for the owner | `isOwner` is false. It is a boolean you compute; snagboard does not infer it. |
| Reports have no errors attached | `installErrorBuffer()` was never called, or was called on the server. |
| No camera button | Expected. Pass `capture={modernScreenshotCapture(domToPng)}`. |
| Screenshots come back blank | `html2canvas` on a Tailwind v4 app. Switch to `modern-screenshot`. |
| No voice or screen recording buttons | The browser has no `MediaRecorder` or `getDisplayMedia`. Expected in WebViews, embedded browsers, and over plain HTTP. Not a bug to fix. |
| Recordings rejected as too large | `limits.recordingBytes`, not `limits.blobBytes`. They are separate on purpose. |
| A voice note will not play back | The store collapsed `audio/webm` and `video/webm` onto one extension. Both must round-trip distinctly. |
| Reports vanish after deploy | `fileStore` on serverless. Move to `sqlStore`. |
| CLI says no board found | Not in the directory holding `.snag/`, and `SNAG_URL` is not set. |

---

## Part 2: working the board

This is the loop. Run it whenever you have capacity.

```bash
npx snag next --json
```

Returns one snag, or `{"snag": null}`. Whatever it returns is **safe to start immediately**: the hold has expired, it is not a duplicate, nobody has claimed it, and it is in the agent lane. You never need to check those yourself.

```bash
npx snag claim <id>                                  # optional, but tells humans you are on it
# ... do the work ...
npx snag done <id> -m "fixed in a1b2c3: the handler swallowed the error"
```

Always leave a message on `done`. The reporter and the owner see it, and it is the only record of what you changed.

### Reading a snag

`npx snag show <id> --json` gives you everything: the reporter's words, the route, the viewport, the stack traces, the images, and the notes so far. The `text` field is the person's own words and has not been rewritten by anything.

### Rules you must follow

1. **Never work a snag in the `human` lane.** It is there because it implies a product decision. If you think it is misrouted, say so with `snag comment` and leave it alone.
2. **Never work a snag that is on hold.** `snag next` already filters these out. If you got the id another way, check `pickableAt`.
3. **Never work a snag with `duplicateOf` set.** Work the original it points at.
4. **Check `possiblyShipped` and `possiblyFixedBy` before you start.** They mean the thing may already be fixed and the reporter may just need to reload. Verify before rebuilding anything.
5. **`duplicateCount` is priority information.** Five people reporting one thing outranks one person reporting another.
6. **You cannot file reports.** The submit route rejects agent tokens by design. If you find a bug yourself, use the host project's own tracker.
7. **Do not close what you did not fix.** `done` means the reported behaviour is actually fixed. Use `snag comment` for anything else.

### Commands

| Command | Use |
|---|---|
| `snag next --json` | The one thing to work on. Start here. |
| `snag list --lane agent --status open --pickable --json` | The whole ready queue. |
| `snag show <id> --json` | One snag in full. |
| `snag claim <id>` | Mark in progress. |
| `snag done <id> -m "..."` | Close with a note. |
| `snag reopen <id>` | It was not fixed. |
| `snag comment <id> "..."` | A note without changing status. |
| `snag lane <id> human` | Hand it to a person and pin it there. |
| `snag doctor --json` | Check the setup. |

Always pass `--json`. The human-readable output exists for humans and its shape is not a contract.

---

## Part 3: working on snagboard itself

- Before changes, run `npm test` and `npm run test:e2e` against the built CLI and a real store. Tests must pass before committing. Run `npm run typecheck` too.
- The demo compiles the package source directly. Run `npm ci --prefix site` and `npm run build --prefix site`. Keep demo claims about duplicate matching and changelog thresholds aligned with `tests/site.test.ts`.
- All widget presentations share `SnagComposer`. Switch the surrounding layout in `SnagWidget` without duplicating the form.
- `npm run build` runs `tsc` and copies the stylesheet. There is no bundler.
- Access control belongs in `src/server/index.ts` and nowhere else. Stores are dumb on purpose so the owner-versus-self rule exists in exactly one place.
- `AttachmentRef` is opaque. If you find yourself parsing one outside the store that minted it, stop.
- No model may enter the capture path. Triage, deduplication, and the changelog check stay deterministic.
- Adding a `Snag` field means updating `src/types.ts`, the SQL projection in `src/stores/sql.ts` if it needs filtering, and `docs/configuration.md`.
- Every default and every stance is documented in `docs/configuration.md`. Change one, change that file in the same commit.
- Git commits here are authored as Ariel Nurieli. No AI co-author trailers. Keep credentials and private reports out of commits, fixtures and logs.
