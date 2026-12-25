# Cosmetic House admin authentication

The admin dashboard uses individual, server-issued bearer sessions with server-side role enforcement. The owner retains the private `ADMIN_PIN` as the bootstrap/recovery login. Managers and staff use separate username/password accounts created by the owner.

## Login and sessions

1. Configure a strong, private `ADMIN_PIN` in the Node service environment. Never put it in browser code or commit a real value.
2. The owner sends the PIN once to `POST /api/admin/login`. Managers and staff send their username and password to the same endpoint.
3. Login is rate limited per IP. Staff passwords are hashed with Node.js scrypt and a random per-account salt; plaintext passwords are never stored.
4. A successful login receives a cryptographically random bearer token with an eight-hour absolute expiry.
5. The dashboard keeps the token in tab-scoped `sessionStorage`, not persistent `localStorage`.
6. `GET /api/admin/session` restores the current role after a page reload. Log out through the dashboard to revoke the token.
7. Staff sessions are bound to account ID, role and current password hash. Deactivated accounts, role changes and password changes invalidate their existing sessions on the next request.

Restarting the Node service clears active in-memory admin sessions, so administrators must sign in again. Multi-instance hosting requires a shared session store before scaling.

## Roles and restrictions

- **Owner:** full admin access; can list, create, update, reset passwords and deactivate manager/staff accounts. Owner account provisioning remains through the server-side PIN.
- **Manager:** can view and process orders, create manual orders, update operational order fields and view/create/download invoices. Cannot access customer-account or visit analytics and cannot manage staff or sensitive settings.
- **Staff:** can view operational orders, create manual orders and update order status/tracking. Staff order responses omit customer email, location links and internal notes. Staff cannot view or create invoices, customer-account records, visit analytics, staff accounts or sensitive settings.

These rules are enforced by backend route guards. The dashboard additionally hides controls that the current role cannot use; UI hiding is not the security boundary.

## Account storage

- With SQLite runtime mode, accounts are stored in the `staff_accounts` table.
- With JSON or Supabase-backed orders, accounts use `STAFF_ACCOUNTS_FILE` (default `data/staff-accounts.json`).
- Store that file on a private persistent volume, back it up securely, and never commit it. `.gitignore` excludes the default file.
- Set `STAFF_ACCOUNTS_FILE` to a durable path when the host filesystem is ephemeral.

New staff passwords must be 12-256 characters. Owner provisioning is required; there is no public staff self-registration endpoint.

## Endpoints

- `POST /api/admin/login` — accepts either `{ "pin": "..." }` for the owner or `{ "username": "...", "password": "..." }` for managers/staff.
- `GET /api/admin/session` — returns the validated signed-in role.
- `POST /api/admin/logout` — revokes the bearer token.
- `GET /api/admin/staff` — owner-only list of accounts.
- `POST /api/admin/staff` — owner-only account creation (manager or staff only).
- `PUT /api/admin/staff/:id` — owner-only role/email/password update or deactivation.
- Order, invoice, customer and analytics routes apply the role restrictions described above.

Use HTTPS, restrict access to the admin URL, rotate the owner PIN if shared or exposed, and keep secrets in the hosting provider's environment settings. This work remains in draft PR #6 until reviewed; no live accounts are provisioned and no production deployment is authorised.
