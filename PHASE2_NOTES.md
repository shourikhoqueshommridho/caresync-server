# CareSync Backend — Phase 2 Operational Notes

This document reflects the **actual implemented state** of `caresync-server/` after the Phase 2 continuation.

## 1. Completed Modules

- **Department Management** — Public listing and slug detail; admin list, create, update, and soft deactivation (`isActive: false`) with unique `slug` and `normalizedName` indexes.
- **Doctor / Operator Directory** — Public search/filtering across approved, active `OPERATOR` accounts by `search`, `department` (slug or ObjectId), `location`, `condition`, `minFeeMinorUnits`, `maxFeeMinorUnits`, `sort`, and server-side pagination.
- **Operator Analytics (Technical Challenge C1)** — `GET /api/analytics/operator` using real MongoDB aggregation (`$match`, `$group`, `$sort`, `$project`) across:
  - `Payment` (only `status: "PAID"` with `verifiedAt` date, separated by currency — never summed across currencies).
  - `Appointment` (monthly volume grouped by `%Y-%m`).
  - `Review` (only `moderationStatus: "APPROVED"` ratings).
- **Rating & Review** — Patient creation for owned `COMPLETED` appointments only (unique index on `appointmentId`), public listing of `APPROVED` reviews via privacy DTO `toPublicReview`, and admin moderation (`PATCH /api/admin/reviews/:id/moderate`).
- **Self-Service Profile APIs** — `GET /api/profile/me` and `PATCH /api/profile/me` using a strict field allowlist (`name`, `phone`, `bio`, `location`, `avatarUrl`, `departmentId`, `specialties`, `consultationFeeMinorUnits`, `consultationCurrency`). Role, `isActive`, `operatorApprovalStatus`, `email`, and `password` cannot be modified.
- **Operator Slot CRUD** — Create (`POST /api/slots`), operator listing (`GET /api/slots/operator`), public available listing (`GET /api/slots`), safe update (`PATCH /api/slots/:id`), and safe deactivation (`DELETE /api/slots/:id` -> `BLOCKED`). Protected by `ScheduleLock` fencing, timezone validation, overlap checks, and reservation protection (`RESERVED`/`BOOKED` slots cannot be modified).
- **Admin User & Operator Management** — Operator listing/approve/reject (preserved from Phase 1), admin user listing, status updates, role changes, operator detail view, and `AdminAuditLog` recording. Fixed last-admin lockout bug in `src/services/adminUserService.ts` (extracted pure `evaluateAdminLockout` in `src/utils/adminSafety.ts`) and fixed `adminService.ts` to record the real `previousStatus` in audit logs.
- **Payment Foundation (Provider-Neutral)** — `src/models/Payment.ts`, `src/types/payment.ts`, `src/utils/paymentLifecycle.ts`, and `src/services/paymentService.ts` providing idempotent payment initiation (prices derived strictly from `Appointment`), internal verified-evidence transition helper (`applyVerifiedPaymentEvidence`), failure recording (`recordFailedPayment`), and safe patient history retrieval (`listPatientPayments`). **No live payment gateway credentials or webhook routes are configured yet.**

## 2. Incomplete / Deferred Modules

- **Live Payment Provider Integration (Stripe / SSLCommerz):** Credentials, checkout session creation, and signature-verified webhook/IPN HTTP routes are **not** implemented. No browser-redirect callback or fake payment success route exists.
- **Google OAuth:** Not implemented.
- **AI Health Assistant Backend:** Not implemented.

## 3. API Endpoint Inventory

| Method | Endpoint | Auth / Role | Status |
|---|---|---|---|
| `GET` | `/api/health` | Public | Implemented |
| `POST` | `/api/auth/register` | Public | Implemented |
| `POST` | `/api/auth/login` | Public | Implemented |
| `POST` | `/api/auth/refresh` | Refresh cookie | Implemented |
| `POST` | `/api/auth/logout` | Refresh cookie | Implemented |
| `GET` | `/api/auth/me` | Authenticated | Implemented |
| `GET` | `/api/departments` | Public | Implemented |
| `GET` | `/api/departments/:slug` | Public | Implemented |
| `GET` | `/api/doctors` | Public | Implemented |
| `GET` | `/api/doctors/:id` | Public | Implemented |
| `GET` | `/api/doctors/:id/reviews` | Public (`APPROVED` only) | Implemented |
| `POST` | `/api/reviews` | `PATIENT` | Implemented |
| `GET` | `/api/profile/me` | Authenticated | Implemented |
| `PATCH` | `/api/profile/me` | Authenticated | Implemented |
| `GET` | `/api/slots` | Public (`AVAILABLE`, future) | Implemented |
| `GET` | `/api/slots/operator` | Approved `OPERATOR` | Implemented |
| `POST` | `/api/slots` | Approved `OPERATOR` | Implemented |
| `PATCH` | `/api/slots/:id` | Approved `OPERATOR` (owner) | Implemented |
| `DELETE` | `/api/slots/:id` | Approved `OPERATOR` (owner, soft `BLOCKED`) | Implemented |
| `POST` | `/api/appointments` | `PATIENT` | Implemented |
| `GET` | `/api/appointments/my` | `PATIENT` | Implemented |
| `GET` | `/api/appointments/operator` | Approved `OPERATOR` | Implemented |
| `GET` | `/api/appointments/:appointmentId` | Owner / `ADMIN` | Implemented |
| `PATCH` | `/api/appointments/:appointmentId/cancel` | `PATIENT` (owner, `PENDING_PAYMENT`) | Implemented |
| `GET` | `/api/analytics/operator` | Approved `OPERATOR` | Implemented |
| `GET` | `/api/admin/operators` | `ADMIN` | Implemented |
| `GET` | `/api/admin/operators/:id` | `ADMIN` | Implemented |
| `PATCH` | `/api/admin/operators/:operatorId/approve` | `ADMIN` | Implemented |
| `PATCH` | `/api/admin/operators/:operatorId/reject` | `ADMIN` | Implemented |
| `GET` | `/api/admin/departments` | `ADMIN` | Implemented |
| `POST` | `/api/admin/departments` | `ADMIN` | Implemented |
| `PATCH` | `/api/admin/departments/:id` | `ADMIN` | Implemented |
| `DELETE` | `/api/admin/departments/:id` | `ADMIN` (soft deactivate) | Implemented |
| `GET` | `/api/admin/users` | `ADMIN` | Implemented |
| `PATCH` | `/api/admin/users/:id/status` | `ADMIN` | Implemented |
| `PATCH` | `/api/admin/users/:id/role` | `ADMIN` | Implemented |
| `PATCH` | `/api/admin/reviews/:id/moderate` | `ADMIN` | Implemented |

## 4. Database Models & Key Indexes

- **`User`**: unique `email`; doctor directory compound indexes on `{ role, operatorApprovalStatus, isActive, name | consultationFeeMinorUnits | departmentId }`.
- **`RefreshSession`**: hashed token storage, `familyId`, TTL expiry index.
- **`Department`**: unique `slug`, unique `normalizedName`, `{ isActive, name }`.
- **`Slot`**: unique `{ operatorId, date, startTime, endTime }`, `{ operatorId, date, status }`, `{ status, reservationExpiresAt }`.
- **`SlotScheduleLock`**: unique `{ operatorId, date }`.
- **`Appointment`**: partial unique `{ slotId }` for active statuses (`PENDING_PAYMENT`, `CONFIRMED`, `COMPLETED`), `{ status, reservationExpiresAt }`, `{ operatorId, date, status }`, `{ patientId, createdAt }`.
- **`Payment`**: unique `idempotencyKey`, unique sparse `providerEventId`, partial unique `{ appointmentId }` where `status: "PAID"`, `{ patientId, createdAt }`, `{ operatorId, status, verifiedAt }`.
- **`Review`**: unique `appointmentId`, `{ operatorId, moderationStatus, createdAt }`, `{ patientId, createdAt }`.
- **`AdminAuditLog`**: `{ createdAt }`, `{ actorId, createdAt }`.

## 5. Payment Integration Status

- Provider-neutral foundation (`Payment` model, `paymentLifecycle.ts`, `paymentService.ts`) is **implemented** with zero card storage, strict idempotency, and verified-evidence guards.
- **Live gateway checkout and webhook routes are NOT implemented.** Do not expose `applyVerifiedPaymentEvidence` to any unverified client or redirect route. Wire it only behind a signature-verified Stripe or SSLCommerz webhook/IPN handler once credentials are configured.

## 6. Environment Variables

- Required: `MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` (must differ, >= 32 chars).
- Optional / defaults: `PORT` (`5000`), `NODE_ENV` (`development`), `CLIENT_URL` (`http://localhost:3000` in dev), `JWT_ACCESS_EXPIRES_IN` (`15m`), `JWT_REFRESH_EXPIRES_IN` (`7d`), `BCRYPT_SALT_ROUNDS` (`10`), `RESERVATION_TTL_MINUTES` (`15`), `COOKIE_SECRET` (legacy/unused).
- Testing only: `CARESYNC_TEST_MONGODB_URI` (disposable database; never point tests at production MongoDB).

## 7. Migration & Index Notes

- See `PHASE1_NOTES.md` for `npm run migrate:legacy` (dry run first, never run destructive drops automatically).
- Verify no legacy plain-unique `slotId_1` index conflicts with the `Appointment` partial unique index before relying on rebooking cancelled/expired slots.

## 8. Frontend Integration Requirements

- Connect `/api/departments`, `/api/doctors`, `/api/doctors/:id`, `/api/doctors/:id/reviews`.
- Connect `/api/profile/me` (`GET`/`PATCH`).
- Connect `/api/slots` (public & operator CRUD with explicit IANA `timezone`).
- Connect `/api/appointments` booking, `/api/appointments/my`, `/api/appointments/operator`, and `/api/appointments/:id/cancel`.
- Connect `/api/analytics/operator` to Operator Dashboard Earnings & Analytics.
- Connect `/api/admin/users`, `/api/admin/departments`, and `/api/admin/reviews/:id/moderate` to Admin Dashboard.
