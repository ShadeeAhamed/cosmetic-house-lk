import crypto from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(crypto.scrypt);
const PARAMS = Object.freeze({ N: 16384, r: 8, p: 1, keyLength: 64, maxmem: 64 * 1024 * 1024 });
const ROLES = new Set(["owner", "manager", "staff"]);

export function normalizeStaffUsername(value) {
  const username = String(value ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
    throw new Error("Username must be 3-32 characters and use letters, numbers, dots, underscores or hyphens.");
  }
  return username;
}

export function validateStaffRole(role) {
  const value = String(role ?? "").trim().toLowerCase();
  if (!ROLES.has(value) || value === "owner") {
    throw new Error("Only manager or staff accounts can be created here.");
  }
  return value;
}

export function validateStaffPassword(password) {
  const value = String(password ?? "");
  if (value.length < 12 || value.length > 256) {
    throw new Error("Password must be between 12 and 256 characters.");
  }
  return value;
}

export async function hashStaffPassword(password) {
  const value = validateStaffPassword(password);
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(value, salt, PARAMS.keyLength, {
    N: PARAMS.N, r: PARAMS.r, p: PARAMS.p, maxmem: PARAMS.maxmem,
  });
  return `scrypt$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$${salt.toString("hex")}$${Buffer.from(derived).toString("hex")}`;
}

export async function verifyStaffPassword(password, encoded) {
  try {
    const [scheme, n, r, p, saltHex, hashHex, extra] = String(encoded ?? "").split("$");
    if (scheme !== "scrypt" || extra !== undefined || !/^([0-9a-f]{32})$/i.test(saltHex)
      || !/^[0-9a-f]{128}$/i.test(hashHex) || Number(n) !== PARAMS.N
      || Number(r) !== PARAMS.r || Number(p) !== PARAMS.p) return false;
    const candidate = Buffer.from(await scrypt(String(password ?? ""), Buffer.from(saltHex, "hex"), 64, {
      N: PARAMS.N, r: PARAMS.r, p: PARAMS.p, maxmem: PARAMS.maxmem,
    }));
    const expected = Buffer.from(hashHex, "hex");
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  } catch {
    return false;
  }
}

export function adminRoleCan(role, action) {
  const permissions = {
    owner: new Set(["orders:read", "orders:create", "orders:update", "customers:read", "analytics:read", "invoices:read", "invoices:create", "staff:manage", "settings:manage"]),
    manager: new Set(["orders:read", "orders:create", "orders:update", "invoices:read", "invoices:create"]),
    staff: new Set(["orders:read", "orders:create", "orders:update"]),
  };
  return permissions[String(role ?? "")]?.has(action) ?? false;
}

export function publicStaffAccount(account) {
  return {
    id: String(account.id),
    username: String(account.username),
    email: String(account.email || ""),
    role: String(account.role),
    active: Boolean(account.active),
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
    lastLoginAt: account.lastLoginAt || "",
  };
}
