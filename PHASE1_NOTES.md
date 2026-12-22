# Phase 1 operational notes

## Legacy migration / backfill

Dry run (read-only, always start here):

```bash
npm run migrate:legacy
```

Apply (requires BOTH the flag and the explicit opt-in for the target database):

```bash
ALLOW_MIGRATION=1 npm run migrate:legacy -- --apply
```

The script:

- reads raw `slots` / `appointments` documents through the MongoDB driver (no
  Mongoose model side effects);
- writes only `$set` of deterministically derivable fields, one document at a time;
- never drops collections, deletes documents, creates indexes, or drops indexes;
- reports documents that cannot be migrated safely instead of guessing;
- re-plans after applying to prove a second run would do nothing (idempotency);
- prints an index compatibility report (report only).

Ambiguous/nonexistent legacy DST local times are reported, never resolved to an
arbitrary offset. Missing `currency`, `reservationToken`, or lifecycle `status`
on legacy appointments require manual review.

## Index conflict: legacy `slotId_1` vs. partial unique index

`Appointment` currently declares a **partial unique** index on `{ slotId: 1 }`
filtered to active statuses (`PENDING_PAYMENT`, `CONFIRMED`, `COMPLETED`). Older
databases may already have a **plain unique** index named `slotId_1` with the
same key pattern. MongoDB does not allow two indexes with the same key pattern
and different options, so the model's partial index cannot be built until the
legacy one is removed.

Do **not** drop it automatically. Safe manual sequence:

1. Run the dry run and read the index report.
2. Verify there are no duplicate active appointments per `slotId`
   (aggregation on `status` in the active set).
3. Take a backup.
4. With explicit approval, drop only the legacy `slotId_1` index:
   `db.appointments.dropIndex("slotId_1")`.
5. Restart the app (or call `Appointment.syncIndexes()`) so the partial unique
   index is created.
6. Re-run the dry run to confirm the report shows no conflict.

## Google OAuth

Google OAuth is **not implemented**. `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
and `GOOGLE_CALLBACK_URL` appear in some local `.env` files but no server code
reads them. No OAuth endpoints exist. They are listed in `.env.example` only as
reserved/not-implemented placeholders.

## `COOKIE_SECRET`

Not used. Refresh cookies carry a JWT; the corresponding server-side
`RefreshSession` stores a SHA-256 hash of that token. No cookie signing is in
place. The variable is now optional and documented as legacy/reserved so old
`.env` files keep working.

## Payment integration prerequisites (not implemented here)

No payment provider is integrated and no appointment is ever marked PAID by
this code. Before adding one:

- Transition `status` and `paymentStatus` in a **single guarded update** from
  `{ status: "PENDING_PAYMENT", paymentStatus: "UNPAID" }` to
  `{ status: "CONFIRMED", paymentStatus: "PAID" }`. Cancellation and cleanup
  already refuse to touch anything outside `UNPAID`/`FAILED`.
- Consider adding a numeric `lifecycleVersion` field and including it in every
  state-transition filter (CAS). This removes the remaining TOCTOU window where
  a cancel/cleanup re-check happens just before a payment transition.
- For a single-database atomic guarantee across lock + slot writes, use a
  MongoDB transaction (requires a replica set / Atlas). The current fencing
  implementation is transaction-free but prevents stale owners from writing
  by validating ownership immediately before and after each write.
