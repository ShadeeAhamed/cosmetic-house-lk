import test from "node:test";
import assert from "node:assert/strict";
import { createAdminSessionManager } from "./admin-auth.mjs";

test("issues opaque admin sessions with a bounded expiry", () => {
  let now = 1_000;
  const manager = createAdminSessionManager({ ttlMs: 5_000, now: () => now, createToken: () => "opaque-token" });
  const issued = manager.issue({ username: "owner", role: "owner" });
  assert.equal(issued.token, "opaque-token");
  assert.equal(issued.expiresAt, 6_000);
  assert.deepEqual(manager.get(issued.token), {
    username: "owner", role: "owner", createdAt: 1_000, expiresAt: 6_000,
  });
  now = 6_000;
  assert.equal(manager.get(issued.token), null);
  assert.equal(manager.size, 0);
});

test("revokes a session immediately and rejects unknown tokens", () => {
  const manager = createAdminSessionManager({ createToken: () => "session-1" });
  manager.issue();
  assert.equal(manager.get("session-1")?.role, "owner");
  assert.equal(manager.revoke("session-1"), true);
  assert.equal(manager.get("session-1"), null);
  assert.equal(manager.get("unknown"), null);
});
