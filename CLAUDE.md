# CLAUDE.md

Point your coding agent at this file and it can install snagboard, work the
board, or change snagboard itself. Full detail is in [`AGENTS.md`](AGENTS.md);
this is the short version plus the install, which is the thing people want first.

**What this is:** user feedback for apps that agents work on. Users report from
inside your app, reports land in your own database, and they are sorted into two
lanes on arrival: what an agent can just fix, and what needs a human decision.
There is no hosted service, no account, and no telemetry.

---

## Install it into this project

Paste this at your agent. It is the whole job.

> Install snagboard in this project. Read node_modules/snagboard/AGENTS.md
> first. Run `npx snag init --wire-agents`, replace the `resolveViewer` TODO
> with our real session lookup, mount `<SnagWidget>` inside the signed-in tree
> and `<SnagBoard>` on an admin route, then run `npx snag doctor` and show me
> the output.

Doing it by hand is four steps.

### 1. Install and scaffold

```bash
npm i snagboard
npx snag init
```

In a Next.js App Router project `init` writes `app/api/snag/[...route]/route.ts`,
`lib/snag.ts`, and `app/feedback/page.tsx`. It never overwrites an existing file.
Anywhere else it writes nothing and prints what to do.

Optional, for the one-tap page screenshot: `npm i modern-screenshot`. Do not use
`html2canvas` instead; it cannot parse the `oklch()` colours Tailwind v4 emits
and returns blank images. Voice notes and screen recordings need nothing
installed.

### 2. Tell it who the viewer is

This is the one thing only you can write. snagboard ships no login, no user
table, and no roles.

```ts
// app/api/snag/[...route]/route.ts
import { createSnagHandler } from "snagboard/server";
import { sqlStore } from "snagboard/stores/sql";

const handler = createSnagHandler({
  store: sqlStore({ query }),            // fileStore() in dev, sqlStore in production
  async resolveViewer(request) {
    const session = await auth(request); // YOUR session lookup
    if (!session) return null;           // null means 401 for everything
    return {
      id: session.user.id,
      label: session.user.name ?? session.user.email,
      email: session.user.email,
      isOwner: session.user.email === process.env.SNAG_OWNER_EMAIL,
    };
  },
  agentToken: process.env.SNAG_AGENT_TOKEN,  // omit and agents have no access
});

export const GET = handler;
export const POST = handler;
export const PATCH = handler;
```

`isOwner` is a boolean you compute. The owner sees every reporter's reports;
everyone else sees only their own, enforced server-side in every store.

### 3. Mount the widget and the board

```tsx
"use client";
import { SnagWidget, SnagBoard, installErrorBuffer, createHttpAdapter } from "snagboard/react";
import "snagboard/styles.css";

const snag = createHttpAdapter();  // defaults to /api/snag
installErrorBuffer();              // once at app start, or reports carry no JS errors

<SnagWidget adapter={snag} />      // inside the signed-in tree
<SnagBoard adapter={snag} />       // any route
```

Pick a presentation with one prop: `mode="tab"` (default, floats over your app,
needs no layout space), `mode="panel"` (full-height docked panel), or
`mode="inline"` (bare composer for a sidebar you already have). All three render
the same composer.

### 4. Check it

```bash
npx snag doctor
```

It fails loudly on the mistake that actually bites: `fileStore` on a serverless
host, where the filesystem is ephemeral and every report disappears on your next
deploy. Use `sqlStore` in production.

---

## Connect your agents to it

The point of the whole thing. Two ways in.

**The skill.** `snag init` already copied it to
`.claude/skills/snagboard/SKILL.md`. Your agent now knows the loop and the rules
that keep it safe.

**Your own agent docs.** `snag init --wire-agents` appends a short block to your
`AGENTS.md` or `CLAUDE.md` telling every future session that the board exists
and that working it is part of the job. Without this, the session that installs
snagboard is the only one that knows about it, because agents read *your* docs,
never `node_modules/snagboard/AGENTS.md`. It is fenced with
`<!-- snagboard:start -->` markers and never duplicates on re-run.

**The commands.** Locally there is nothing to configure: the CLI reads `.snag/`
directly. Against a deployed app:

```bash
export SNAG_URL=https://myapp.com/api/snag
export SNAG_TOKEN=$SNAG_AGENT_TOKEN

npx snag next --json
# ... fix it ...
npx snag done <id> -m "fixed in a1b2c3: the handler swallowed the error"
```

`next` returns one report already filtered to work that is safe to start: hold
expired, not a duplicate, unclaimed, agent lane. Trust it; do not re-derive
those checks. Agents can read, claim, comment, and close. They deliberately
**cannot file reports**, because an agent-filed report carries the agent's
paraphrase instead of the person's words and none of the page context.

---

## Working on snagboard itself

- **The whole type surface:** [`src/types.ts`](src/types.ts). That file plus the
  README is the entire system.
- **Every default and every deliberate non-option:** [`docs/configuration.md`](docs/configuration.md).
- **Before changing anything:** `npm test` (unit), `npm run test:e2e` (drives the
  real built CLI against a real store).
- **The landing page** ([`site/`](site/README.md)) compiles `src/` and runs the
  real handler in the browser, so a library change can break it. Its copy makes
  claims about the dedupe and changelog thresholds, and `tests/site.test.ts`
  fails when a change makes the demo lie.

Four rules that are load-bearing, spelled out in AGENTS.md Part 3:

1. Access control lives in `src/server/index.ts` and nowhere else. Stores are
   dumb on purpose so the owner-versus-self rule exists exactly once.
2. `AttachmentRef` is opaque outside the store that minted it. This is what
   stops one backend's storage model leaking into the component tree.
3. No model in the capture path, ever. Triage, deduplication, and the changelog
   check are deterministic string work you can read and test.
4. There is one composer. `SnagWidget`'s `mode` changes the box around
   `SnagComposer` and never the form inside it. A new presentation is a new
   branch in `SnagWidget`, never a second copy of the form.
