/**
 * The security boundary. Every path that could reach the private forge-state
 * repo passes through assertAllowedPath() first. Deny is checked before
 * allow, and a denied match throws regardless of anything else — including
 * future changes to ALLOWED / ALLOWED_PREFIXES below.
 */

export const ALLOWED = ["forge-state.json", "budgets.json", "backlog.jsonl"] as const;

export const ALLOWED_PREFIXES = ["kpis/", "reports/"] as const;

// Never served, under any tool, for any argument.
// approvals/ and evidence/ hold human approval records and — once D4
// activates — biometric consent records. These must never be reachable
// through this server, at any version.
export const DENIED_PREFIXES = ["approvals/", "evidence/", "campaigns/"] as const;

export class PathNotAllowedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathNotAllowedError";
  }
}

function hasTraversalOrEscape(path: string): boolean {
  if (path.length === 0) return true;
  if (path.includes("\0")) return true;
  if (path.includes("..")) return true;
  if (path.startsWith("/") || path.startsWith("\\")) return true;
  if (/^[a-zA-Z]:/.test(path)) return true; // e.g. C:\... absolute path
  if (path.includes("\\")) return true;
  // Reject anything percent-encoded rather than decoding it — a path that
  // needs decoding to be judged safe is not safe.
  if (/%2e|%2f|%5c/i.test(path)) return true;
  return false;
}

/**
 * Throws PathNotAllowedError unless `path` is exactly one of ALLOWED or
 * falls under one of ALLOWED_PREFIXES. Returns the path unchanged so it can
 * be used inline: `fetchFile(assertAllowedPath(path))`.
 */
export function assertAllowedPath(path: string): string {
  if (hasTraversalOrEscape(path)) {
    throw new PathNotAllowedError("rejected: invalid path");
  }

  for (const denied of DENIED_PREFIXES) {
    if (path.startsWith(denied)) {
      throw new PathNotAllowedError("rejected: denied prefix");
    }
  }

  if ((ALLOWED as readonly string[]).includes(path)) {
    return path;
  }

  for (const prefix of ALLOWED_PREFIXES) {
    if (path.startsWith(prefix) && path.length > prefix.length) {
      return path;
    }
  }

  throw new PathNotAllowedError("rejected: not allowlisted");
}
