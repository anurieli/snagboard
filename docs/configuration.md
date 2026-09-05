# Configuration: what you must set, what you can change, what is already decided

Three columns matter here, and this page is organised by them:

- **You must supply it.** snagboard cannot work without it. There are exactly two.
- **You can change it.** It has a default that works, and a reason you might not want it.
- **It is decided.** Behaviour that is not configurable, and why.

---

## 1. You must supply it

There are two things, and nothing else.

### `resolveViewer(request)`

Who is making this request. snagboard ships no login, no user table, and no roles, so this is the only thing it knows about your auth.

```ts
async resolveViewer(request) {
  const session = await auth(request)
  if (!session) return null                 // → every route answers 401
  return {
    id: session.user.id,                    // stable id in YOUR system
    label: session.user.name,               // shown on the board
    email: session.user.email,              // optional, used for replies
    isOwner: session.user.email === process.env.SNAG_OWNER_EMAIL,
  }
}
```

`isOwner` is the entire access model. An owner sees and acts on every reporter's snags. Everyone else sees and acts on only their own. There is no third level, deliberately (see §4).

### `store`

Where snags and images go. Pick a shipped one or write nine methods.

```ts
store: fileStore()                        // development
store: sqlStore({ query })                // production
store: memoryStore()                      // tests
```

---

## 2. You can change it

Everything below has a default that is meant to be left alone until you have a reason.

### Triage: which lane a report lands in

| Option | Default | What it does |
|---|---|---|
| `triage.override` | none | A function run before every rule. Return `"agent"`, `"human"`, a `{lane, reason}`, or `undefined` to fall through. Use it for app-specific knowledge. |
| `triage.rules` | `DEFAULT_RULES` | Replaces the whole rule set. |
| `triage.extraRules` | none | Appended after the defaults, before the fallback. |

The seven default rules, in evaluation order. First match wins.

| # | Rule | Lane |
|---|---|---|
| 1 | The reporter ticked "a person should look at this" | human |
| 2 | It is a feature request, which is a product decision | human |
| 3 | It is a note, which is an opinion rather than a task | human |
| 4 | The page threw an error, so there is a stack trace to work from | agent |
| 5 | It is a tweak, which is a small concrete change | agent |
| 6 | The text is over 600 characters, so it is describing something subtle | human |
| 7 | It is a bug on a known route | agent |
| 8 | Nothing matched | human |

The through-line: an agent can act when something concrete is already wrong. A human must act when the report implies a decision about what the product should be. Anything ambiguous goes to the human, because an agent confidently building the wrong feature is worse than you glancing at a misrouted bug.

Every decision is stored on the snag as `laneReason` and shown on the board, so a wrong lane tells you which rule to change.

### Hold: how long before an agent may start

| Option | Default | |
|---|---|---|
| `hold.bug` | `0` | Broken things do not improve by waiting. |
| `hold.tweak` | `"24h"` | Soak, so duplicates and second opinions arrive first. |
| `hold.feature` | `"24h"` | Same. One person's opinion after ten seconds is not a signal. |
| `hold.note` | `0` | Notes never become work; they sit in the human lane. |

Accepts milliseconds or a suffixed string: `"30m"`, `"24h"`, `"2d"`.

A held snag is visible on the board immediately, marked with how long is left. It is simply excluded from `snag next` and from `?pickable=true`. Duplicates get no hold, because they are never picked up on their own.

### Deduplication

| Option | Default | |
|---|---|---|
| `dedupe.enabled` | `true` | Set false to turn all linking off. |
| `dedupe.strong` | `0.62` | At or above, link as a duplicate. |
| `dedupe.weak` | `0.3` | At or above, record as a hint only. Deliberately generous: a wrong hint costs a glance, a missed one costs duplicated work. |
| `dedupe.sameRouteBonus` | `0.08` | Added when both reports came from the same route. |
| `dedupe.maxAgeMs` | 30 days | Ignore older snags when comparing. |
| `dedupe.window` | `300` | How many recent snags to compare against. |

Three outcomes:

- **Duplicate.** Strong match against an open or claimed snag. Linked, counted on the original, and **not forwarded to your tracker**. Five reports make one issue.
- **Possibly fixed.** Strong match against a snag already marked done. Flagged, never suppressed: either your fix did not work or someone is on a stale build, and both are worth knowing.
- **Similar.** Weak match. A hint on the board. Nothing happens automatically.

Nothing is ever deleted or merged. Every reporter's own words survive in full.

Matching is character trigrams plus content-word overlap. It survives typos, plurals, and word order. It will **not** catch paraphrase with no shared vocabulary: "I can't log in" and "authentication is busted" score near zero. That limit is why a weak match only suggests.

### The changelog check

| Option | Default | |
|---|---|---|
| `changelog` | none | Markdown string, or a function returning one. Cached five minutes. |

```ts
changelog: () => readFile("CHANGELOG.md", "utf8").catch(() => null)
```

Reports that resemble a recent changelog line get `possiblyShipped` set, showing which line and under which heading. It never blocks a submission and never closes anything. Assumes the usual newest-first changelog convention.

### Agent access

| Option | Default | |
|---|---|---|
| `agentToken` | none | A shared secret. Unset means there is no agent access at all. |
| `agentName` | `"agent"` | The label on anything the agent writes. |

A request with `Authorization: Bearer <token>` gets an owner-level agent principal that can read, comment, claim, and resolve. It **cannot** submit reports (see §4).

### Forwarding

| Option | Default | |
|---|---|---|
| `forward` | none | A function returning `{provider, id, identifier?, url}` or null. |

Ships in the box: `githubForwarder({token, owner, repo})` and `linearForwarder({apiKey, teamId})`. Both label by lane, both skip `note` by default, both are overridable with `shouldForward`.

Forwarding is fire-and-forget. A tracker outage never slows a submission or shows the reporter an error, because their report is already stored before it runs.

### Keys and secrets

snagboard integrates with Linear and GitHub, and both need a token. **You supply
it, from your own environment. snagboard never stores a key, never asks for one
at install, and never sends one anywhere except to the API it belongs to.**

```ts
import { linearForwarder } from "snagboard/forward/linear";

createSnagHandler({
  store,
  resolveViewer,
  forward: linearForwarder({
    apiKey: process.env.LINEAR_API_KEY!,   // yours, server-side only
    teamId: process.env.LINEAR_TEAM_ID!,
    labelIds: { agent: ["<label-id>"], human: ["<label-id>"] },
  }),
});
```

`snag linear:ids` prints the team, label, and workflow-state ids, which is the
annoying part of setting this up.

Two optional fields matter once a real workspace is on the other end:

- **`projectId`** files the issue into a project rather than at team level. A
  workspace that uses projects will otherwise not show these issues on any
  board, which reads as "forwarding is broken" long before anyone thinks to
  look at the team backlog.
- **`bodyPrefix`** goes at the top of the description, ahead of the reporter's
  words. Take a string, or a function of the snag. It exists for downstream
  agents that route on a line in the body: a coding agent picking issues out of
  Linear generally needs to be told which repo to work in, and the issue body
  is the only channel it has.

```ts
linearForwarder({
  apiKey: process.env.LINEAR_API_KEY!,
  teamId: process.env.LINEAR_TEAM_ID!,
  projectId: process.env.LINEAR_PROJECT_ID,
  bodyPrefix: "Repo: my-app",
});
```

Three properties worth being explicit about, because they are the reason this
split is right rather than merely conventional:

1. **The forwarder runs inside the request handler, on the server.** The widget
   and the board never see it and never receive it. There is no code path that
   puts a key in the browser bundle. The one way to break this is to put the key
   in a client-exposed variable yourself, so do not name it `NEXT_PUBLIC_*` or
   `VITE_*`.
2. **There is nowhere for snagboard to keep a key even if it wanted one.** The
   package has no service, no config server, and no account. Managing keys would
   mean building the exact thing this project promises not to be.
3. **Your key, your rate limits, your audit trail.** Issues arrive in your
   tracker as *you*, not as a third party acting on your behalf, and revoking
   the key is entirely within your control.

The same holds for anything you add: a forwarder is a function returning
`{provider, id, identifier?, url}`, so writing one for Jira, Sentry, or a Slack
webhook is a few lines and your credential never leaves your server.

### Privacy hooks

| Option | Default | |
|---|---|---|
| `redact` (server) | none | Runs on every snag before it leaves the server. |
| `installErrorBuffer({redact})` | none | Filters each captured error before buffering. Return null to drop it. |
| `installErrorBuffer({wrapConsole})` | `true` | Set false to stop wrapping `console.error`. |

### Limits

| Option | Default | |
|---|---|---|
| `limits.textChars` | `10000` | Longer reports are **truncated, not rejected**. Never lose someone's words to a limit. |
| `limits.attachments` | `6` | Per report, server side. |
| `limits.blobBytes` | 8 MB | Per image. |
| `limits.recordingBytes` | 48 MB | Per voice note or screen recording. Recordings get their own, much larger ceiling: one shared limit would either reject recordings or wave through enormous images. |
| `limits.listLimit` | `500` | Ceiling on any list call. |

### How the widget presents itself

| Prop | Default | |
|---|---|---|
| `mode` | `"tab"` | `"tab"` a draggable edge tab, `"panel"` a full-height docked panel, `"inline"` bare composer for chrome you already own. The one setting worth deciding deliberately. |
| `open` / `onOpenChange` | none | Drive the open state from your own nav. Supplying `open` removes the built-in tab entirely. |
| `label` | `"Feedback"` | Text on the tab and the composer heading. |
| `side` | `"right"` | Which edge it docks to. Ignored in `"inline"`. |
| `surface` | none | A free string naming the screen. Stored, shown, never parsed. |
| `maxImages` | `4` | Client-side cap. Recordings are counted separately. |
| `capture` | none | Screenshot function. Absent means no camera button. |
| `screenLimitSeconds` | `30` | Longest screen recording. |
| `hideHumanFlag` | `false` | Hides the "a person should look at this" checkbox. |
| `enabled` | `true` | False renders nothing at all, and never even asks who the viewer is. |

Which mode is right is a property of your app, not of snagboard. Tab when you do
not want to touch your chrome. Panel when feedback is a real destination and
reports run long. Inline when you already have a sidebar or drawer to put it in.

### The tabs in the composer

The composer offers four choices by default. Show fewer, and call them whatever
your users call them:

```tsx
// two tabs instead of four
<SnagWidget adapter={snag} types={["bug", "feature"]} />

// your words, not ours
<SnagWidget
  adapter={snag}
  types={[
    { key: "bug", label: "Something's broken" },
    { key: "tweak", label: "Could be better", hint: "Small annoyances" },
    { key: "feature", label: "I wish it could…" },
  ]}
/>
```

What you **cannot** do is invent a fifth type, and that is deliberate rather
than an oversight. `SnagType` is a closed set because everything downstream
routes on it: triage rules are written per type, the hold is configured per
type, and deduplication only ever compares like with like. An open-ended list
would mean triage rules that cannot be written and duplicates that cannot be
found, which is most of what you are installing this for.

If you find yourself wanting a fifth type, what you probably want is `meta`.

A key that is not a `SnagType` is dropped rather than rendered, and a list that
resolves to nothing falls back to all four, because a composer with no way to
file a report is never what anyone meant.

### Extra fields on every report: `meta`

Anything your app knows that would help whoever fixes this. Plan tier, tenant,
build sha, feature flags, which experiment they are in.

```tsx
<SnagWidget adapter={snag} meta={{ plan: user.plan, build: BUILD_SHA }} />

// or a function, for anything that changes between opening and sending
<SnagWidget adapter={snag} meta={() => ({ experiment: currentVariant() })} />
```

It is stored verbatim, shown on the board under the report's details and in
`snag show`, and never parsed or interpreted by snagboard.

| Option | Default | |
|---|---|---|
| `limits.metaKeys` | `24` | Entries kept per report. |
| `limits.metaValueChars` | `512` | Longest value kept. |

**Flat strings only.** Nested objects and arrays are dropped, and non-strings
are coerced (`3` becomes `"3"`) rather than discarded, so a stray number still
shows up instead of silently vanishing. The restriction is the point: the moment
this takes arbitrary JSON it becomes a schema, and a schema has to be versioned,
migrated, and validated across every store. Flat strings stay readable in a
terminal forever.

It is bounded on the server even though you supply it, because it arrives over
the wire from a browser and a report is not somewhere for anyone to park a
megabyte of keys.

### Styling

Six CSS custom properties restyle everything. Set them on `.sb`:

```css
:root .sb {
  --sb-bg: #fff;
  --sb-fg: #1a1a19;
  --sb-muted: #6f6f6b;
  --sb-line: #e3e3e0;
  --sb-accent: #1a1a19;
  --sb-accent-fg: #fff;
}
```

**It has to be `.sb` itself.** Setting these on `:root`, on `body`, or on a
wrapper around the widget does nothing: `styles.css` declares the defaults on
`.sb`, and a custom property declared on an element always beats one inherited
from an ancestor, however specific the ancestor's selector is. The `:root`
prefix in the snippet looks redundant and is not; it outranks snagboard's own
`.sb` rules whichever order the two stylesheets load in.

Also available: `--sb-bg-2`, `--sb-agent`, `--sb-human`, `--sb-danger`, `--sb-radius`, `--sb-font`. Dark mode follows the OS unless you set the variables yourself. Every class is prefixed `sb-`. There is no Tailwind requirement and no hardcoded palette.

### Board

| Prop | Default | |
|---|---|---|
| `pollMs` | `15000` | Re-fetch interval. `0` turns polling off. |
| `initialLane` | `"agent"` | Which lane opens first. |

---

## 3. It works without you touching it

If you supply `resolveViewer` and `store` and nothing else, you get: four report
types, automatic page context, dictation, voice notes, screen recordings capped
at 30s, the outbox that retries a failed send, the seven triage rules, a 24h
hold on tweaks and features, duplicate linking, the two-lane board with filters
and comments, the full CLI against `.snag/`, and light and dark themes. That is
the intended install.

Two things are absent by default and are meant to be: **screenshots** need a
`capture` function, because snagboard will not choose a screenshot library for
you, and **forwarding** needs a `forward` function, because nothing should
appear in your tracker without you asking for it.

---

## 4. It is decided, and here is why

Things that are deliberately not configurable. Each of these is a stance, not an omission.

**Owner-versus-self is the only access model.** Two levels, not three. A "support" role that can see everything but not close anything sounds useful and doubles the number of states every route has to reason about. A host that genuinely needs it wraps the handler.

**An unauthorised snag is a 404, never a 403.** A 403 confirms the id exists, which over a few thousand guesses reveals how much feedback you get and when. This is not politeness, and it is not configurable.

**Agents cannot file reports.** The tempting "let the agent file feedback for you" feature is deliberately absent. An agent-filed report carries the agent's paraphrase instead of the person's words, and none of the page context that makes a report worth having, because the agent's turn does not run in the page being complained about. Raw first-hand reports are the entire artefact.

**No model ever touches a submission.** Not to summarise, not to classify, not to rewrite. It would cost money, add a key, add latency to the request path, and replace the reporter's words with a plausible paraphrase. Triage and deduplication are deterministic string work you can read and test.

**Access control lives in the request handler, not in stores.** Stores are dumb on purpose so the owner-versus-self rule is implemented exactly once and cannot be got wrong differently in each backend.

**`AttachmentRef` is opaque.** No component and no code outside the store that minted it may parse it. A file store returns a filename, a SQL store returns a key. This is what stops one backend's storage model leaking into the component tree, and it is the load-bearing constraint of the whole design.

**Long reports are truncated, never rejected.** Losing what someone typed is the one unforgivable bug in a feedback tool. A failed send is queued in IndexedDB and retried on focus and on reconnect; where there is no IndexedDB to queue into, the composer keeps every word on screen instead. There is no configuration that turns this off.

**All three presentations render the same composer.** `mode` changes the box, never the form. A tab-filed report and a panel-filed report are the same object, with the same context, through the same code path, so there is one place to fix a bug in it and no mode that quietly captures less.

**Screen recordings are capped.** Thirty seconds by default, and the number is changeable but the cap is not removable. An untrimmed four-minute clip is where a bug report goes to die: nobody watches it, and the ten seconds that mattered are somewhere in the middle.

**The composer gets out of the way to record.** Starting a screen recording minimises it automatically. This is not a preference: a composer sitting in the recording is the failure mode the affordance exists to prevent.

**There is no snagboard cloud.** No account, no phone-home, no telemetry, no hosted option. Your data never leaves your infrastructure. This is not a free tier waiting to become paid.
