// ============================================================================
// LINEAR FORWARDER
// ============================================================================
// Everything Linear-specific is configuration rather than a constant, which is
// the whole difference between "our forwarder" and "a forwarder anyone can
// use": team, per-lane label ids, and per-lane workflow state ids all come from
// the host.
//
// Finding those ids is the annoying part, so `snag linear:ids` prints them.
// ============================================================================

import type { Snag } from "../types.js";
import type { Forwarder } from "../server/index.js";
import { snagBody, snagTitle } from "./format.js";

export interface LinearForwarderOptions {
  /** A personal API key, or an OAuth token with issue create scope. */
  apiKey: string;
  /** UUID of the team the issue belongs to. `snag linear:ids` prints it. */
  teamId: string;
  /**
   * UUID of the project the issue belongs to. Optional: without it the issue
   * lands at team level, which is fine for a workspace that does not use
   * projects and wrong for one that does. `snag linear:ids` prints it.
   */
  projectId?: string;
  /**
   * Prepended to the issue body, ahead of the reporter's words, separated by a
   * blank line. For downstream agents that route on a line in the description,
   * e.g. a coding agent that resolves which repo to work from `Repo: my-app`.
   */
  bodyPrefix?: string | ((snag: Snag) => string);
  /** Label ids to attach, per lane. Optional. */
  labelIds?: { agent?: string[]; human?: string[]; all?: string[] };
  /** Workflow state ids, per lane. Optional; Linear picks the default otherwise. */
  stateIds?: { agent?: string; human?: string };
  /** Which snags to file. Default: everything except `note`. */
  shouldForward?: (snag: Snag) => boolean;
  /** Public base URL of your mounted handler, so attachment links resolve. */
  publicBase?: string;
}

const ENDPOINT = "https://api.linear.app/graphql";

const CREATE = `
  mutation SnagboardCreate($input: IssueCreateInput!) {
    issueCreate(input: $input) {
      success
      issue { id identifier url }
    }
  }
`;

export function linearForwarder(options: LinearForwarderOptions): Forwarder {
  const shouldForward = options.shouldForward ?? ((snag: Snag) => snag.type !== "note");

  return async function forward(snag) {
    if (!shouldForward(snag)) return null;

    const labelIds = [
      ...(options.labelIds?.all ?? []),
      ...(snag.lane === "agent" ? (options.labelIds?.agent ?? []) : (options.labelIds?.human ?? [])),
    ];
    const stateId = snag.lane === "agent" ? options.stateIds?.agent : options.stateIds?.human;

    const prefix =
      typeof options.bodyPrefix === "function" ? options.bodyPrefix(snag) : options.bodyPrefix;
    const body = snagBody(snag, { publicBase: options.publicBase });
    const description = prefix ? `${prefix}\n\n${body}` : body;

    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { authorization: options.apiKey, "content-type": "application/json" },
      body: JSON.stringify({
        query: CREATE,
        variables: {
          input: {
            teamId: options.teamId,
            ...(options.projectId ? { projectId: options.projectId } : {}),
            title: snagTitle(snag),
            description,
            ...(labelIds.length > 0 ? { labelIds } : {}),
            ...(stateId ? { stateId } : {}),
          },
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`linear ${response.status}: ${(await response.text()).slice(0, 200)}`);
    }
    const payload = (await response.json()) as {
      data?: { issueCreate?: { success: boolean; issue?: { id: string; identifier: string; url: string } } };
      errors?: { message: string }[];
    };
    if (payload.errors?.length) throw new Error(`linear: ${payload.errors[0].message}`);
    const issue = payload.data?.issueCreate?.issue;
    if (!issue) return null;

    return { provider: "linear", id: issue.id, identifier: issue.identifier, url: issue.url };
  };
}
