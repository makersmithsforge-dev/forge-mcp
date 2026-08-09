import { test } from "node:test";
import assert from "node:assert/strict";
import { assertAllowedPath, DENIED_PREFIXES, ALLOWED, ALLOWED_PREFIXES, PathNotAllowedError } from "../src/allowlist.js";

// The one test that must exist: every denied prefix throws, no matter what
// follows it, and denial cannot be bypassed by combining it with an allowed
// prefix.
test("every denied prefix throws", () => {
  for (const denied of DENIED_PREFIXES) {
    assert.throws(() => assertAllowedPath(denied), PathNotAllowedError);
    assert.throws(() => assertAllowedPath(`${denied}anything.json`), PathNotAllowedError);
    assert.throws(() => assertAllowedPath(`${denied}sub/dir/file.json`), PathNotAllowedError);
  }
});

test("deny wins even if a path also looks allowlisted", () => {
  // approvals/kpis/x.json starts with a denied prefix; it must never be
  // rescued by also containing an allowed prefix elsewhere in the string.
  assert.throws(() => assertAllowedPath("approvals/kpis/x.json"), PathNotAllowedError);
});

test("exact allowlisted files pass", () => {
  for (const file of ALLOWED) {
    assert.equal(assertAllowedPath(file), file);
  }
});

test("allowlisted prefixes pass for files under them", () => {
  for (const prefix of ALLOWED_PREFIXES) {
    const path = `${prefix}example.json`;
    assert.equal(assertAllowedPath(path), path);
  }
});

test("bare prefix with nothing after it is rejected", () => {
  for (const prefix of ALLOWED_PREFIXES) {
    assert.throws(() => assertAllowedPath(prefix), PathNotAllowedError);
  }
});

test("unlisted files are rejected", () => {
  assert.throws(() => assertAllowedPath("secrets.json"), PathNotAllowedError);
  assert.throws(() => assertAllowedPath("kpis-fake.json"), PathNotAllowedError);
});

test("path traversal is rejected before any allow check", () => {
  assert.throws(() => assertAllowedPath("kpis/../approvals/x.json"), PathNotAllowedError);
  assert.throws(() => assertAllowedPath("../forge-state.json"), PathNotAllowedError);
  assert.throws(() => assertAllowedPath("/etc/passwd"), PathNotAllowedError);
  assert.throws(() => assertAllowedPath("C:\\Windows\\system.ini"), PathNotAllowedError);
  assert.throws(() => assertAllowedPath("kpis/%2e%2e/approvals/x.json"), PathNotAllowedError);
  assert.throws(() => assertAllowedPath("kpis\\..\\approvals\\x.json"), PathNotAllowedError);
});

test("empty path is rejected", () => {
  assert.throws(() => assertAllowedPath(""), PathNotAllowedError);
});
