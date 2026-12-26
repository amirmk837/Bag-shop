# Admin notification transactional outbox

## Purpose

Admin order and payment notifications must not depend on the HTTP request process remaining alive after a business transaction commits. The outbox records the event in PostgreSQL and a background worker delivers it to active administrators.

## Delivery model

- **Transactional events:** call `enqueueAdminNotification(tx, event)` using the exact Prisma transaction that changes the order, payment, receipt, stock, or shipping state. A rollback removes both the business change and the event.
- **External provider outcomes:** when the outcome is known only after a network request (for example a Zarinpal timeout or callback verification response), call `enqueueAdminNotificationSafely(event)`. It uses an idempotent upsert into the outbox.
- **Dispatch:** the backend worker polls every 2 seconds and claims at most 25 events per batch by default. Batch size is bounded to 1–100.
- **Concurrency:** PostgreSQL `FOR UPDATE SKIP LOCKED` prevents two workers from claiming the same unlocked row. A five-minute lease allows abandoned claims to be recovered after a process crash.
- **Fan-out:** each event is inserted for active `ADMIN` and `ADMIN_STAFF` users. Eligible recipient rows are locked with `FOR SHARE` inside the fan-out transaction so a concurrent admin deletion/deactivation cannot race the notification foreign key insert. The unique (`eventKey`, `recipientAdminId`) constraint makes replay idempotent.
- **Permission scope:** `ADMIN` can see all events. Staff with `VIEW_ORDERS` see `ORDER`; `RECONCILE_PAYMENTS` sees payment event types; `MANAGE_SUPPORT` sees only `SUPPORT`. Listing, unread counts, single-read, and mark-all operations use the same scope so one staff group cannot read or clear another domain's notifications.
- **Retry:** failures release the lease and schedule exponential retry (1 second, 2 seconds, 4 seconds, etc.), capped at one hour. Failed rows remain in the outbox; there is no silent poison-message deletion.
- **Diagnostics:** batch counts are logged without customer payloads. Persisted errors contain only a bounded error name/code, not arbitrary provider or database messages.

The delivery guarantee is **at-least-once processing with idempotent recipient fan-out**, not exactly-once execution. A crash after fan-out but before setting `deliveredAt` can cause a replay, but the unique recipient/event constraint prevents a duplicate notification row.

## Current event coverage

- Customer order creation (including Zarinpal and bank-transfer orders).
- Zarinpal payment request transitions: `REQUESTING`, `REQUESTED`, ambiguous request outcomes, callback-not-OK, verification exceptions/unconfirmed responses, and verified `PAID`.
- Bank-transfer receipt submission, approval, rejection, and no-receipt expiry.
- Admin order status changes, shipping updates, and safe expiry of an unsent payment.
- New customer support tickets and follow-up customer messages. Notification payloads intentionally omit customer message bodies.

## Operations

Run the disposable PostgreSQL validation workflow from the pull request's Checks tab. It validates/generates Prisma, applies all migrations to a fresh PostgreSQL 16 database, runs unit tests, then runs the full integration/concurrency suite.

The worker starts with the backend process. If it is stopped, business transactions continue to enqueue events; delivery resumes when a backend worker starts again. Do not manually delete undelivered rows or edit lease columns during normal operation.

No automatic retention cleanup is currently enabled. Delivered and failed rows are retained for audit/recovery until a separately reviewed retention policy is introduced.

## Safety and rollout

- The migration is additive and creates only the outbox table and its indexes/check constraint.
- Deploy the migration before starting code that writes to the outbox.
- Do not use `prisma db push`, reset, or destructive schema operations.
- Validate on Staging before Production. This draft has not changed either environment.
