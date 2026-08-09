/**
 * GitHub contents API reader for the private forge-state repo. Every read
 * goes through assertAllowedPath() here — the last line of defense, not the
 * only one — so no caller can reach a file this module hasn't cleared.
 */

import { assertAllowedPath, ALLOWED_PREFIXES, PathNotAllowedError } from "./allowlist.js";
import { cached } from "./cache.js";

const REPO_OWNER = "makersmithsforge-dev";
const REPO_NAME = "forge-state";
const REQUEST_TIMEOUT_MS = 10_000;

export class GitHubReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitHubReadError";
  }
}

export interface DirEntry {
  name: string;
  path: string;
  size: number;
  type: string;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    // Sanitized deliberately: report which var is missing, never any value.
    throw new GitHubReadError(`server misconfigured: ${name} not set`);
  }
  return value;
}

async function githubFetch(path: string, accept: string): Promise<Response> {
  const token = requireEnv("GITHUB_TOKEN");
  const ref = requireEnv("GITHUB_REF");
  const url = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/contents/${path}?ref=${encodeURIComponent(ref)}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    return await fetch(url, {
      headers: {
        Accept: accept,
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: controller.signal,
    });
  } catch {
    // Never surface the underlying fetch/network error — it can echo the URL.
    throw new GitHubReadError("upstream request failed");
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Fetches raw file content. Returns null if the file doesn't exist.
 * Throws GitHubReadError (sanitized) on any other failure.
 */
export async function getFileRaw(path: string): Promise<string | null> {
  assertAllowedPath(path);

  return cached(`raw:${path}`, async () => {
    const res = await githubFetch(path, "application/vnd.github.raw");
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new GitHubReadError(`upstream returned ${res.status}`);
    }
    return res.text();
  });
}

export interface FileMeta {
  size: number;
  sha: string;
}

/**
 * Fetches metadata (size, sha) for a single file without pulling its full
 * content. Returns null if the file doesn't exist.
 */
export async function getFileMeta(path: string): Promise<FileMeta | null> {
  assertAllowedPath(path);

  return cached(`meta:${path}`, async () => {
    const res = await githubFetch(path, "application/vnd.github+json");
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new GitHubReadError(`upstream returned ${res.status}`);
    }
    const body = (await res.json()) as unknown;
    if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
    const b = body as Record<string, unknown>;
    return {
      size: typeof b.size === "number" ? b.size : 0,
      sha: typeof b.sha === "string" ? b.sha : "",
    };
  });
}

/**
 * Lists a directory under the repo. Returns [] if the directory doesn't
 * exist. Throws GitHubReadError (sanitized) on any other failure.
 */
export async function listDir(path: string): Promise<DirEntry[]> {
  const normalized = path.endsWith("/") ? path.slice(0, -1) : path;
  if (!(ALLOWED_PREFIXES as readonly string[]).includes(`${normalized}/`)) {
    throw new PathNotAllowedError("rejected: not an allowlisted directory");
  }

  return cached(`dir:${normalized}`, async () => {
    const res = await githubFetch(normalized, "application/vnd.github+json");
    if (res.status === 404) return [];
    if (!res.ok) {
      throw new GitHubReadError(`upstream returned ${res.status}`);
    }
    const body = (await res.json()) as unknown;
    if (!Array.isArray(body)) return [];
    return body
      .filter((entry): entry is { name: string; path: string; size: number; type: string } => {
        return (
          typeof entry === "object" &&
          entry !== null &&
          typeof (entry as Record<string, unknown>).name === "string" &&
          typeof (entry as Record<string, unknown>).path === "string" &&
          typeof (entry as Record<string, unknown>).type === "string"
        );
      })
      .map((entry) => ({
        name: entry.name,
        path: entry.path,
        size: typeof entry.size === "number" ? entry.size : 0,
        type: entry.type,
      }))
      .filter((entry) => {
        // Defense in depth: never surface an entry the allowlist would deny,
        // even if it somehow showed up in a directory we're allowed to list.
        try {
          assertAllowedPath(entry.path);
          return true;
        } catch {
          return false;
        }
      });
  });
}

/**
 * Returns the ISO timestamp of the most recent commit touching `path`, or
 * null if it can't be determined.
 */
export async function getLastCommitDate(path: string): Promise<string | null> {
  assertAllowedPath(path);
  const token = requireEnv("GITHUB_TOKEN");
  const ref = requireEnv("GITHUB_REF");

  return cached(`commit:${path}`, async () => {
    const url = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/commits?path=${encodeURIComponent(path)}&sha=${encodeURIComponent(ref)}&per_page=1`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const body = (await res.json()) as unknown;
      if (!Array.isArray(body) || body.length === 0) return null;
      const first = body[0] as { commit?: { committer?: { date?: string } } };
      return first.commit?.committer?.date ?? null;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  });
}
