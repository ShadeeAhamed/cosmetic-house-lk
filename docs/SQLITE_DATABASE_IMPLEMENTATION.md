# Cosmetic House LK local database plan

## Decision

Use SQLite on the existing Node.js backend. Do not require Supabase or any paid database service.

## Current repository findings (checked on feat/cosmetic-house-premium-upgrade)

- Backend entry point: `whatsapp-bot-server.mjs`.
- Current persistence: JSON files configured through `ORDERS_FILE`, `USERS_FILE`, `VISITS_FILE`, `CARTS_FILE`, and `WISHLIST_FILE`.
- Optional Supabase persistence exists and is enabled only when both `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are present.
- Existing Shopify order webhook: `POST /webhooks/shopify/orders`; validates HMAC, ignores unsupported topics, deduplicates Shopify event IDs, reconciles orders by the Cosmetic House cart reference or Shopify order ID.
- Admin authentication: the owner can bootstrap/recover access with `ADMIN_PIN`; managers and staff sign in with individual usernames and passwords. Admin sessions are opaque, expire after eight hours, and are revoked when the linked staff account is disabled or its password/role changes.
- Existing admin UI: `admin.html` + `admin.js`. Invoice action currently opens a printable browser document; it is not a persisted PDF invoice.
- Manual orders currently use `POST /api/orders` with source `manual`.

## SQLite data model

The migration should create these tables with foreign keys enabled:

1. `customers`: normalized phone/email, name, address fields, timestamps.
2. `products`: stable slug/SKU, name, brand, category, selling price, stock quantity, active flag.
3. `orders`: unique Cosmetic House order ID, optional unique Shopify order ID, customer FK, source, status, payment details, subtotal, delivery, discount, total, notes, tracking, timestamps, raw JSON payload for lossless compatibility.
4. `order_items`: order FK, optional product FK, product snapshot/name, quantity, unit price, line total.
5. `payments`: order FK, provider/method, amount, status, provider reference, timestamps; never store card PAN/CVV.
6. `invoices`: order FK, unique invoice number, file path, generated/updated timestamps.
7. `staff_accounts`: username/email, password hash, role, active flag, timestamps. Never store plaintext passwords.
8. `order_status_history`: order FK, previous/new status, actor, note, timestamp.
9. `stock_movements`: product FK, movement type, quantity delta, reference, actor, timestamp.
10. `audit_logs`: actor, action, entity type/id, minimal change summary, timestamp.

## Safety and migration requirements

- Preserve existing JSON files as immutable backups before import.
- Import products and orders into their normalized tables, and preserve users, visits, carts and wishlist rows in `legacy_records`, all in a single transaction.
- Make imports idempotent and test the row counts for every source before any runtime cutover.
- Keep current Shopify webhook HMAC verification and event-id idempotency.
- Keep existing customer sessions and checkout behaviour working during the staged rollout.
- Keep totals calculated and validated by the server.
- Do not silently trust manual order totals from the browser.
- Staff roles must be enforced server-side; owner-only actions include staff management and destructive configuration.
- Do not put secrets in repository files or frontend code.
- SQLite database, WAL/SHM files, backups and generated invoices must be excluded from Git.
- Use a persistent server disk; do not store SQLite on ephemeral serverless filesystem.
- Do not activate SQLite or change runtime persistence until the migration/import and rollback tests pass.
- Do not merge PR #6 or deploy to production without explicit owner approval.

## Recommended staged implementation

1. Use Node's built-in `node:sqlite` on Node.js 22.13 or newer for the migration tooling; no paid service or external SQLite package is required. Keep the existing live backend runtime unchanged until its host version is verified.
2. Add `scripts/database/schema.sql` and `scripts/database/sqlite-store.mjs`.
3. Add `scripts/database/migrate-json-to-sqlite.mjs` with backup, dry-run, transaction and idempotency.
4. Add automated tests for schema, foreign keys, idempotent import, Shopify order reconciliation, manual order creation, and totals.
5. Runtime adapter is now implemented in `scripts/database/sqlite-store.mjs` and can be enabled through `SQLITE_DATABASE_FILE`. The backend keeps JSON as its default and keeps Supabase as the higher-priority configured store.
6. Add role-based admin authentication and searchable admin features.
7. Add proper branded PDF invoice generation and secure file delivery.
8. Test with a copy of production data before any live migration.

## Runtime activation safeguards

- Leave `SQLITE_DATABASE_FILE` unset to retain the current JSON/Supabase behaviour.
- To test SQLite, first back up the JSON files and run `npm run db:dry-run`, then `npm run db:migrate` against the same data and target database path.
- Set `SQLITE_DATABASE_FILE` only after the migration output and row counts have been checked. The backend requires Node.js 22.13 or newer when SQLite mode is enabled.
- On startup, the backend refuses to use an empty SQLite collection when its corresponding JSON file still contains records. This prevents an accidental blank database from masking existing orders or customer data.
- The SQLite database must live on a persistent disk. Do not enable this setting on an ephemeral serverless filesystem.
- If Supabase credentials are configured, Supabase remains the active persistence provider and takes precedence over SQLite.

## Current status

Schema, migration tooling, runtime adapter, and regression tests are implemented. Orders are stored in normalized order/customer/item tables while retaining the original JSON payload; status transitions are written to `order_status_history` and corresponding audit events to `audit_logs`. Users, visits, carts and wishlist records are preserved losslessly in `legacy_records`. The backend supports opt-in SQLite with JSON as the default fallback and startup safeguards. Individual staff authentication and server-enforced owner/manager/staff permissions are implemented in this draft branch. Persistent PDF invoice records are implemented. Production database activation, hosting Node/disk verification, deployment and live account provisioning remain pending. No production database file, production data, staff account or live service has been changed.

## Persistent invoice delivery

The admin dashboard invoice action now creates a server-generated PDF and downloads it through authenticated API routes. The PDF generator uses Node.js built-ins only; no paid service or PDF package is required.

- `POST /api/admin/invoices` accepts `{ "orderId": "..." }`, requires an admin bearer session, and creates at most one invoice per order. Repeated requests return the existing invoice record.
- `GET /api/admin/invoices` lists invoice metadata for the authenticated admin.
- `GET /api/admin/invoices/:id/pdf` returns the PDF as an attachment and requires an admin bearer session.
- Invoice number uniqueness is enforced in SQLite by the existing unique constraint and in JSON mode by a duplicate check.
- SQLite invoice metadata is stored in the `invoices` table. JSON and Supabase deployments use `INVOICES_FILE` (default `data/invoices.json`) as the invoice manifest until a compatible Supabase invoice table adapter is added. PDF file bytes are stored on the backend disk.
- PDF files are stored under `INVOICES_DIRECTORY` (default `data/invoices`). This directory must be private and on a durable persistent volume. Back it up together with the database/metadata. Do not use an ephemeral serverless filesystem.
- Files are named only from server-generated random IDs. Download routes accept record IDs, never client-supplied paths. The PDF response is private/no-store and marked as an attachment.
- Deployments that use Supabase or JSON must preserve the invoice directory between restarts. SQLite mode also needs its persistent SQLite file and invoice directory. A missing PDF file does not cause the server to regenerate or overwrite it silently; the admin is told the file is unavailable.

The PDF uses a clean black/white layout and the existing magenta accent. It does not embed the logo artwork; only the approved brand text treatment is used so the mark is not redrawn.

### Activation checklist

1. Back up the active order store and confirm the server has a private durable volume.
2. Set `INVOICES_DIRECTORY` to a directory on that durable volume (and `INVOICES_FILE` when using JSON metadata).
3. For JSON/Supabase deployments, keep the invoice manifest file and PDF directory on private persistent storage; no Supabase invoice table is required by the current adapter.
4. Deploy only after reviewing this draft PR and confirming the Node backend and persistent volume configuration.
5. Test an existing non-production order, then verify create, repeat-create (same invoice number), listing, authenticated download, unauthorized 401, and restart persistence.
6. Do not turn on SQLite or move existing production records as part of invoice activation. Database cutover remains a separate, explicitly approved operation.



## Individual admin accounts and permissions

The admin service now supports three roles. The owner continues to use the existing server-side `ADMIN_PIN` as the bootstrap/recovery login. Managers and staff have separate username/password accounts.

- `POST /api/admin/login`: owner PIN login when `pin` is supplied, or staff login using `username` and `password`.
- `GET /api/admin/session`: validates the bearer session and returns the signed-in role.
- `POST /api/admin/logout`: revokes the current session.
- `GET /api/admin/staff`, `POST /api/admin/staff`, and `PUT /api/admin/staff/:id`: owner-only staff account list, creation and update/deactivation.
- Passwords are hashed with Node.js scrypt (random per-password salt); the API never returns password hashes. New staff passwords must be 12-256 characters.
- Staff accounts are stored in the SQLite `staff_accounts` table when SQLite runtime mode is active. JSON and Supabase-backed deployments use `STAFF_ACCOUNTS_FILE` (default `data/staff-accounts.json`) with restrictive file permissions. Keep this file on private durable storage, back it up securely, and never commit it.
- Staff sessions are linked to account ID, role and current password hash. Disabling an account or changing its role/password invalidates its existing sessions on the next request.

Role permissions are enforced by backend route guards, not just by hiding dashboard controls:

| Capability | Owner | Manager | Staff |
|---|---:|---:|---:|
| View and process orders | Yes | Yes | Yes |
| Create manual orders | Yes | Yes | Yes |
| Update order status and tracking | Yes | Yes | Yes |
| Edit internal order notes | Yes | Yes | No |
| View/download/create invoices | Yes | Yes | No |
| View customer account records | Yes | No | No |
| View website visit analytics | Yes | No | No |
| Create/deactivate staff accounts | Yes | No | No |
| Manage sensitive settings | Owner-only | No | No |

Staff order responses omit customer email, location links and internal order notes. Name, phone and delivery details remain visible because they are needed to process and fulfil orders. Manager access to order and invoice records is broader than staff access. There is no public staff self-registration endpoint; owner provisioning is required.

For non-SQLite deployments, set `STAFF_ACCOUNTS_FILE` to a path on a private persistent volume. The default local `data/` path is not sufficient on hosts with ephemeral filesystems. Before live use, verify backups, TLS, server-side secrets, session expiry, role restrictions, staff account creation/deactivation, password rotation, unauthorized 401/403 responses and restart persistence in a non-production environment. Owner PIN rotation remains a separate hosting-secret change. This draft does not create live accounts or deploy changes.
