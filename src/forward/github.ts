// ============================================================================
// GITHUB ISSUES FORWARDER
// ============================================================================
// The zero-infrastructure path. If your repo is on GitHub you already have an
// issue tracker, your agent already knows how to read it, and forwarding costs
// you one token and no new service.
//
// Best-effort by design: a failure here is logged and swallowed by the handler,
// never surfaced to the person who filed the report. Their words are already
// safely stored before this runs.
// ============================================================================

import type { Snag } from "../types.js";
import type { Forwarder } from "../server/index.js";
import { snagBody, snagTitle } from "./format.js";

export interface GithubForwarderOptions {
  /** A token with `issues: write` on the repo. A fine-grained PAT is plenty. */
  token: string;
  /** e.g. "anurieli". */
  owner: string;
  /** e.g. "my-app". */
  repo: string;
  /**
   * Labels per lane. Defaults tag the lane so your agent can filter on it
   * without reading every issue.
   */
  labels?: { agent?: string[]; human?: string[]; all?: string[] };
  /** Which snags to file. Default: everything except `note`. */
  shouldForward?: (snag: Snag) => boolean;
  /** Public base URL of your mounted handler, so attachment links resolve. */
  publicBase?: string;
  /** Override for GitHub Enterprise. */
  apiBase?: string;
}

export function githubForwarder(options: GithubForwarderOptions): Forwarder {
  const apiBase = (options.apiBase ?? "https://api.github.com").replace(/\/$/, "");
  const shouldForward = options.shouldForward ?? ((snag: Snag) => snag.type !== "note");

  return async function forward(snag) {
    if (!shouldForward(snag)) return null;

    const labels = [
      ...(options.labels?.all ?? ["snagboard"]),
      ...(snag.lane === "agent"
        ? (options.labels?.agent ?? ["agent-can-fix"])
        : (options.labels?.human ?? ["needs-decision"])),
    ];

    const response = await fetch(`${apiBase}/repos/${options.owner}/${options.repo}/issues`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${options.token}`,
        accept: "application/vnd.github+json",
        "content-type": "application/json",
        "x-github-api-version": "2022-11-28",
      },
      body: JSON.stringify({
        title: snagTitle(snag),
        body: snagBody(snag, { publicBase: options.publicBase }),
        labels,
      }),
    });

    if (!response.ok) {
      throw new Error(`github ${response.status}: ${(await response.text()).slice(0, 200)}`);
    }
    const issue = (await response.json()) as { number: number; html_url: string };
    return {
      provider: "github",
      id: String(issue.number),
      identifier: `#${issue.number}`,
      url: issue.html_url,
    };
  };
}
