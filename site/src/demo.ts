// ============================================================================
// The demo is the real thing, not a mock of it.
// ============================================================================
// snagboard's server has no Node dependencies: `createSnagHandler` takes a Web
// Request and hands back a Web Response, and `memoryStore` is two Maps. So the
// entire backend runs in this tab, and the adapter reaches it through an
// injected transport instead of the network.
//
// That means everything a visitor sees is produced by the same code an
// installed copy runs. Triage picks the lane, the hold is a real hold, the
// deduplication is the real deduplication. Nothing here is staged, and nothing
// leaves the browser: close the tab and it is gone.
// ============================================================================

import { createHttpAdapter } from "snagboard/react";
import { createSnagHandler } from "snagboard/server";
import { memoryStore } from "snagboard/stores/memory";
import type { Snag, SnagAdapter, SnagContext } from "snagboard";
import { DEMO_CHANGELOG, DUPLICATE_SEED_TEXT } from "./promises.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Reports supposedly filed from someone else's app, so the board is not empty. */
function seeds(now: number): Snag[] {
  const context = (route: string, title: string): SnagContext => ({
    url: `https://acme.example${route}`,
    route,
    title,
    viewport: { w: 390, h: 844 },
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Safari/605.1.15",
    errors: [],
  });

  const person = (id: string, label: string) => ({ id, label });

  const base = {
    attachments: [],
    comments: [],
    lanePinned: undefined,
  };

  return [
    {
      ...base,
      id: "seed-save",
      createdAt: now - 5 * HOUR,
      type: "bug",
      // The page tells visitors to file a near-copy of this and watch it get
      // linked. tests/site.test.ts holds that promise to the real threshold.
      text: DUPLICATE_SEED_TEXT,
      lane: "agent",
      laneReason: "a bug with a route and a reproducible action",
      status: "open",
      pickableAt: now - 5 * HOUR,
      duplicateCount: 4,
      reporter: person("u-dana", "Dana"),
      context: {
        ...context("/settings", "Settings"),
        errors: [
          {
            message: "TypeError: Cannot read properties of undefined (reading 'id')",
            stack: "at saveProfile (settings.tsx:112)\nat onClick (settings.tsx:203)",
            at: now - 5 * HOUR - 800,
          },
        ],
        meta: { plan: "pro", build: "a1b2c3d" },
      },
    },
    {
      ...base,
      id: "seed-dupe",
      createdAt: now - 40 * 60 * 1000,
      type: "bug",
      text: "save on settings is broken, tapping it does nothing",
      lane: "agent",
      laneReason: "a bug with a route and a reproducible action",
      status: "open",
      pickableAt: now - 40 * 60 * 1000,
      duplicateOf: "seed-save",
      matchReason: "same route and wording as an open report from 5 hours ago",
      reporter: person("u-ravi", "Ravi"),
      context: context("/settings", "Settings"),
    },
    {
      ...base,
      id: "seed-upload",
      createdAt: now - 2 * HOUR,
      type: "bug",
      text: "Uploading a photo over about 4MB spins forever and then fails without saying anything.",
      lane: "agent",
      laneReason: "a bug with a route and a reproducible action",
      status: "claimed",
      claimedBy: "agent:cody",
      claimedAt: now - 11 * 60 * 1000,
      pickableAt: now - 2 * HOUR,
      reporter: person("u-jo", "Jo"),
      context: context("/library", "Library"),
      comments: [
        {
          id: "c-1",
          at: now - 9 * 60 * 1000,
          author: "cody",
          authorId: "agent:cody",
          body: "Reproduced at 6MB. The upload route has a 4MB body limit and the client never reads the 413.",
        },
      ],
    },
    {
      ...base,
      id: "seed-dark",
      createdAt: now - 3 * HOUR,
      type: "feature",
      text: "Add a dark mode. The app is blinding at night.",
      lane: "human",
      laneReason: "a feature request implies a product decision",
      status: "open",
      // Features soak for a day, so a second opinion arrives before the code does.
      pickableAt: now - 3 * HOUR + DAY,
      reporter: person("u-sam", "Sam"),
      context: context("/", "Acme"),
    },
    {
      ...base,
      id: "seed-copy",
      createdAt: now - 26 * HOUR,
      type: "tweak",
      text: "Step 2 of onboarding says 'connect your workspace' but I could not tell which workspace it meant.",
      lane: "human",
      laneReason: "the reporter asked for a person to look at this",
      status: "open",
      pickableAt: now - 2 * HOUR,
      reporter: person("u-mira", "Mira"),
      context: context("/onboarding/2", "Get started"),
    },
    {
      ...base,
      id: "seed-csv",
      createdAt: now - 3 * DAY,
      type: "bug",
      text: "Export CSV downloads a file with only the header row in it.",
      lane: "agent",
      laneReason: "a bug with a route and a reproducible action",
      status: "done",
      doneAt: now - 2 * DAY,
      pickableAt: now - 3 * DAY,
      reporter: person("u-dana", "Dana"),
      context: context("/reports", "Reports"),
      comments: [
        {
          id: "c-2",
          at: now - 2 * DAY,
          author: "cody",
          authorId: "agent:cody",
          body: "fixed in 4f10c9: the writer streamed rows after the response had already closed.",
        },
      ],
    },
  ] satisfies Snag[];
}

export interface Demo {
  adapter: SnagAdapter;
  /** Fires whenever the visitor files something, so the page can react. */
  onSubmit(listener: (snag: Snag) => void): () => void;
}

export function createDemo(): Demo {
  const store = memoryStore();
  const now = Date.now();
  for (const snag of seeds(now)) void store.create(snag);

  const handle = createSnagHandler({
    store,
    // The one thing a host has to write. Here it is a constant, because the
    // demo has exactly one visitor and they are always the owner of it.
    resolveViewer: () => ({ id: "you", label: "You", isOwner: true }),
    // Reports about things already shipped get flagged against this, exactly as
    // they would against your own CHANGELOG.md.
    changelog: DEMO_CHANGELOG,
  });

  const http = createHttpAdapter({
    // Relative paths need an origin before they can become a Request. Nothing
    // is dialled; `handle` is called in this tab.
    fetch: (url, init) => handle(new Request(new URL(url, location.origin), init)),
  });

  // Blobs live in a Map in this tab, so there is no URL to serve them from.
  // Object URLs stand in. This is the one seam where the demo differs from an
  // installed copy, and it exists because there is no server to hold the file.
  const objectUrls = new Map<string, string>();
  const listeners = new Set<(snag: Snag) => void>();

  const adapter: SnagAdapter = {
    ...http,
    async upload(blob, contentType, kind) {
      const attachment = await http.upload(blob, contentType, kind);
      objectUrls.set(attachment.ref, URL.createObjectURL(blob));
      return attachment;
    },
    async submit(submission) {
      const snag = await http.submit(submission);
      for (const listener of listeners) listener(snag);
      return snag;
    },
    attachmentUrl: (ref) => objectUrls.get(ref) ?? http.attachmentUrl(ref),
  };

  return {
    adapter,
    onSubmit(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
