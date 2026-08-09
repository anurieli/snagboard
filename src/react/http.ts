// The default adapter: talks to `createSnagHandler` over HTTP. Same-origin by
// default, so the host's existing session cookie is the auth and there is
// nothing to configure.

import type {
  Attachment,
  Snag,
  SnagAdapter,
  SnagFilter,
  SnagLane,
  SnagStatus,
  SnagSubmission,
  Viewer,
} from "../types.js";

export interface HttpAdapterOptions {
  /** Where you mounted the handler. Default `/api/snag`. */
  basePath?: string;
  /** Extra headers on every request, e.g. a bearer token in a non-cookie app. */
  headers?: Record<string, string> | (() => Record<string, string>);
  /** Passed to every fetch. Default `{ credentials: "same-origin" }`. */
  fetchOptions?: RequestInit;
  /**
   * The transport. Defaults to the global `fetch`, which is what you want in an
   * app. Supply your own to put the handler somewhere other than the network:
   * a test that calls `createSnagHandler` directly, a demo running entirely in
   * the browser tab, or an app that proxies through its own client.
   */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

export function createHttpAdapter(options: HttpAdapterOptions = {}): SnagAdapter {
  const base = (options.basePath ?? "/api/snag").replace(/\/$/, "");
  const send = options.fetch ?? ((url, init) => fetch(url, init));
  const extraHeaders = () =>
    typeof options.headers === "function" ? options.headers() : (options.headers ?? {});

  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await send(`${base}${path}`, {
      credentials: "same-origin",
      ...options.fetchOptions,
      ...init,
      headers: { ...extraHeaders(), ...(init.headers as Record<string, string>) },
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`snagboard ${response.status}: ${detail.slice(0, 200)}`);
    }
    return (await response.json()) as T;
  }

  return {
    async viewer() {
      try {
        return (await call<{ viewer: Viewer }>("/viewer")).viewer;
      } catch {
        // Not signed in is a normal state, not an error the widget should throw on.
        return null;
      }
    },

    async upload(blob, contentType, kind) {
      const { ref } = await call<{ ref: string }>("/blobs", {
        method: "POST",
        headers: { "content-type": contentType },
        body: blob,
      });
      return { ref, kind, contentType } satisfies Attachment;
    },

    async submit(submission: SnagSubmission) {
      return (
        await call<{ snag: Snag }>("/submit", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(submission),
        })
      ).snag;
    },

    async list(filter: SnagFilter = {}) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(filter)) {
        if (value !== undefined && value !== null) params.set(key, String(value));
      }
      const query = params.toString();
      return (await call<{ items: Snag[] }>(`/items${query ? `?${query}` : ""}`)).items;
    },

    async get(id) {
      try {
        return (await call<{ snag: Snag }>(`/items/${id}`)).snag;
      } catch {
        return null;
      }
    },

    async setStatus(id, status: SnagStatus) {
      return (
        await call<{ snag: Snag }>(`/items/${id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ status }),
        })
      ).snag;
    },

    async setLane(id, lane: SnagLane) {
      return (
        await call<{ snag: Snag }>(`/items/${id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ lane }),
        })
      ).snag;
    },

    async comment(id, body) {
      return (
        await call<{ snag: Snag }>(`/items/${id}/comments`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body }),
        })
      ).snag;
    },

    async forward(id) {
      return (await call<{ snag: Snag }>(`/items/${id}/forward`, { method: "POST" })).snag;
    },

    attachmentUrl(ref) {
      return `${base}/blobs/${encodeURIComponent(ref)}`;
    },
  };
}
