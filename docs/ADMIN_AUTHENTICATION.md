# Cosmetic House admin authentication

The admin dashboard uses a server-issued bearer session rather than sending the shared Admin PIN with every dashboard request.

## Current flow

1. Configure a strong, private `ADMIN_PIN` in the Node service environment. Never put it in browser code or commit a real value.
2. The dashboard sends the PIN once to `POST /api/admin/login` over HTTPS.
3. The server applies a per-IP login limit and compares the PIN using a timing-safe comparison.
4. A successful login receives a cryptographically random bearer token with an eight-hour absolute expiry.
5. Protected admin endpoints accept the bearer token. The dashboard keeps it in tab-scoped `sessionStorage`, not persistent `localStorage`.
6. Log out through the dashboard to revoke the server-side token immediately. Expired sessions are rejected and pruned.

Restarting the Node service clears active in-memory admin sessions, so administrators must sign in again.

## Important limitations

- The current login credential is still the single configured `ADMIN_PIN`, mapped to the `owner` role. This change does not yet provision individual staff accounts or enforce manager/staff permissions.
- The SQLite `staff_accounts` schema is only a foundation; it is not yet connected to this login flow.
- Sessions are held in process memory. If the service is scaled to multiple instances, use a shared session store or signed, centrally managed sessions before doing so.
- Use HTTPS, restrict access to the admin URL, rotate the PIN if it is shared or exposed, and keep secrets in the hosting provider's environment settings.
- This work is in draft PR #6. It is not active on the live website until reviewed, merged, and deployed.

## Endpoints

- `POST /api/admin/login` — accepts `{ "pin": "..." }`, returns a short-lived token.
- `POST /api/admin/logout` — revokes the bearer token.
- Admin order, customer, and visit routes require `Authorization: Bearer <token>`.
