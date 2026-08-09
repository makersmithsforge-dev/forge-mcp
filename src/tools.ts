/**
 * The six read-only tools. Pure logic, decoupled from MCP wiring so it can
 * be unit tested without spinning up a transport. No tool here takes a
 * free-form path — each names its file(s) internally and every read still
 * passes through assertAllowedPath() inside github.ts as a last check.
 */

import { getFileRaw, getFileMeta, listDir, getLastCommitDate, GitHubReadError } from "./github.js";
import { getDeployStatus, NETLIFY_PROJECTS, NetlifyReadError, type NetlifyProject } from "./netlify.js";
import { ALLOWED, ALLOWED_PREFIXES, PathNotAllowedError } from "./allowlist.js";

export interface ToolResult {
  isError: boolean;
  data?: unknown;
  message?: string;
}

function ok(data: unknown): ToolResult {
  return { isError: false, data };
}

function notFound(message: string): ToolResult {
  return { isError: true, message };
}

function failed(err: unknown, fallback: string): ToolResult {
  if (err instanceof GitHubReadError || err instanceof NetlifyReadError || err instanceof PathNotAllowedError) {
    return { isError: true, message: err.message };
  }
  return { isError: true, message: fallback };
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function parseJsonFile(raw: string, path: string): ToolResult {
  try {
    return ok(JSON.parse(raw));
  } catch {
    return notFound(`${path} is not valid JSON`);
  }
}

export async function getForgeState(): Promise<ToolResult> {
  try {
    const raw = await getFileRaw("forge-state.json");
    if (raw === null) return notFound("not found: forge-state.json");
    return parseJsonFile(raw, "forge-state.json");
  } catch (err) {
    return failed(err, "failed to read forge-state.json");
  }
}

export async function getBudgets(): Promise<ToolResult> {
  try {
    const raw = await getFileRaw("budgets.json");
    if (raw === null) return notFound("not found: budgets.json");
    return parseJsonFile(raw, "budgets.json");
  } catch (err) {
    return failed(err, "failed to read budgets.json");
  }
}

interface BacklogEntry {
  [key: string]: unknown;
}

function parseBacklogJsonl(raw: string): BacklogEntry[] {
  const entries: BacklogEntry[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        entries.push(parsed as BacklogEntry);
      }
    } catch {
      // Skip a malformed line rather than fail the whole tool.
    }
  }
  return entries;
}

function entryTimestamp(entry: BacklogEntry): number | null {
  for (const key of ["timestamp", "updated_at", "created_at", "date", "ts"]) {
    const value = entry[key];
    if (typeof value === "string" || typeof value === "number") {
      const t = new Date(value).getTime();
      if (!Number.isNaN(t)) return t;
    }
  }
  return null;
}

function sortNewestFirst(entries: BacklogEntry[]): BacklogEntry[] {
  if (entries.every((e) => entryTimestamp(e) !== null)) {
    return [...entries].sort((a, b) => (entryTimestamp(b) ?? 0) - (entryTimestamp(a) ?? 0));
  }
  // No usable timestamp field on every entry — fall back to assuming the
  // file is append-ordered (oldest first) and reverse it.
  return [...entries].reverse();
}

export async function getBacklog(args: { limit?: number; status?: string }): Promise<ToolResult> {
  try {
    const limit = clamp(args.limit ?? 50, 1, 200);
    const raw = await getFileRaw("backlog.jsonl");
    if (raw === null) return notFound("not found: backlog.jsonl");

    let entries = sortNewestFirst(parseBacklogJsonl(raw));
    if (args.status) {
      entries = entries.filter((e) => e.status === args.status);
    }
    return ok(entries.slice(0, limit));
  } catch (err) {
    return failed(err, "failed to read backlog.jsonl");
  }
}

function parseReportContent(raw: string, path: string): unknown {
  try {
    return { path, json: JSON.parse(raw) };
  } catch {
    return { path, text: raw };
  }
}

export async function getRunReport(args: { name?: string }): Promise<ToolResult> {
  try {
    if (args.name) {
      const path = `reports/${args.name}`;
      const raw = await getFileRaw(path);
      if (raw === null) return notFound(`not found: ${path}`);
      return ok(parseReportContent(raw, path));
    }

    const entries = (await listDir("reports/")).filter((e) => e.type === "file");
    if (entries.length === 0) return notFound("not found: reports/ is empty");

    const withDates = await Promise.all(
      entries.map(async (entry) => ({ entry, date: await getLastCommitDate(entry.path) }))
    );
    withDates.sort((a, b) => {
      const ad = a.date ? new Date(a.date).getTime() : 0;
      const bd = b.date ? new Date(b.date).getTime() : 0;
      return bd - ad;
    });

    const latest = withDates[0]!.entry;
    const raw = await getFileRaw(latest.path);
    if (raw === null) return notFound(`not found: ${latest.path}`);
    return ok(parseReportContent(raw, latest.path));
  } catch (err) {
    // A rejected `name` (traversal, denied prefix) surfaces as "not found",
    // not as a hint about why it was rejected.
    if (err instanceof PathNotAllowedError) {
      return notFound(`not found: reports/${args.name ?? ""}`);
    }
    return failed(err, "failed to read report");
  }
}

export async function listStateFiles(): Promise<ToolResult> {
  try {
    const results: Array<{ path: string; size: number; lastCommit: string | null }> = [];

    for (const file of ALLOWED) {
      const meta = await getFileMeta(file);
      if (!meta) continue;
      results.push({ path: file, size: meta.size, lastCommit: await getLastCommitDate(file) });
    }

    for (const prefix of ALLOWED_PREFIXES) {
      const entries = (await listDir(prefix)).filter((e) => e.type === "file");
      for (const entry of entries) {
        results.push({ path: entry.path, size: entry.size, lastCommit: await getLastCommitDate(entry.path) });
      }
    }

    return ok(results);
  } catch (err) {
    return failed(err, "failed to list state files");
  }
}

const KNOWN_PROJECTS = new Set<string>(NETLIFY_PROJECTS);

export async function getDeployStatusTool(args: { project?: string }): Promise<ToolResult> {
  if (args.project && !KNOWN_PROJECTS.has(args.project)) {
    return notFound(`unknown project: ${args.project}`);
  }
  const projects: NetlifyProject[] = args.project ? [args.project as NetlifyProject] : [...NETLIFY_PROJECTS];

  const out: Record<string, unknown> = {};
  for (const project of projects) {
    try {
      out[project] = await getDeployStatus(project);
    } catch (err) {
      out[project] = { error: err instanceof Error ? err.message : "failed to read deploy status" };
    }
  }
  return ok(out);
}
