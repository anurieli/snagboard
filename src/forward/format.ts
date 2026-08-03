// Turning a snag into something a tracker can hold. Shared by every forwarder so
// an issue looks the same wherever it lands.

import type { Snag } from "../types.js";

/** First sentence or first line, trimmed to something that fits an issue title. */
export function snagTitle(snag: Snag, max = 72): string {
  const firstLine = snag.text.split("\n")[0].trim();
  const clipped = firstLine.length > max ? `${firstLine.slice(0, max - 1).trimEnd()}…` : firstLine;
  return `[${snag.type}] ${clipped}`;
}

export interface BodyOptions {
  /** Prefix for links back to attachments, e.g. "https://myapp.com/api/snag". */
  publicBase?: string;
}

/** Markdown body: the words first, the context after, the noise last. */
export function snagBody(snag: Snag, options: BodyOptions = {}): string {
  const lines: string[] = [snag.text, "", "---", ""];

  lines.push(`**Reported by** ${snag.reporter.label}${snag.reporter.email ? ` (${snag.reporter.email})` : ""}`);
  lines.push(`**Page** \`${snag.context.route || "/"}\`${snag.context.title ? `: ${snag.context.title}` : ""}`);
  if (snag.context.url) lines.push(`**URL** ${snag.context.url}`);
  if (snag.context.surface) lines.push(`**Surface** ${snag.context.surface}`);
  lines.push(`**Viewport** ${snag.context.viewport.w}x${snag.context.viewport.h}`);
  lines.push(`**Lane** ${snag.lane}: ${snag.laneReason}`);
  lines.push(`**Snag id** \`${snag.id}\``);

  if (options.publicBase && snag.attachments.length > 0) {
    lines.push("", "**Images**");
    for (const attachment of snag.attachments) {
      lines.push(`- ${options.publicBase.replace(/\/$/, "")}/blobs/${encodeURIComponent(attachment.ref)}`);
    }
  }

  if (snag.context.errors.length > 0) {
    lines.push("", "<details><summary>Errors the page threw</summary>", "", "```");
    for (const error of snag.context.errors) {
      lines.push(error.stack ? `${error.message}\n${error.stack}` : error.message, "");
    }
    lines.push("```", "", "</details>");
  }

  lines.push("", `<sub>Filed by snagboard · user agent: ${snag.context.userAgent}</sub>`);
  return lines.join("\n");
}
