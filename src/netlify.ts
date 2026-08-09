/**
 * Netlify deploy-status reader. Exists because the Netlify connector
 * available in Claude chat only exposes get-deploy / get-deploy-for-site —
 * no list operation — which makes branch-deploy health unverifiable from
 * there. This closes that gap by reporting the latest deploy per branch,
 * not just production.
 */

import { cached } from "./cache.js";

const REQUEST_TIMEOUT_MS = 10_000;

export type NetlifyProject = "forge-status" | "consumeruvprinterproject";

export const NETLIFY_PROJECTS: readonly NetlifyProject[] = ["forge-status", "consumeruvprinterproject"];

export class NetlifyReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NetlifyReadError";
  }
}

export interface BranchDeploy {
  branch: string;
  state: string; // e.g. "ready", "error", "building"
  context: string; // "production" | "branch-deploy" | "deploy-preview"
  url: string;
  createdAt: string;
  errorMessage: string | null;
}

// Netlify's /sites/{id}/deploys endpoint requires the site's actual API ID
// (a UUID) — the human-readable project name 404s. Confirmed against the
// live API: name-based lookup fails, UUID-based lookup succeeds.
const SITE_IDS: Record<NetlifyProject, string> = {
  "forge-status": "a4e3006b-d85c-4d27-af6e-b63a2656bde3",
  "consumeruvprinterproject": "f17a00a6-9589-4bf6-a1a1-839431378504",
};

function siteIdFor(project: NetlifyProject): string {
  // Override hook in case a project ever gets recreated with a new site ID.
  const envKey = `NETLIFY_SITE_ID_${project.toUpperCase().replace(/-/g, "_")}`;
  const override = process.env[envKey];
  return override && override.length > 0 ? override : SITE_IDS[project];
}

function requireToken(): string {
  const token = process.env.NETLIFY_TOKEN;
  if (!token) {
    throw new NetlifyReadError("server misconfigured: NETLIFY_TOKEN not set");
  }
  return token;
}

/**
 * Latest deploy per branch for a project. Throws NetlifyReadError
 * (sanitized) on failure; never leaks the token or a raw API error body.
 */
export async function getDeployStatus(project: NetlifyProject): Promise<BranchDeploy[]> {
  const token = requireToken();
  const siteId = siteIdFor(project);

  return cached(`deploys:${project}`, async () => {
    const url = `https://api.netlify.com/api/v1/sites/${encodeURIComponent(siteId)}/deploys?per_page=50`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    let res: Response;
    try {
      res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
    } catch {
      throw new NetlifyReadError("upstream request failed");
    } finally {
      clearTimeout(timeout);
    }

    if (res.status === 404) {
      throw new NetlifyReadError("project not found");
    }
    if (!res.ok) {
      throw new NetlifyReadError(`upstream returned ${res.status}`);
    }

    const body = (await res.json()) as unknown;
    if (!Array.isArray(body)) return [];

    // Netlify returns deploys newest-first; keep only the first (latest)
    // seen per branch.
    const byBranch = new Map<string, BranchDeploy>();
    for (const raw of body) {
      if (typeof raw !== "object" || raw === null) continue;
      const d = raw as Record<string, unknown>;
      const branch = typeof d.branch === "string" ? d.branch : null;
      if (!branch || byBranch.has(branch)) continue;
      byBranch.set(branch, {
        branch,
        state: typeof d.state === "string" ? d.state : "unknown",
        context: typeof d.context === "string" ? d.context : "unknown",
        url: typeof d.deploy_ssl_url === "string" ? d.deploy_ssl_url : typeof d.deploy_url === "string" ? d.deploy_url : "",
        createdAt: typeof d.created_at === "string" ? d.created_at : "",
        errorMessage: typeof d.error_message === "string" ? d.error_message : null,
      });
    }
    return Array.from(byBranch.values());
  });
}
