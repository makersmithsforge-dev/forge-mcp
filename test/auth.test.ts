import { test } from "node:test";
import assert from "node:assert/strict";
import { extractSecret, isValidSecret } from "../src/auth.js";

test("extractSecret reads the final path segment", () => {
  assert.equal(extractSecret("/mcp/abc123"), "abc123");
  assert.equal(extractSecret("/.netlify/functions/mcp/abc123"), "abc123");
});

test("extractSecret returns empty when no secret segment is present", () => {
  assert.equal(extractSecret("/mcp"), "");
  assert.equal(extractSecret("/mcp/"), "");
  assert.equal(extractSecret("/.netlify/functions/mcp"), "");
  assert.equal(extractSecret("/.netlify/functions/mcp/"), "");
});

test("isValidSecret matches only the exact configured secret", () => {
  const prev = process.env.MCP_SECRET;
  process.env.MCP_SECRET = "correct-horse-battery-staple";
  try {
    assert.equal(isValidSecret("correct-horse-battery-staple"), true);
    assert.equal(isValidSecret("wrong"), false);
    assert.equal(isValidSecret("correct-horse-battery-staple "), false);
    assert.equal(isValidSecret(""), false);
  } finally {
    if (prev === undefined) delete process.env.MCP_SECRET;
    else process.env.MCP_SECRET = prev;
  }
});

test("isValidSecret fails closed when MCP_SECRET is unset", () => {
  const prev = process.env.MCP_SECRET;
  delete process.env.MCP_SECRET;
  try {
    assert.equal(isValidSecret("anything"), false);
  } finally {
    if (prev !== undefined) process.env.MCP_SECRET = prev;
  }
});
