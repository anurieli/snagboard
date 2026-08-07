"use client";

// ============================================================================
// THE OUTBOX: a report that failed to send is not a report that was lost.
// ============================================================================
// Feedback gets filed at exactly the moment the app is misbehaving. Sometimes
// the reason the report will not send is the same reason they are filing it.
// So a failed send is not an error message, it is a queue entry: the report
// goes into IndexedDB, the composer says it will go out on its own, and it
// retries when the tab regains focus or the browser comes back online.
//
// IndexedDB rather than localStorage because the queue holds Blobs. A voice
// note base64'd into a 5MB localStorage budget would evict itself, and every
// other report along with it.
//
// Everything here degrades to nothing. In private mode, in a WebView with IDB
// disabled, or on the server, `queue()` returns false and the composer falls
// back to what it did before: keep the words on screen and say "try again".
// The one thing never allowed to happen is silent loss.
// ============================================================================

import type { AttachmentKind, SnagAdapter, SnagSubmission } from "../types.js";

const DB_NAME = "snagboard";
const DB_VERSION = 1;
const STORE = "outbox";

/** After this many failures a report is almost certainly malformed, not unlucky. */
const MAX_ATTEMPTS = 6;
/** And after this long, whatever it was about has moved on. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface QueuedMedia {
  blob: Blob;
  contentType: string;
  kind: AttachmentKind;
  durationMs?: number;
}

export interface QueuedSnag {
  id: string;
  at: number;
  attempts: number;
  lastError?: string;
  /** Everything except attachments, which are still un-uploaded blobs. */
  draft: Omit<SnagSubmission, "attachments">;
  media: QueuedMedia[];
}

function available(): boolean {
  return typeof indexedDB !== "undefined";
}

function open(): Promise<IDBDatabase | null> {
  if (!available()) return Promise.resolve(null);
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    // A blocked or failed open is a reason to skip the outbox, never to throw
    // into the middle of someone's submit.
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

function run<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  body: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, mode);
      const request = body(tx.objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Put a failed report in the queue. Returns false if there is no queue to put it in. */
export async function queueSnag(entry: QueuedSnag): Promise<boolean> {
  const db = await open();
  if (!db) return false;
  const result = await run(db, "readwrite", (store) => store.put(entry));
  db.close();
  return result !== null;
}

export async function listQueued(): Promise<QueuedSnag[]> {
  const db = await open();
  if (!db) return [];
  const all = await run<QueuedSnag[]>(db, "readonly", (store) => store.getAll());
  db.close();
  return all ?? [];
}

async function remove(id: string): Promise<void> {
  const db = await open();
  if (!db) return;
  await run(db, "readwrite", (store) => store.delete(id));
  db.close();
}

async function save(entry: QueuedSnag): Promise<void> {
  const db = await open();
  if (!db) return;
  await run(db, "readwrite", (store) => store.put(entry));
  db.close();
}

export interface FlushResult {
  sent: number;
  failed: number;
  dropped: number;
  remaining: number;
}

/**
 * Try to send everything in the queue. Safe to call as often as you like: it
 * is serialised, so overlapping triggers (focus and online fire together often
 * enough) cannot send the same report twice.
 */
let flushing = false;

export async function flushOutbox(adapter: SnagAdapter): Promise<FlushResult> {
  const result: FlushResult = { sent: 0, failed: 0, dropped: 0, remaining: 0 };
  if (flushing) return result;
  flushing = true;

  try {
    const queued = await listQueued();
    for (const entry of queued) {
      // Give up on things that will never land, rather than retrying forever.
      if (entry.attempts >= MAX_ATTEMPTS || Date.now() - entry.at > MAX_AGE_MS) {
        await remove(entry.id);
        result.dropped++;
        continue;
      }

      try {
        const attachments = [];
        for (const item of entry.media) {
          const attachment = await adapter.upload(item.blob, item.contentType, item.kind);
          attachments.push(
            item.durationMs ? { ...attachment, durationMs: item.durationMs } : attachment,
          );
        }
        await adapter.submit({ ...entry.draft, attachments });
        await remove(entry.id);
        result.sent++;
      } catch (error) {
        await save({
          ...entry,
          attempts: entry.attempts + 1,
          lastError: error instanceof Error ? error.message : String(error),
        });
        result.failed++;
      }
    }
    result.remaining = (await listQueued()).length;
    return result;
  } finally {
    flushing = false;
  }
}

/**
 * Retry the queue now, when the tab is focused, and when the browser says it
 * is back online. Returns a cleanup function.
 */
export function watchOutbox(
  adapter: SnagAdapter,
  onFlush?: (result: FlushResult) => void,
): () => void {
  if (typeof window === "undefined" || !available()) return () => {};

  let live = true;
  const attempt = () => {
    void flushOutbox(adapter).then((result) => {
      if (live && onFlush) onFlush(result);
    });
  };

  attempt();
  window.addEventListener("online", attempt);
  window.addEventListener("focus", attempt);
  return () => {
    live = false;
    window.removeEventListener("online", attempt);
    window.removeEventListener("focus", attempt);
  };
}
