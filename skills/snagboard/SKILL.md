---
name: snagboard
description: Work the snagboard feedback queue for this project. Use when the user says "what's in feedback", "check the board", "what bugs came in", "work the queue", "any snags", "fix the reported bugs", or when finishing a piece of work and a reported bug should be closed. Also use to triage, comment on, or hand a report back to a human. Requires snagboard installed in the project (a .snag/ directory, or SNAG_URL and SNAG_TOKEN set).
---

# Working the snagboard queue

snagboard is a feedback widget whose board is split into two lanes: **agent** (concrete, already broken, safe to fix without asking anyone) and **human** (implies a product decision). Your job is the agent lane.

## Before anything else

```bash
npx snag doctor --json
```

If it fails, say what is wrong and stop. A queue you cannot read is not a queue you should guess about.

## The loop

```bash
npx snag next --json
```

This returns one snag or `{"snag": null, "remaining": 0}`. Whatever comes back is already filtered to work that is safe to start: the hold has expired, it is not a duplicate, nobody has claimed it, and it is in the agent lane. Trust it. Do not re-derive those checks.

Then:

1. **Read it properly.** `text` is the reporter's own words, unmodified. `context.errors` usually contains the stack trace that tells you exactly where to look. `context.route` tells you which page.
   `attachments` may include a `screen` recording or a `voice` note. You cannot watch or listen to either, so treat them as evidence a person can check, not as something you are missing: work from the words and the stack trace. If they are the only substance in the report and the text alone is not actionable, say so and hand it over (`npx snag lane <id> human`) rather than guessing at what the clip shows.
2. **Check the warnings.** If `possiblyShipped` or `possiblyFixedBy` is set, the thing may already be fixed and the reporter may be on a stale build. Verify before you build anything. If it is already fixed, close it with a note saying so rather than changing code.
3. **Claim it** if the work will take more than a moment: `npx snag claim <id>`.
4. **Fix it**, following the host project's own conventions, tests, and commit rules.
5. **Close it with a real note:**
   ```bash
   npx snag done <id> -m "fixed in a1b2c3: the submit handler swallowed the validation error"
   ```
   The note is the only record the reporter and the owner get. Name the commit and say what was actually wrong.

Repeat until `next` returns nothing.

## Rules

- **Never touch the `human` lane.** If something there looks obviously fixable, do not fix it. Leave `npx snag comment <id> "this looks like a one-line fix in X, happy to take it"` and move on.
- **Never work a snag with `duplicateOf` set.** Work the original it points to.
- **Prioritise by `duplicateCount`.** Five people reporting one thing outranks one person reporting another. `next` returns oldest-first; override that when the counts say otherwise.
- **`done` means fixed.** If you investigated and found nothing, comment with what you checked and leave it open. If it is not reproducible, say what you tried.
- **You cannot file reports.** The submit route rejects agent tokens by design. Report bugs you find yourself through the project's own tracker.
- **Misrouted?** `npx snag lane <id> human` hands it over and pins it so triage cannot move it back.

## Reference

| Command | Use |
|---|---|
| `npx snag next --json` | The one thing to work on. |
| `npx snag list --lane agent --status open --pickable --json` | The whole ready queue. |
| `npx snag list --status claimed --json` | What is in progress. |
| `npx snag show <id> --json` | One snag in full. |
| `npx snag claim <id>` | Mark in progress. |
| `npx snag done <id> -m "..."` | Close with a note. |
| `npx snag reopen <id>` | It was not actually fixed. |
| `npx snag comment <id> "..."` | Note without changing status. |
| `npx snag lane <id> human` | Hand to a person. |

Always pass `--json`. The human-readable output is for humans and its shape is not a contract.

## Where it reads from

- **Local:** a `.snag/` directory in the working directory. No server, no token.
- **Remote:** `SNAG_URL` plus `SNAG_TOKEN`.

If neither exists, snagboard is not installed here. Do not try to install it as a side effect of being asked about the queue; say so and offer.
