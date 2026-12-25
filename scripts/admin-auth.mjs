import crypto from "node:crypto";

export function createAdminSessionManager({
  ttlMs = 8 * 60 * 60 * 1000,
  now = () => Date.now(),
  createToken = () => crypto.randomBytes(32).toString("hex"),
} = {}) {
  const sessions = new Map();

  return {
    issue({ username = "owner", role = "owner", accountId = null, credentialHash = "" } = {}) {
      const issuedAt = now();
      for (const [existingToken, existingSession] of sessions) {
        if (existingSession.expiresAt <= issuedAt) sessions.delete(existingToken);
      }
      const token = createToken();
      const session = {
        username: String(username).slice(0, 80),
        role: String(role).slice(0, 24),
        createdAt: issuedAt,
        expiresAt: issuedAt + ttlMs,
        ...(accountId !== null ? { accountId: String(accountId) } : {}),
        ...(credentialHash ? { credentialHash: String(credentialHash) } : {}),
      };
      sessions.set(token, session);
      return { token, ...session };
    },
    get(token) {
      const key = String(token || "");
      if (!key) return null;
      const session = sessions.get(key);
      if (!session) return null;
      if (session.expiresAt <= now()) {
        sessions.delete(key);
        return null;
      }
      return { ...session };
    },
    revoke(token) {
      return sessions.delete(String(token || ""));
    },
    get size() {
      return sessions.size;
    },
  };
}
