// End-to-end: submit through the real handler into a real file store, then
// drive the real built CLI against that directory.
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createSnagHandler } from "../dist/server/index.js";
import { fileStore } from "../dist/stores/file.js";

const dir = await mkdtemp(path.join(tmpdir(), "snag-e2e-"));
const CLI = new URL("../dist/cli/index.js", import.meta.url).pathname;
const snag = (...args) =>
  execFileSync("node", [CLI, ...args, "--dir", dir, "--json"], { encoding: "utf8" });

const handler = createSnagHandler({
  store: fileStore({ dir }),
  resolveViewer: () => ({ id: "u1", label: "Sam", email: "s@t.com", isOwner: true }),
  changelog: "# Changelog\n\n## v2\n- Rewrote the csv export to stream instead of buffering\n",
});

const submit = (type, text, errors = [], attachments = []) =>
  handler(
    new Request("https://app.test/api/snag/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type,
        text,
        attachments,
        context: {
          url: "https://app.test/settings",
          route: "/settings",
          title: "Settings",
          viewport: { w: 1440, h: 900 },
          userAgent: "e2e",
          errors,
        },
      }),
    }),
  ).then((r) => r.json());

const check = (label, condition, detail = "") => {
  console.log(`${condition ? "  ok  " : " FAIL "} ${label}${detail ? `  (${detail})` : ""}`);
  if (!condition) process.exitCode = 1;
};

// 1. A bug with a stack trace.
const bug = await submit("bug", "the save button on settings does nothing at all", [
  { message: "TypeError: onSave is not a function", stack: "at Settings.tsx:42", at: Date.now() },
]);
check("bug lands in the agent lane", bug.snag.lane === "agent", bug.snag.laneReason);
check("bug is pickable immediately", bug.snag.pickableAt <= Date.now());

// 2. Someone else reports the same bug.
const dupe = await submit("bug", "save button does nothing when I click it on settings");
check("second report is linked as a duplicate", dupe.snag.duplicateOf === bug.snag.id, dupe.snag.matchReason);

// 3. A feature request.
const feature = await submit("feature", "it would be great to have a dark mode option");
check("feature lands in the human lane", feature.snag.lane === "human");
check("feature is held", feature.snag.pickableAt > Date.now() + 60_000);

// 4. Something already in the changelog.
const shipped = await submit("bug", "the csv export buffers everything and is slow");
check("changelog match is flagged", Boolean(shipped.snag.possiblyShipped), shipped.snag.possiblyShipped?.line);

// 5. A report carrying a screen recording, uploaded the way the widget does it:
//    blob first, then submit referencing the ref it got back.
const uploaded = await handler(
  new Request("https://app.test/api/snag/blobs", {
    method: "POST",
    headers: { "content-type": "video/webm" },
    body: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]),
  }),
).then((r) => r.json());
check("a screen recording uploads", typeof uploaded.ref === "string", uploaded.ref);

const withClip = await submit("bug", "the editor scrolls to the top every time I paste", [], [
  { ref: uploaded.ref, kind: "screen", contentType: "video/webm", durationMs: 14_000 },
]);
check(
  "the recording is attached with its duration",
  withClip.snag.attachments[0]?.kind === "screen" && withClip.snag.attachments[0]?.durationMs === 14_000,
);

const served = await handler(new Request(`https://app.test/api/snag/blobs/${uploaded.ref}`));
check("the recording plays back", served.status === 200 && served.headers.get("content-type") === "video/webm");

// 6. The CLI sees the same board.
const list = JSON.parse(snag("list"));
check("CLI lists every report", list.items.length === 5, `${list.items.length} items`);
check(
  "the CLI shows the recording and how long it is",
  execFileSync("node", [CLI, "show", withClip.snag.id, "--dir", dir], { encoding: "utf8" }).includes("screen 14s"),
);

// 6. `next` returns only safe work.
const next = JSON.parse(snag("next"));
check("next skips the duplicate, the held feature, and the human lane", next.snag?.id === bug.snag.id, next.snag?.id);

// 7. Close the loop.
snag("claim", bug.snag.id);
const done = JSON.parse(snag("done", bug.snag.id, "-m", "fixed in a1b2c3, the prop was never passed"));
check("done closes it", done.snag.status === "done");
check("the note is recorded", done.snag.comments.some((c) => c.body.includes("a1b2c3")));

// 8. The original carries the duplicate report as a note.
check(
  "the original records who else hit it",
  done.snag.duplicateCount === 1 && done.snag.comments.some((c) => c.body.includes("Also reported by")),
);

// 9. The queue drains in filing order, and never offers the held feature, the
//    duplicate, or anything in the human lane.
const after = JSON.parse(snag("next"));
check("next moves on to the other agent-lane bug", after.snag?.id === shipped.snag.id, after.snag?.id);
snag("done", after.snag.id, "-m", "already shipped, asked them to reload");

const last = JSON.parse(snag("next"));
check("next reaches the report with the recording", last.snag?.id === withClip.snag.id, last.snag?.id);
snag("done", last.snag.id, "-m", "fixed the scroll anchor");

const empty = JSON.parse(snag("next"));
check("queue is empty once the agent lane is worked", empty.snag === null, empty.snag?.id);

// 10. doctor
try {
  const doctor = JSON.parse(
    execFileSync("node", [CLI, "doctor", "--dir", dir, "--json"], { encoding: "utf8" }),
  );
  check("doctor passes", doctor.ok === true);
} catch (error) {
  check("doctor passes", false, error.message.slice(0, 80));
}

await rm(dir, { recursive: true, force: true });
console.log(process.exitCode ? "\nEnd-to-end FAILED" : "\nEnd-to-end passed");
