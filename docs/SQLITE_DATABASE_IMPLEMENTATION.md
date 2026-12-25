# Cosmetic House LK local database plan

## Decision

Use SQLite on the existing Node.js backend. Do not require Supabase or any paid database service.

## Current repository findings (checked on feat/cosmetic-house-premium-upgrade)

- Backend entry point: `whatsapp-bot-server.mjs`.
- Current persistence: JSON files configured through `ORDERS_FILE`, `USERS_FILE`, `VISITS_FILE`, `CARTS_FILE`, and `WISHLIST_FILE`.
- Optional Supabase persistence exists and is enabled only when both `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are present.
- Existing Shopify order webhook: `POST /webhooks/shopify/orders`; validates HMAC, ignores unsupported topics, deduplicates Shopify event IDs, reconciles orders by the Cosmetic House cart reference or Shopify order ID.
- Existing admin endpoints: `GET /api/orders`, `PUT /api/orders/:id`, `GET /api/users`, and `GET /api/visits`; these currently use a shared `ADMIN_PIN`.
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

Schema, migration tooling, runtime adapter, and regression tests are implemented. Orders are stored in normalized order/customer/item tables while retaining the original JSON payload; status transitions are written to `order_status_history` and corresponding audit events to `audit_logs`. Users, visits, carts and wishlist records are preserved losslessly in `legacy_records`. The backend supports opt-in SQLite with JSON as the default fallback and startup safeguards. Production database activation, staff roles, persistent PDF invoice records, hosting Node/disk verification, and deployment remain pending. No production database file, production data or live service has been changed.
