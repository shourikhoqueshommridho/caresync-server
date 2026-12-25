# CareSync Backend API

The CareSync Backend API is a layered Express 5, TypeScript, and MongoDB (Mongoose) service powering authentication, role-based access control (RBAC), specialist discovery, department management, slot scheduling with concurrency protection, appointment booking, SSLCommerz payment verification, operator analytics aggregations, platform administration, and a server-side Gemini AI Health Assistant.

## Live API & Links

| Resource | URL | Status |
| --- | --- | --- |
| **Production API Base URL** | https://caresync-server-beryl.vercel.app | Current production backend deployment |
| **Health Endpoint** | https://caresync-server-beryl.vercel.app/api/health | Public API health check |
| **Client Deployment** | https://caresync-client-xi.vercel.app | Current production frontend (proxies `/api/*` here) |
| **Assignment Submission URL** | https://caresync-health.vercel.app | Provided separately; deployment alignment verification pending |
| **Server Repository** | https://github.com/shourikhoqueshommridho/caresync-server | Backend GitHub repository |
| **Client Repository** | https://github.com/shourikhoqueshommridho/caresync-client | Frontend GitHub repository |

## Backend Features

- **Authentication & Sessions:** Email/password registration and login (`bcrypt`), JWT access tokens, persisted refresh sessions (`RefreshSession`), refresh token rotation, logout revocation, Google OAuth flow, and rate limiting on auth routes.
- **Role-Based Access Control (RBAC):** Middleware verifies Bearer JWTs and reloads `role`, `isActive`, and `operatorApprovalStatus` from MongoDB on every protected request (`PATIENT`, `OPERATOR`, `ADMIN`).
- **Profile & Avatar Management:** Authenticated users of any role can view and update their own profile (`GET`/`PATCH /api/profile/me`), including persisting validated `avatarUrl` values to `User.profileImage` (or clearing via `""`). Operator-only fields are restricted to `OPERATOR`.
- **Departments & Specialist Discovery:** Public department listing/detail by slug plus compound doctor search (`GET /api/doctors`) with keyword, department, location, condition, consultation fee range, sorting, and server-side pagination.
- **Slot Scheduling & Collision Prevention:** Approved operators create, edit, and safely deactivate slots; concurrency is serialized per `(operatorId, date)` with a fencing-token lock (`SlotScheduleLock`) and unique partial index on `Appointment.slotId`.
- **Appointment Lifecycle:** Patient booking and cancellation, operator queue listing, and status transitions (`CONFIRMED → IN_PROGRESS → COMPLETED`) with strict ownership checks.
- **SSLCommerz Payment Processing & Verification:** Server-derived `BDT` amounts, idempotency keys, session reuse for valid pending payments, `success`/`fail`/`cancel` callbacks, server-to-server IPN, and mandatory Validation API verification before marking any transaction `PAID`.
- **Operator Analytics:** `GET /api/analytics/operator` runs MongoDB aggregation pipelines (`$match`, `$group`, `$sort`, `$project`) for verified `PAID` revenue by currency, monthly appointment volume, and approved review averages.
- **Admin Management & Payment Audit:** Operator approval/rejection, department CRUD/soft-deactivation, user search/filter/pagination/status/role updates with self-deactivation, self-role-change, and last-admin lockout guards, review moderation, and `GET /api/admin/payments` audit + verified `PAID` revenue aggregation across `USD`, `BDT`, `EUR`, and `GBP`.
- **AI Health Assistant:** Server-side Google Gemini REST integration (`x-goog-api-key`), per-IP rate limiting, pre-LLM emergency symptom screening, strict validation, sanitized diagnostic logging, and medical disclaimer. Conversations are session-only and never stored in MongoDB.

## Technology Stack

Versions verified from `caresync-server/package.json`:

| Category | Technology | Version |
| --- | --- | --- |
| Runtime / Framework | Express | `^5.3.0` |
| Database / ODM | MongoDB / Mongoose | `^9.13.6` |
| Language | TypeScript | `^7.1.2` |
| Authentication | `jsonwebtoken` / `bcrypt` | `^9.0.3` / `^6.0.0` |
| Type Definitions | `@types/node` | `^26.6.12` |
| Dev Runner & Tests | `tsx` + Node.js built-in test runner (`node --test`) | `^4.23.16` |
| Deployment | Vercel Serverless Functions (`vercel.json` → `/api/index`) | — |

## Architecture

The codebase follows a clean layered architecture:

```text
caresync-server/
├── api/                         # Vercel serverless entrypoint
├── src/
│   ├── config/                  # env.ts (validated env parsing), database.ts
│   ├── controllers/             # Express request handlers
│   ├── middlewares/             # authMiddleware, cors, errorHandler, notFound, rateLimiter
│   ├── migrations/              # Legacy backfill planner & migration script
│   ├── models/                  # Mongoose schemas (User, Appointment, Slot, Payment, etc.)
│   ├── routes/                  # Express route modules mounted under /api
│   ├── seeds/                   # Department seed script
│   ├── services/                # Business logic & MongoDB aggregations
│   ├── types/                   # Strict TypeScript domain & API interfaces
│   ├── utils/                   # Validators, JWT, cookies, pagination, safety helpers
│   ├── app.ts                   # Express app assembly
│   └── server.ts                # Local HTTP server entrypoint
├── tests/                       # Unit & MongoDB integration tests
├── tsconfig.json
├── tsconfig.test.json
├── vercel.json
└── package.json
```

## Installation & Local Setup

### Prerequisites

- **Node.js** and **npm** installed locally.
- **MongoDB** (local instance or MongoDB Atlas cluster) reachable via `MONGODB_URI`.

Use PowerShell on Windows:

```powershell
# 1. Clone the repository
git clone https://github.com/shourikhoqueshommridho/caresync-server.git

# 2. Navigate to the server directory
cd caresync-server

# 3. Install dependencies
npm install

# 4. Copy .env.example to .env and populate real values locally
Copy-Item .env.example .env

# 5. Start development server with watch mode
npm run dev

# 6. Run static typechecks, unit tests, and production build
npm run typecheck
npm run test:typecheck
npm test
npm run build
```

> **Never commit `.env` or any file containing real credentials.** Configure production secrets strictly in your deployment provider's environment settings (e.g., Vercel Environment Variables).

### Local Frontend–Backend Connection

- Set `CLIENT_URL` in `caresync-server/.env` to your local frontend origin (e.g., `http://localhost:3000`) so CORS allows credentialed browser requests from the client.
- In `caresync-client/.env.local`, set `API_PROXY_TARGET` to your local backend URL (e.g., `http://localhost:<PORT>`) so Next.js `/api/*` rewrites forward requests to your local server instead of the default deployed backend (`https://caresync-server-beryl.vercel.app`).

## Environment Variables

Variable names verified from `src/config/env.ts` (values intentionally omitted):

| Variable Name | Required | Purpose / Notes |
| --- | --- | --- |
| `NODE_ENV` | Optional | Runtime environment (`development`, `test`, `production`). Controls error detail hiding and security defaults. |
| `PORT` | Optional | Local HTTP port for `src/server.ts`. |
| `MONGODB_URI` | Required | MongoDB connection string (e.g., `mongodb+srv://<user>:<password>@<cluster>/<db>`). |
| `CLIENT_URL` | Required | Comma-separated allowed frontend origin(s) for CORS (no wildcards `*`). |
| `TRUST_PROXY` | Optional | Express proxy trust setting for accurate rate-limit IPs behind reverse proxies. |
| `JWT_ACCESS_SECRET` | Required | Secret used to sign and verify JWT access tokens. |
| `JWT_REFRESH_SECRET` | Required | Secret used to sign and verify JWT refresh tokens. |
| `JWT_ACCESS_EXPIRES_IN` | Optional | Access token lifetime (e.g., `15m`). |
| `JWT_REFRESH_EXPIRES_IN` | Optional | Refresh token lifetime (e.g., `7d`). |
| `BCRYPT_SALT_ROUNDS` | Optional | Cost factor for `bcrypt` password hashing. |
| `COOKIE_SECRET` | Optional | Optional secret for signed cookies. |
| `COOKIE_SAME_SITE` | Optional | `SameSite` attribute for auth cookies (`lax`, `strict`, or `none`). |
| `RESERVATION_TTL_MINUTES` | Optional | Expiry window for `PENDING_PAYMENT` appointment holds. |
| `AUTH_RATE_LIMIT_MAX` | Optional | Max register/login requests per window. |
| `AUTH_RATE_LIMIT_WINDOW_MS` | Optional | Auth rate-limit window duration in milliseconds. |
| `AUTH_REFRESH_RATE_LIMIT_MAX` | Optional | Max refresh/OAuth requests per window. |
| `GOOGLE_CLIENT_ID` | Optional | Google OAuth 2.0 client ID. |
| `GOOGLE_CLIENT_SECRET` | Optional | Google OAuth 2.0 client secret. |
| `GOOGLE_CALLBACK_URL` | Optional | OAuth callback URL pointing to `/api/auth/google/callback`. |
| `SSLCOMMERZ_STORE_ID` | Required for payments | SSLCommerz store ID (sandbox or live). |
| `SSLCOMMERZ_STORE_PASSWORD` | Required for payments | SSLCommerz store password. |
| `SSLCOMMERZ_IS_LIVE` | Optional | `"true"` for live SSLCommerz gateway; defaults to sandbox mode. |
| `SSLCOMMERZ_BACKEND_URL` | Required for payments | Public backend origin used to build SSLCommerz callback and IPN URLs. |
| `SSLCOMMERZ_FRONTEND_URL` | Required for payments | Public frontend origin used when redirecting users back to `/payment/result`. |
| `GEMINI_API_KEY` | Required for AI assistant | Server-side Google Gemini API key sent via `x-goog-api-key` header. |
| `GEMINI_MODEL` | Optional | Gemini model ID (defaults to `gemini-2.5-flash`). |
| `GEMINI_TIMEOUT_MS` | Optional | Request timeout for Gemini REST calls. |
| `GEMINI_MAX_OUTPUT_TOKENS` | Optional | Maximum tokens returned per AI completion. |
| `AI_RATE_LIMIT_MAX` | Optional | Max AI Health Assistant requests per window per IP. |
| `AI_RATE_LIMIT_WINDOW_MS` | Optional | AI rate-limit window duration in milliseconds. |
| `IMGBB_API_KEY` | Optional (required for uploads) | Server-side ImgBB API key used by `POST /api/profile/me/avatar`. Never expose via `NEXT_PUBLIC_*`. |
| `UPSTASH_REDIS_REST_URL` | Optional | Upstash Redis REST URL for shared distributed rate limiting in production (must use HTTPS in production; paired with token). |
| `UPSTASH_REDIS_REST_TOKEN` | Optional | Upstash Redis REST token paired with `UPSTASH_REDIS_REST_URL`. |
| `CRON_SECRET` | Optional | Secret for `/api/internal/cron` cleanup authorization (minimum 32 characters when set). |

*Profile picture uploads are handled strictly server-side through `POST /api/profile/me/avatar` using `IMGBB_API_KEY`; the client no longer uses `NEXT_PUBLIC_IMGBB_API_KEY`.*

## API Endpoint Reference

All routes are mounted under `/api` (`src/routes/index.ts`).

### Health
| Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Server health and readiness status |

### Contact (`/api/contact`)
| Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/contact` | Public (rate-limited: 5 req / 15 min per IP) | Submit a validated support inquiry (`fullName`, `email`, `subject`, `message`, optional `category`). Rejects unknown fields, persists to MongoDB, and never exposes messages via public `GET`. |

### Authentication (`/api/auth`)
| Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | Public (rate-limited) | Register `PATIENT` or `OPERATOR` (blocks `ADMIN` escalation) |
| `POST` | `/api/auth/login` | Public (rate-limited by email) | Authenticate user and issue access/refresh tokens |
| `POST` | `/api/auth/refresh` | Public (rate-limited) | Rotate refresh session and issue new access token |
| `POST` | `/api/auth/logout` | Public / cookie | Revoke refresh session and clear auth cookie |
| `GET` | `/api/auth/me` | `authenticate` | Return current authenticated user (`SafeUser`) |
| `GET` | `/api/auth/google` | Public (rate-limited) | Start Google OAuth login flow |
| `GET` | `/api/auth/google/callback` | Public (rate-limited) | Handle Google OAuth callback and redirect to client |

### Profile (`/api/profile`)
| Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/profile/me` | `authenticate` | Fetch authenticated user's own profile |
| `PATCH` | `/api/profile/me` | `authenticate` | Update own profile fields including `avatarUrl` (operator-only fields restricted to `OPERATOR`) |
| `POST` | `/api/profile/me/avatar` | `authenticate` (rate-limited: 10 req / 15 min) | Server-side ImgBB avatar upload (route-scoped 3 MB JSON limit supporting up to 2 MB decoded image) |

### Doctor Professional Profiles (`/api/doctor-profiles`)
All endpoints under `/api/doctor-profiles` require `authenticate` and `requireOperator`, and are strictly scoped to the authenticated operator.

| Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/doctor-profiles/me` | `authenticate`, `OPERATOR` | Fetch the operator's draft, submitted snapshot, approved public profile, and verification status |
| `PUT` | `/api/doctor-profiles/me` | `authenticate`, `OPERATOR` (rate-limited: 30 req / 15 min) | Create or update the operator's professional profile draft |
| `POST` | `/api/doctor-profiles/me/submit` | `authenticate`, `OPERATOR` (rate-limited: 10 req / 15 min) | Validate completeness, snapshot draft into `submittedSnapshot`, and transition status to `PENDING` |
| `GET` | `/api/doctor-profiles/me/status` | `authenticate`, `OPERATOR` | Retrieve verification status (`NOT_SUBMITTED`, `PENDING`, `APPROVED`, `REJECTED`), timestamps, and `hasApprovedPublicProfile` |

### Departments (`/api/departments`)
| Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/departments` | Public | List active medical departments |
| `GET` | `/api/departments/:slug` | Public | Retrieve department details by slug |

### Doctors / Specialists (`/api/doctors`)
| Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/doctors` | Public | Compound query search (keyword, department ID/slug/approved specialty, location, condition, min/max fee, sort, pagination) |
| `GET` | `/api/doctors/featured` | Public (`Cache-Control: no-store`) | Dynamic homepage Featured Doctors (`limit` 1–12, default 4) sourced strictly from `APPROVED` `approvedSnapshot` + active approved `OPERATOR` accounts |
| `GET` | `/api/doctors/:id` | Public | Fetch single verified/active specialist profile |
| `GET` | `/api/doctors/:id/reviews` | Public | List approved reviews for a specialist |

### Reviews (`/api/reviews`)
| Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/reviews` | `authenticate`, `PATIENT` | Submit a specialist review |

### Slots (`/api/slots`)
| Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/slots` | Public | List publicly available booking slots |
| `GET` | `/api/slots/operator` | `authenticate`, approved `OPERATOR` | List authenticated operator's own slots |
| `POST` | `/api/slots` | `authenticate`, approved `OPERATOR` | Create a new consultation slot (collision-checked) |
| `PATCH` | `/api/slots/:id` | `authenticate`, approved `OPERATOR` | Update an existing slot |
| `DELETE` | `/api/slots/:id` | `authenticate`, approved `OPERATOR` | Soft-deactivate a slot (no hard delete) |

### Appointments (`/api/appointments`)
| Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/appointments` | `authenticate`, `PATIENT` | Reserve a slot and create a `PENDING_PAYMENT` appointment (server-computed mode-based BDT pricing: video 500, in-person 1,000, both 1,500) |
| `GET` | `/api/appointments/my` | `authenticate`, `PATIENT` | List patient's own appointments |
| `GET` | `/api/appointments/operator` | `authenticate`, approved `OPERATOR` | List operator's patient queue |
| `PATCH` | `/api/appointments/:appointmentId/cancel` | `authenticate`, `PATIENT` | Cancel an eligible patient appointment |
| `PATCH` | `/api/appointments/:appointmentId/status` | `authenticate`, `OPERATOR` or `ADMIN` | Advance appointment status (`IN_PROGRESS`, `COMPLETED`, etc.) |
| `GET` | `/api/appointments/:appointmentId` | `authenticate` | Retrieve a single appointment (ownership enforced) |

### Payments (`/api/payments`)
| Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/payments/sslcommerz/initiate` | `authenticate`, `PATIENT` | Create/reuse SSLCommerz checkout session (`BDT` enforced) |
| `GET` | `/api/payments/my` | `authenticate`, `PATIENT` | List authenticated patient's payment history |
| `GET` | `/api/payments/status/:tranId` | `authenticate`, `PATIENT` | Check verified status of patient's transaction |
| `GET` / `POST` | `/api/payments/sslcommerz/success` | Public gateway callback | Verify `val_id` via SSLCommerz Validation API, then redirect |
| `GET` / `POST` | `/api/payments/sslcommerz/fail` | Public gateway callback | Record failed attempt and redirect |
| `GET` / `POST` | `/api/payments/sslcommerz/cancel` | Public gateway callback | Record cancelled attempt and redirect |
| `POST` | `/api/payments/sslcommerz/ipn` | Public gateway IPN | Server-to-server IPN verified against SSLCommerz Validation API |

### Operator Analytics (`/api/analytics`)
| Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/analytics/operator` | `authenticate`, approved `OPERATOR` | MongoDB aggregation (`$match`, `$group`, `$project`) for revenue, monthly volume, and average ratings |

### Admin (`/api/admin`)
All routes under `/api/admin` enforce `adminRoutes.use(authenticate, requireAdmin)`:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/admin/operators` | List operators filtered by approval status |
| `PATCH` | `/api/admin/operators/:operatorId/approve` | Approve an operator account |
| `PATCH` | `/api/admin/operators/:operatorId/reject` | Reject an operator account |
| `GET` | `/api/admin/operators/:id` | Retrieve single operator details |
| `GET` | `/api/admin/doctor-verifications` | List submitted doctor professional profile verifications (rate-limited: 120 req / 15 min) |
| `GET` | `/api/admin/doctor-verifications/:operatorId` | Inspect full profile submission & supporting document metadata for Admin review (rate-limited: 120 req / 15 min) |
| `PATCH` | `/api/admin/doctor-verifications/:operatorId/approve` | Approve submitted snapshot into public `approvedSnapshot` (separate from operator account approval; rate-limited: 30 req / 15 min) |
| `PATCH` | `/api/admin/doctor-verifications/:operatorId/reject` | Reject submission with required reason without exposing draft/supporting docs (rate-limited: 30 req / 15 min) |
| `GET` | `/api/admin/departments` | List departments (including inactive when requested) |
| `POST` | `/api/admin/departments` | Create a new medical department |
| `PATCH` | `/api/admin/departments/:id` | Update department details |
| `DELETE` | `/api/admin/departments/:id` | Soft-deactivate a department |
| `GET` | `/api/admin/users` | Paginated user listing with search, role, and status filters |
| `PATCH` | `/api/admin/users/:id/status` | Activate/deactivate a user (blocks self-deactivation & last-admin lockout) |
| `PATCH` | `/api/admin/users/:id/role` | Update user role (blocks self-role-change & last-admin lockout) |
| `GET` | `/api/admin/payments` | Paginated transaction audit (`USD`, `BDT`, `EUR`, `GBP`) + verified `PAID` revenue aggregation |
| `PATCH` | `/api/admin/reviews/:id/moderate` | Moderate patient reviews |

### AI Health Assistant (`/api/ai-health-assistant`)
| Method | Path | Auth / Role | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/ai-health-assistant` | Public (per-IP rate-limited) | Emergency screening + Gemini REST response with disclaimer |

## Authentication & RBAC

- `authenticate` (`src/middlewares/authMiddleware.ts`) extracts and verifies the Bearer JWT, then reloads `email`, `role`, `isActive`, and `operatorApprovalStatus` from MongoDB (`401` on missing/invalid token, `403 ACCOUNT_INACTIVE` for disabled accounts).
- `authorizeRoles(...)` provides `requirePatient`, `requireOperator`, and `requireAdmin` (`403 FORBIDDEN` when role does not match).
- `requireApprovedOperator` additionally verifies `operatorApprovalStatus === "APPROVED"` (`403 OPERATOR_NOT_APPROVED`).

## Appointment & Slot Collision Prevention

- `Appointment` defines a unique partial index on `{ slotId: 1 }` across active states (`["PENDING_PAYMENT", "CONFIRMED", "IN_PROGRESS", "COMPLETED"]`), so cancelled or expired appointments do not block rebooking while concurrent bookings cannot double-book the same slot.
- `SlotScheduleLock` enforces a unique `{ operatorId: 1, date: 1 }` lease document with a monotonic `fence` integer to prevent stale concurrent writes from overlapping slots.

## Payment Integration (SSLCommerz)

- `initiateSslcommerzPayment` derives fees and currency solely from the persisted `Appointment` document and enforces `BDT` for SSLCommerz checkout.
- Duplicate initiation requests with the same idempotency key safely reuse valid pending sessions or return `IDEMPOTENCY_KEY_CONFLICT` on mismatched payloads.
- Callback and IPN endpoints **never** mark a transaction `PAID` from raw query/body parameters; `val_id` is always verified server-side against SSLCommerz's Validation API.
- `GET /api/admin/payments` returns safe projections (omitting `providerEventId`, `metadata`, `failureReason`, and secrets) and aggregates revenue strictly from `{ status: "PAID", verifiedAt: { $type: "date" } }` grouped by `$currency`.
- Live end-to-end sandbox transaction verification should be run against the deployed environment before final submission.

## AI Health Assistant

- `aiHealthAssistantService` runs deterministic emergency symptom detection (`src/utils/aiSafety.ts`) before calling Gemini.
- `GeminiProvider` (`src/services/aiProvider.ts`) calls Google Gemini REST APIs using the `x-goog-api-key` header, strips any accidental `models/` prefix from `GEMINI_MODEL`, handles timeouts and safety blocks, and redacts any key-like strings from diagnostic logs.
- Chat history is never persisted to MongoDB.

## Security

- Strict allowlist CORS (`src/middlewares/cors.ts`) driven by `CLIENT_URL`; wildcard `*` is never emitted. Exact `GET`/`POST` SSLCommerz callback and IPN routes bypass origin rejection without emitting `Access-Control-Allow-Origin`.
- Centralized Express 5 `errorHandler` hides internal error details in `production`.
- Rate limiters protect `/api/auth/*` and `/api/ai-health-assistant`.
- Strict request validators reject unknown/mass-assignment fields (e.g., `MASS_ASSIGNMENT_BLOCKED` on profile updates).
- Safe projections omit password hashes, reservation tokens, and sensitive payment metadata.

## Testing

Unit and integration tests live in `tests/` and use Node's built-in test runner with `tsx`. Unit tests registered in `tests/index.test.ts` cover:
- Admin payments validation, supported currencies (`USD`, `BDT`, `EUR`, `GBP`), and `requireAdmin` RBAC (`tests/adminPayments.test.ts`)
- Admin safety/lockout guards (`tests/adminSafety.test.ts`)
- AI Health Assistant validation, emergency screening, and Gemini provider behavior (`tests/aiHealthAssistant.test.ts`)
- Appointment authorization & lifecycle (`tests/appointmentAuthorization.test.ts`, `tests/appointmentLifecycle.test.ts`)
- Avatar upload validation (`tests/avatarUpload.test.ts`), contact submission (`tests/contact.test.ts`), consultation pricing (`tests/consultationPricing.test.ts`), cron cleanup (`tests/cronCleanup.test.ts`), doctor professional profiles (`tests/doctorProfile.test.ts`), and featured doctors (`tests/featuredDoctors.test.ts`)
- Cookies, CORS, rate limiting, Google OAuth, department seeding, migrations, schedule locks, timezones, and SSLCommerz currency/session-reuse flows

Run unit tests with `npm test` and MongoDB integration tests (requires a safe test database URI) with `npm run test:integration`.

### Testing Status

| Check | Status |
| --- | --- |
| `npm run typecheck` | Passed (reported complete locally) |
| `npm run test:typecheck` | Passed (reported complete locally) |
| `npm test` | Passed (`154/154` unit tests reported complete locally) |
| `npm run build` | Passed (reported complete locally) |
| `npm run test:integration` | Pending (MongoDB integration tests not yet independently verified) |
| Live production / sandbox verification | Pending (requires verification against deployed API, SSLCommerz sandbox, and Gemini API) |

*Note: New tests such as `tests/featuredDoctors.test.ts` should be re-run in a local Node.js/npm environment after pulling the latest changes.*

## Available Scripts

| Script | Command | Purpose |
| --- | --- | --- |
| `dev` | `tsx watch src/server.ts` | Starts local dev server with reload |
| `build` | `tsc -p tsconfig.json` | Compiles TypeScript to `dist/` |
| `start` | `node dist/server.js` | Starts compiled production server |
| `typecheck` | `tsc --noEmit` | Typechecks server source without emitting |
| `test` | `node --import tsx --test tests/index.test.ts` | Runs registered unit test suite |
| `test:integration` | `node --import tsx --test tests/integration.mongodb.test.ts` | Runs MongoDB integration tests |
| `test:typecheck` | `tsc -p tsconfig.test.json --noEmit` | Typechecks test suite |
| `migrate:legacy` | `tsx src/migrations/migrateLegacy.ts` | Runs legacy schema backfill migration |
| `seed:departments` | `tsx src/seeds/seedDepartments.ts` | Seeds default medical departments |

## Deployment

`vercel.json` configures Vercel serverless deployment:
- `installCommand`: `npm install --include=dev`
- `buildCommand`: `npm run build`
- `rewrites`: routes `/(.*)` to `/api/index`

Set all required environment variables in Vercel Project Settings before deploying, and deploy `caresync-server` before deploying updates in `caresync-client` that depend on new endpoints (such as `/api/doctor-profiles/*`, `/api/admin/doctor-verifications/*`, `/api/doctors/featured`, `/api/profile/me/avatar`, and `/api/contact`).

## Demo Login Credentials

These accounts are provided for evaluator testing and demo access across CareSync's three user roles:

| Role | Email | Password |
| --- | --- | --- |
| **Admin** | `shourikshommridho@gmail.com` | `Sadnan77` |
| **Operator / Doctor** | `azharulh506@gmail.com` | `Sadnan77` |
| **Patient** | `azharulh506@gmail.com` | `Sadnan77` |

## Limitations & Notes

- No medical records or digital prescription API endpoints are currently implemented.
- Contact inquiries are accepted via `POST /api/contact` and stored in MongoDB, but no public or admin contact-message listing endpoint is exposed.
- MongoDB integration tests (`npm run test:integration`) and live production/sandbox checks (SSLCommerz gateway, Gemini API, and `https://caresync-health.vercel.app` domain alignment) remain pending independent verification prior to final grading.
- `NODE_ENV=production` hides internal error details; consult Vercel function logs for redacted `[CareSync][Gemini]` or payment diagnostics during troubleshooting.
