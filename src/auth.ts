/**
 * Capability-URL authentication. The secret is a bearer token embedded in
 * the path — adequate here because the surface is read-only and the
 * allowlist excludes anything sensitive, not because bearer-tokens-in-URLs
 * are generally fine. See README for the v2 OAuth upgrade path.
 */

import { timingSafeEqual } from "node:crypto";

/**
 * Extracts the capability-URL secret from a request path. Works whether the
 * function is invoked directly at /mcp/{secret} or, after the Netlify
 * redirect, at /.netlify/functions/mcp/{secret} — the secret is the final
 * non-empty path segment, unless that segment is literally "mcp" (meaning
 * no secret was supplied at all).
 */
export function extractSecret(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);
  const last = segments[segments.length - 1];
  return last && last !== "mcp" ? last : "";
}

/**
 * Constant-time comparison against MCP_SECRET. Returns false on any
 * mismatch — missing config, missing input, wrong length, or wrong value —
 * and never throws.
 */
export function isValidSecret(provided: string): boolean {
  const expected = process.env.MCP_SECRET;
  if (!expected || !provided) return false;

  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");

  if (a.length !== b.length) {
    // Do comparable work on the failure path so a mismatched length isn't a
    // trivially faster rejection than a mismatched value.
    timingSafeEqual(b, b);
    return false;
  }

  return timingSafeEqual(a, b);
}
