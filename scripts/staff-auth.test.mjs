import test from "node:test";
import assert from "node:assert/strict";
import {
  adminRoleCan, hashStaffPassword, normalizeStaffUsername, publicStaffAccount,
  validateStaffRole, verifyStaffPassword,
} from "./staff-auth.mjs";

test("normalizes usernames and rejects unsafe or ambiguous values", () => {
  assert.equal(normalizeStaffUsername("  Jane.Manager "), "jane.manager");
  assert.throws(() => normalizeStaffUsername("ab"));
  assert.throws(() => normalizeStaffUsername("admin user"));
});

test("only manager and staff can be created through staff management", () => {
  assert.equal(validateStaffRole("MANAGER"), "manager");
  assert.equal(validateStaffRole("staff"), "staff");
  assert.throws(() => validateStaffRole("owner"));
  assert.throws(() => validateStaffRole("superuser"));
});

test("hashes passwords with unique salts and verifies without storing plaintext", async () => {
  const password = "VeryStrong-Staff-Password-2026!";
  const first = await hashStaffPassword(password);
  const second = await hashStaffPassword(password);
  assert.notEqual(first, second);
  assert.match(first, /^scrypt\$16384\$8\$1\$/);
  assert.equal(await verifyStaffPassword(password, first), true);
  assert.equal(await verifyStaffPassword("wrong-password", first), false);
  assert.equal(await verifyStaffPassword(password, "plaintext"), false);
  await assert.rejects(hashStaffPassword("short"), /Password must be between 12 and 256 characters/);
});

test("enforces a distinct least-privilege role matrix", () => {
  assert.equal(adminRoleCan("owner", "staff:manage"), true);
  assert.equal(adminRoleCan("manager", "invoices:create"), true);
  assert.equal(adminRoleCan("manager", "staff:manage"), false);
  assert.equal(adminRoleCan("staff", "orders:update"), true);
  assert.equal(adminRoleCan("staff", "invoices:read"), false);
  assert.equal(adminRoleCan("staff", "customers:read"), false);
});

test("public staff serializer never returns password hashes", () => {
  const account = publicStaffAccount({id:1,username:"worker",email:"x@y.com",role:"staff",active:1,password_hash:"secret"});
  assert.equal(account.username,"worker");
  assert.equal("password_hash" in account,false);
});
