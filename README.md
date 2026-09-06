<h1 align="center">snagboard</h1>

<p align="center">
  <strong>User feedback, built for apps that agents work on.</strong><br>
  Your users report bugs from inside your app. Your coding agent picks them up and fixes them.
</p>

<p align="center">
  <strong><a href="https://anurieli.github.io/snagboard/">Try it live</a></strong> ·
  <a href="#install">Install</a> ·
  <a href="#the-agent-loop">The agent loop</a> ·
  <a href="#how-you-actually-interact-with-it">How you interact with it</a> ·
  <a href="docs/configuration.md">Configuration</a>
</p>

<p align="center">
  <em>The site runs the real thing in your browser tab. File a report on it and watch
  triage, the hold, and duplicate matching happen for real.</em>
</p>

<p align="center">
  <code>MIT</code> · <code>zero telemetry</code> · <code>your database</code> · <code>no hosted service</code>
</p>

<p align="center">
  <img src="docs/media/overview.png" alt="The snagboard composer open on the right of an app, and the board below it showing a bug in the agent lane with a screen recording, a voice note, and a flag saying five people reported it" width="900">
</p>

---

## Your agent can ship a feature in an hour. It has no idea what is broken.

You build with agents now. You describe the thing, it writes the thing, it ships
by lunch. Then a user emails you that the save button does nothing on their
phone, and you are back to being a person who reads bug reports, works out
whether they are real, checks whether four people said the same thing, and
retypes it all into an issue so your agent can pick it up tomorrow.

Feedback tools capture that report beautifully. Every one of them then hands it
to a human to triage. In a workflow where the *building* has been automated and
the *deciding* has not, that human step is the whole bottleneck.

**snagboard puts the queue somewhere your agent can reach.** Reports land in
your own database, sorted into two lanes on arrival:

| Lane | What lands here | Who works it |
|---|---|---|
| 🤖 **agent** | Concrete, already broken, fixable without asking anyone. "Save throws on click." | Your coding agent, unattended |
| 👤 **human** | Implies a product decision. "Add a dark mode." | You, when you feel like it |

Then your agent works the first lane by itself:

```bash
npx snag next --json     # one report, already filtered to work that is safe to start
#   ... it fixes the thing ...
npx snag done abc123 -m "fixed in a1b2c3: the submit handler swallowed the validation error"
```

No dashboard to poll, no API to learn, no webhook to host.

```bash
npm i snagboard
npx snag init
```

---

## The pain, specifically

| What normally happens | What snagboard does |
|---|---|
| "It's broken" with no browser, no route, no error. | Every report carries the URL, route, viewport, browser, and the last 25 JS errors the page threw. The reporter types one sentence. |
| Five people report one bug. You file five issues. | The fifth report links to the first, and the first says "5 people reported this". One issue reaches your tracker. |
| You build a feature request the day it arrives, from one person's opinion. | Features and tweaks soak for 24 hours before anything can pick them up, so the second opinion arrives before the code does. |
| Someone reports a bug you fixed last week on a stale build. | It is matched against your `CHANGELOG.md` and flagged as possibly already shipped, before anyone touches code. |
| Your agent confidently builds the wrong thing from a vague request. | Anything needing a decision goes to the human lane and your agent never sees it. |
| Bug reports live in a SaaS you now depend on and pay for. | Reports and screenshots live in your database. There is no snagboard service to be down, to change pricing, or to read your users' screenshots. |
| Reports are lost when the app is broken enough that the report will not send. | A failed send is queued in the browser and retried on focus and reconnect. |
| "Can you send me a screen recording?" then a four-minute untrimmed clip. | Record the screen from inside the composer, capped at 30 seconds, attached to the report with the route and the stack trace. |

## How you actually interact with it

Three surfaces, three audiences. You will use all three within the first hour.

### 1. Your users get a widget

One component, three presentations, same composer behind all of them. Pick with one prop.

```tsx
<SnagWidget adapter={snag} />                // an edge tab that floats over your app
<SnagWidget adapter={snag} mode="panel" />   // a full-height panel docked to the side
<SnagWidget adapter={snag} mode="inline" />  // bare composer, inside your own sidebar
```

They pick a type (bug, tweak, feature, note), type or dictate what happened, and
optionally attach a screenshot, a photo, a voice note, or a screen recording.
Everything else about the moment is captured without them being asked.

Show fewer tabs, rename them, and attach whatever your app knows about the
person reporting:

```tsx
<SnagWidget
  adapter={snag}
  types={["bug", { key: "feature", label: "I wish it could…" }]}
  meta={{ plan: user.plan, build: BUILD_SHA }}
/>
```

`meta` is stored verbatim and shown on the board and in `snag show`. What you
cannot do is invent a fifth type: triage rules, the hold, and deduplication all
route on the type, so it stays a closed set. That constraint is what makes the
rest work.

<p align="center">
  <img src="docs/media/panel-mode.png" alt="snagboard in panel mode: a full-height composer docked to the right edge of the app" width="900">
  <br><em><code>mode="panel"</code>, the same composer docked full-height instead of floating.</em>
</p>

### 2. You get a board

```tsx
<SnagBoard adapter={snag} />
```

Two lanes, three states, comment threads, and the reason in plain words for
every routing decision the system made. Safe to put on a page any user can
reach: the owner sees everything, everyone else sees only their own reports.

### 3. Your agents get a CLI

This is the part that does not exist anywhere else.

```bash
npx snag next --json     # the one thing to work on
npx snag list --lane agent --status open --pickable --json
npx snag show <id> --json
npx snag claim <id>
npx snag done <id> -m "what was actually wrong"
npx snag comment <id> "checked X and Y, not reproducible"
npx snag lane <id> human    # hand it back, this needs a decision
```

Every command takes `--json`. In development the CLI reads `.snag/` directly,
with no server and no token. Against a deployed app it uses `SNAG_URL` and
`SNAG_TOKEN`.

**A ready-made Claude Code skill ships in the package**
([`skills/snagboard/SKILL.md`](skills/snagboard/SKILL.md)). Copy it into
`.claude/skills/` and your agent knows the whole loop, including the rules that
matter: never touch the human lane, never work a duplicate, prioritise by how
many people reported it, and `done` means fixed.

## Three ways people use this

**Building solo with agents.** The feedback tab is for *you*. You use your own
app, hit something, tap the tab, keep going without breaking flow. At the end of
the day your agent drains the agent lane while you sleep. `.snag/` in your repo,
no server, no database, no setup.

**Shipping to real users.** Reports come from people who are not you, land in
your Postgres, get deduplicated and held, and forward to GitHub Issues or Linear
once, not five times. Your agent works whatever is safe to work; you handle the
lane that needs judgment.

**Handing a build to friends to try.** They get a way to tell you what broke
that is not a text message at 11pm with a blurry photo. You get the route and
the stack trace attached to it.

## What you get

| | |
|---|---|
| **Three presentations** | An edge tab, a docked side panel, or an inline block inside chrome you already own. One prop, same composer. |
| **The composer** | Four types, dictation, drag, paste or attach images, one-tap page screenshot, a voice note, and a screen recording. |
| **Nothing is lost** | Put the composer away and the half-written report is still in it, with its images and its recording. The tab carries a dot to say so. |
| **Captured for free** | URL, route, title, viewport, user agent, and the last 25 JS errors the page threw. |
| **The outbox** | A report that fails to send is queued in IndexedDB and retried on focus and reconnect, not lost. |
| **The board** | Two lanes, three states, filters, comment threads, and the reason each item landed where it did. |
| **Triage** | Seven ordered rules decide agent-or-human. Override any of them, or replace the set. |
| **The hold** | Tweaks and features soak for 24h before an agent may pick them up, so duplicates and second opinions arrive first. Bugs are pickable immediately. |
| **Deduplication** | The fifth report of the same broken button links to the first instead of becoming a fifth issue in your tracker. |
| **The changelog check** | A report about something you shipped last week gets flagged as such instead of queued. |
| **The CLI** | `next`, `list`, `show`, `claim`, `done`, `comment`, `lane`, `doctor`, `init`. Every one takes `--json`. |
| **Forwarding** | GitHub Issues and Linear ship in the box. Duplicates are never forwarded. |
| **No model in the capture path** | Triage, deduplication, and the changelog check are deterministic string work. No API key, no latency, no paraphrase of the reporter's words, and you can read the rule that made every decision. |

## Install

### 1. Mount the handler

Any framework that speaks Web `Request` and `Response`. Here is Next.js App Router, which `npx snag init` writes for you:

```ts
// app/api/snag/[...route]/route.ts
import { createSnagHandler } from "snagboard/server";
import { fileStore } from "snagboard/stores/file";

const handler = createSnagHandler({
  store: fileStore(),
  async resolveViewer(request) {
    const session = await auth(request);
    if (!session) return null;
    return {
      id: session.user.id,
      label: session.user.name,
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

### 2. Mount the widget

```tsx
import { SnagWidget, installErrorBuffer, createHttpAdapter } from "snagboard/react";
import "snagboard/styles.css";

const snag = createHttpAdapter();

installErrorBuffer(); // once, at app start

<SnagWidget adapter={snag} />;
```

#### Pick a presentation

The form is identical in all three. Only the box around it differs, so a report
filed one way is the same object as a report filed another.

```tsx
<SnagWidget adapter={snag} />                  // "tab": a draggable edge tab (default)
<SnagWidget adapter={snag} mode="panel" />     // a full-height panel docked to the edge
<SnagWidget adapter={snag} mode="inline" />    // just the composer, in your own sidebar
```

- **tab** is right when you do not want to touch your app's chrome. It floats
  above everything, needs no space in your layout, and the card can be dragged
  anywhere on screen by its heading. Where it is put is where it stays.
- **panel** is right when feedback is a real destination in your app rather than
  an overlay, and when reports tend to be long. There is more room to type.
- **inline** is right when you already have a sidebar, a drawer, or a settings
  page to put it in. It renders no launcher and no positioning: you decide
  where it lives and when it is visible.

Drive it from your own nav by passing `open`, which replaces the built-in tab:

```tsx
<SnagWidget adapter={snag} mode="panel" open={open} onOpenChange={setOpen} />
```

### 3. Mount the board

```tsx
import { SnagBoard } from "snagboard/react";

<SnagBoard adapter={snag} />;
```

That is the whole install. The board is safe to put on a page any user can reach: the owner sees everyone's reports, everyone else sees only their own, and the rule is enforced on the server in every store.

### Optional: screenshots

snagboard imports no screenshot library, so a host that does not want one never
pays for it and a host that does not install one never has its build broken.
Pass it in:

```tsx
import { domToPng } from "modern-screenshot";
import { modernScreenshotCapture } from "snagboard/react";

<SnagWidget adapter={snag} capture={modernScreenshotCapture(domToPng)} />;
```

Use `modern-screenshot`, not `html2canvas`. html2canvas cannot parse `oklch()`
or `lab()` colours, and Tailwind v4 emits `oklch` for every default colour, so
on a large share of modern apps it returns a blank or broken image.
`html2canvasCapture` is still exported for hosts that already ship it.

Leave `capture` off and the camera button simply does not render. Everything
else, including attaching a screenshot taken by the OS, works the same.

### Voice notes and screen recordings

Nothing to install. Both use the browser's own `MediaRecorder`, so both buttons
appear on their own where the browser supports them and are absent where it does
not (WebViews, embedded browsers, plain HTTP).

Screen recordings are capped at 30 seconds by default, which is the feature and
not a limitation: an untrimmed four-minute clip is where a bug report goes to
die. Change it with `screenLimitSeconds`.

Starting a screen recording hides the composer automatically, because
otherwise the composer is in the picture. A small bar stays behind to stop it,
and the composer comes back by itself when the recording ends.

### Putting it down

A report is often started, interrupted, and finished later. Minimising the
composer never throws it away: the text, the images and any recording are all
still there when it comes back, and the tab shows a dot while something is
waiting. Only sending it, or reloading the page, clears it.

Getting a screenshot in is a drag. Drop image files anywhere on the composer,
paste them into the box, or use the attach button. All three take the same
route, so `maxImages` and the image filtering apply to every one of them.

## The agent loop

```bash
export SNAG_URL=https://myapp.com/api/snag
export SNAG_TOKEN=$SNAG_AGENT_TOKEN

npx snag next --json          # one report, safe to start on
# ... fix it ...
npx snag done <id> -m "fixed in a1b2c3, the handler was swallowing the error"
```

`next` only ever returns something that is genuinely ready: the hold has expired, it is not a duplicate, nobody has claimed it, and it is in the agent lane. Anything that needs a human decision never appears.

While you are developing, there is no server and no token involved at all: the file store writes to `.snag/` and the CLI reads that directory directly.

A ready-made Claude Code skill ships in [`skills/snagboard/SKILL.md`](skills/snagboard/SKILL.md).

## Storage

| Store | Use it for | Setup |
|---|---|---|
| `fileStore()` | Local development. The default. | None. Writes to `.snag/`. |
| `sqlStore({ query })` | Production. Postgres, SQLite, Turso, D1, Neon. | Pass a query function. Tables are created for you. |
| `memoryStore()` | Tests and demos. | None. Nothing persists. |
| Your own | Anything else. | Nine methods. See [`docs/stores.md`](docs/stores.md). |

**The file store does not work on serverless.** Vercel, Lambda, and Cloudflare have ephemeral filesystems, so reports would vanish on your next deploy. `npx snag doctor` detects this and says so. Move to `sqlStore` before you ship.

## Configuration

Everything that can be changed, and everything that works without being touched, is in **[`docs/configuration.md`](docs/configuration.md)**. The short version: the only things you *must* supply are who the viewer is and where data goes. Everything else has a default that is meant to be left alone.

## How this compares

Usersnap, Marker.io, BugHerd, and Sentry's user feedback all capture a bug
report well, and some of them capture it better than this does. They are mature
products with years of polish, and if what you need is a capture widget and a
human triage dashboard, use one of them.

The difference is what happens next. In all of them the queue is a dashboard a
person logs into, and the path from "report arrives" to "agent starts working"
runs through you. In snagboard the queue is a command your agent runs, the
routing decision is made on arrival by rules you can read, and the data is in
your database rather than someone else's. That is the entire pitch. Everything
else here exists to make that one thing safe: the hold so agents do not build on
one person's opinion, the deduplication so five reports do not become five
branches, the lanes so an agent never picks up a decision that was yours.

## What it is not

Stating this plainly because scope creep is how tools like this die:

- **Not an issue tracker.** No assignees, priorities, estimates, sprints, or epics. It receives reports and forwards them to whatever tracker you already use.
- **Not a help desk.** There is no knowledge base, no chat, no ticketing SLA. It is for bugs and requests, not for supporting your users.
- **Not analytics or session replay.** It captures one moment, the one the reporter chose.
- **Not an auth system.** It ships no login, no user table, and no roles. You tell it who the viewer is.
- **Not a public roadmap.** No voting, no upvotes, no public board.

## Privacy, stated up front

snagboard wraps `console.error` and, if you enable screenshots, renders the visible page to an image that leaves the browser. That is fine when you are dogfooding your own app, and it deserves thought the moment strangers use it:

- **Do not mount the widget on a page showing other people's data** without a `redact` hook.
- `installErrorBuffer({ redact })` filters every captured error before it is buffered.
- `createSnagHandler({ redact })` runs every snag through your function before it leaves the server.
- `installErrorBuffer({ wrapConsole: false })` stops the console wrapping entirely.
- Screenshots are off unless you pass `capture`.

## License

MIT. See [LICENSE](LICENSE).
