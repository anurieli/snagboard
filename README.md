# snagboard

**A feedback tab for your app, and a board your coding agent can work.**

Someone hits a bug in your app. They tap the tab on the edge of the page, say what happened, and send. The report leaves with the things you would otherwise have to ask for: the route, the viewport, the browser, and the JavaScript errors the page just threw. On the other side is a board split into two lanes: **what an agent can just fix**, and **what needs you to decide something**.

Then your agent runs `npx snag next --json`, fixes the thing, and runs `npx snag done <id>`.

Everything is stored in **your** database. There is no snagboard cloud, no account, and no phone-home.

```bash
npm i snagboard
npx snag init
```

---

## Why this exists

Feedback widgets are a solved problem. Usersnap, Marker.io, and BugHerd all capture a bug report well.

What none of them do is put the queue somewhere an agent can work it. That is the whole point of this one:

- **Two lanes, decided automatically.** A bug with a stack trace is something an agent can pick up cold. A feature request is a decision only you can make. Sorting those two apart is the difference between an agent that helps and an agent that builds the wrong thing confidently.
- **A CLI and a token, not a dashboard API you have to learn.** `snag next --json` returns one report, already filtered to things that are safe to start.
- **Your database.** A report about your app, containing a screenshot of your app, does not need to travel to a third party.
- **No model anywhere in the capture path.** The reporter's words are stored exactly as written. Triage, deduplication, and the changelog check are all deterministic string work, so they are free, instant, and you can read the rule that made each decision.

## What you get

| | |
|---|---|
| **Three presentations** | An edge tab, a docked side panel, or an inline block inside chrome you already own. One prop, same composer. |
| **The composer** | Four types, dictation, paste or attach images, one-tap page screenshot, a voice note, and a screen recording. |
| **Captured for free** | URL, route, title, viewport, user agent, and the last 25 JS errors the page threw. |
| **The outbox** | A report that fails to send is queued in IndexedDB and retried on focus and reconnect, not lost. |
| **The board** | Two lanes, three states, filters, comment threads, and the reason each item landed where it did. |
| **Triage** | Seven ordered rules decide agent-or-human. Override any of them, or replace the set. |
| **The hold** | Tweaks and features soak for 24h before an agent may pick them up, so duplicates and second opinions arrive first. Bugs are pickable immediately. |
| **Deduplication** | The fifth report of the same broken button links to the first instead of becoming a fifth issue in your tracker. |
| **The changelog check** | A report about something you shipped last week gets flagged as such instead of queued. |
| **The CLI** | `next`, `list`, `show`, `claim`, `done`, `comment`, `lane`, `doctor`, `init`. Every one takes `--json`. |
| **Forwarding** | GitHub Issues and Linear ship in the box. Duplicates are never forwarded. |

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
  above everything and needs no space in your layout.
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

Starting a screen recording minimises the composer automatically, because
otherwise the composer is in the picture. A small bar stays behind to stop it.

Without it, the camera button is not rendered and everything else is unchanged.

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
