# Empo Backend Implementation Documentation

This document records the database and backend implementation completed so far, including candidate application workflows, recruiter applicant management, and subsequent job-discovery integration work. It describes the code currently present in the repository.

## Candidate Application Error Contract and Frontend Steps

The application endpoint is `POST /api/jobs/:id/apply`. It returns `201` with
the created application object, or the shared error envelope
`{ "error": { "message": "..." } }`. The existing backend distinguishes the
application-flow errors with these responses:

1. `409 Application already exists` for an existing candidate/job application.
2. `409 Job is not accepting applications` when the job is not published.
3. `404 Candidate profile not found` when the candidate profile does not exist.
4. `422 Add a valid resume URL to your candidate profile before applying`
   when the profile has no acceptable resume reference.
5. `401` with an authentication error message when the access token is missing,
   expired, or invalid.

The frontend classifies the exact conflict/profile status and message pair,
shows candidate-safe feedback, marks duplicate applications as already applied,
disables submission after a closed-job response, and links profile completion
back to the same application. Unrecognized errors use a generic message rather
than displaying backend internals.

Authenticated API calls use the existing `/api/auth/refresh` cookie endpoint.
Concurrent 401 responses share one refresh operation; each original request is
retried at most once. If refresh or the retry fails with 401, the frontend
clears the authenticated user and React Query cache and navigates to sign-in
with the current destination encoded as `returnTo`. Signing in resumes that
candidate destination. The backend clears both HttpOnly auth cookies when the
refresh token is missing or invalid so stale credentials are not retained.

Implementation/verification steps:

1. Keep the application endpoint's status/message responses above distinct.
2. Test each response classification, including unrelated 409 responses.
3. Test successful application refresh/retry, failed refresh, non-401 failures,
   and concurrent unauthorized requests.
4. Run the frontend TypeScript check and focused application/authentication
   tests after changing the flow.

The candidate dashboard now consumes the live, user-scoped application list
query. Successful submissions invalidate the same query key, so returning to
the dashboard fetches the updated applications.

## Candidate Screens Mock-Data Cleanup

The candidate screens now use existing backend integrations instead of
candidate, application, or job fixtures:

1. Candidate company open roles use the existing `GET /api/jobs` query and
   filter the published results by the displayed company name. Loading,
   request-error/retry, and empty states are distinct; request failures do not
   show fixture jobs.
2. The candidate interviews list uses the authenticated
   `GET /api/candidates/applications` query and fetches interview metadata
   through the existing `GET /api/applications/:id` detail operation for
   applications at the interview stage. The detail screen resolves the
   interview ID from those same application details. No interview endpoint was
   added.
3. Authenticated `User` and `Role` types come from the API client/auth module,
   not `mock-data.ts`.
4. Candidate profile, job listing/detail, applications, and saved jobs continue
   using their existing profile/jobs/applications/saved-jobs services and
   React Query keys.

Interview questions and recording/submission/availability, screening question
templates, and job alerts remain mock-backed or simulated because their live
APIs are outside the implemented backend scope. Offers, messaging, application
status transitions/history, and notifications are now wired to their existing
backend APIs; these screens do not fall back to fixtures on API errors.

Validation for this cleanup:

- `pnpm --filter @workspace/maqbool typecheck` passed.
- `pnpm --filter @workspace/maqbool build` passed, with sourcemap-resolution
  and large-chunk warnings.
- The frontend package has no test script and `tsx` is not installed. Bundling
  the six existing candidate test files to temporary ESM files with the
  installed esbuild runner, then running `node --test`, passed all 33 tests.
  The temporary bundles were removed after the run.

## 1. Repository and Backend Foundation

1. The project uses a pnpm workspace monorepo.
2. The API server lives in `artifacts/api-server` and is a private ESM package.
3. The backend uses Node.js, Express 5, TypeScript, Drizzle ORM, PostgreSQL, Pino, dotenv, JWT, bcryptjs, and Zod-related workspace packages.
4. The API server has separate source areas for configuration, middleware, routes, and reusable libraries.
5. The server is built with the existing ESBuild-based build script and typechecked with the package TypeScript configuration.

## 2. Database Implementation

### 2.1 Database and ORM setup

1. PostgreSQL is the target database, with PostgreSQL 14 or newer specified by the plan.
2. Drizzle ORM is used for the schema and native query-building layer.
3. The database schema is defined in `lib/db/src/schema/core.ts`.
4. The database package exports the schema through its existing schema index and database package entry points.
5. Drizzle-Zod creates insert validation schemas from the database definitions.
6. The schema exports both table objects and TypeScript select/insert types for application code.

### 2.2 PostgreSQL enums

The schema defines the following PostgreSQL enums before defining the tables that use them:

1. `user_role`: `candidate`, `recruiter`, `admin`.
2. `company_member_status`: `active`, `invited`, `inactive`.
3. `job_status`: `draft`, `published`, `closed`, `paused`.
4. `job_location_type`: `remote`, `hybrid`, `onsite`.
5. `job_type`: `full_time`, `part_time`, `contract`, `internship`.
6. `application_status`: `applied`, `reviewing`, `shortlisted`, `interviewing`, `offered`, `hired`, `offer_declined`, `rejected`, `withdrawn`.
7. `application_event_type`: application creation/status/stage changes and `offer_sent`, `offer_accepted`, `offer_declined`, `offer_withdrawn`, and `offer_expired`.
8. `offer_status`: `draft`, `sent`, `accepted`, `declined`, `withdrawn`, `expired`.
9. `application_stage`: `applied`, `screening`, `interview`, `decision`, `offer`, `hired`, `rejected`.
10. `interview_type`: `async_video`, `live_video`, `phone`, `in_person`.
11. `interview_status`: `pending`, `invited`, `in_progress`, `completed`, `cancelled`.

Using database enums keeps role, status, stage, type, and workflow values constrained at the database level.

### 2.3 `users` table

The `users` table is the central identity and authentication table.

1. `id` is an auto-incrementing serial primary key.
2. `email` is required and supports up to 320 characters.
3. `password_hash` stores the bcrypt password hash, never the plaintext password.
4. `role` uses the `user_role` enum and is required.
5. `name` is required and supports up to 200 characters.
6. `avatar_url` is optional.
7. `created_at` and `updated_at` use timezone-aware timestamps and default to the current time.
8. `users_email_unique` is a unique index, preventing duplicate email addresses.

### 2.4 `candidate_profiles` table

This table stores candidate-specific information separately from the core user identity.

1. `id` is an auto-incrementing serial primary key.
2. `user_id` references `users.id` and cascades on user deletion.
3. The candidate profile includes headline, location, phone, address, resume URL, portfolio URL, LinkedIn URL, GitHub URL, and summary fields.
4. `skills` is a required JSONB string array with an empty-array default.
5. `years_of_experience` uses numeric precision and scale suitable for fractional years.
6. Availability and salary expectation are stored as optional fields.
7. Created and updated timestamps are included.
8. `candidate_profiles_user_unique` ensures each user has at most one candidate profile.

### 2.5 `companies` table

This table stores employer information.

1. It has a serial primary key and required company name.
2. Optional fields include industry, website, logo URL, company size, location, description, and culture.
3. `benefits` is a required JSONB string array with an empty-array default.
4. Created and updated timestamps are included.

### 2.6 `company_members` table

This junction table connects users to companies.

1. `company_id` references `companies.id` and cascades when a company is deleted.
2. `user_id` references `users.id` and cascades when a user is deleted.
3. A required role string stores the member's company-specific role.
4. `status` uses `company_member_status` and defaults to `invited`.
5. `joined_at` records when membership began and is optional.
6. `created_at` records membership creation.
7. `company_members_company_user_unique` prevents duplicate membership rows for the same company and user pair.

### 2.7 `jobs` table

This table stores recruiter-created job postings.

1. `company_id` references `companies.id` with restrict-on-delete behavior, preventing deletion of a company that still owns jobs.
2. Required job fields include title, location, location type, and job type.
3. Optional fields include department, salary range, salary currency, description, requirements, responsibilities, benefits, experience level, posted time, and closing date.
4. `skills` is a required JSONB string array with an empty-array default.
5. `status` uses `job_status` and defaults to `draft`.
6. `view_count` is required and defaults to zero.
7. Created and updated timestamps are included.
8. `jobs_company_id_idx` supports company-based job queries.
9. `jobs_status_idx` supports filtering by publication status.

### 2.8 `applications` table

This table connects candidates to jobs and tracks the recruitment workflow.

1. `job_id` references `jobs.id` and cascades when a job is deleted.
2. `candidate_id` references `candidate_profiles.id` and cascades when a candidate profile is deleted.
3. `status` uses `application_status` and defaults to `applied`.
4. `stage` uses `application_stage` and defaults to `applied`.
5. Resume URL and cover letter fields support application materials.
6. `ai_score`, `ai_summary`, notes, and rejection reason support later evaluation features.
7. Created and updated timestamps are included.
8. `applications_job_candidate_unique` prevents a candidate from applying to the same job more than once.
9. Indexes support job lookup, candidate lookup, and stage filtering.

### 2.9 `offers` table

Offers belong to an application and keep their terms and lifecycle history.
Migration `0009_nasty_richard_fisk.sql` adds the table, status enum, and
application status/event enum additions. Fields include salary/currency,
employment type, proposed start date, expiry, message, recruiter creator,
pre-offer application status, sent/response timestamps, candidate response
message, and created/updated timestamps. The application and creator foreign
keys restrict deletion; application/status-expiry indexes support scoped
queries. A partial unique index on draft/sent records allows one active offer
per application while retaining terminal offers for history.

Offer authorization and active-offer enforcement:

1. Candidate identity comes from the authenticated user's ID. Candidate offer
   lists join through `applications.candidate_id` to `candidate_profiles.user_id`;
   offer detail and response operations perform the same ownership check before
   returning or changing an offer. Non-owned offer IDs return 404.
2. Recruiter authorization derives the company from the offer/application/job
   relationship, then requires an active `company_members` row for the
   authenticated recruiter and checks its tenant role with the existing
   `offers.manage` capability map. Creation and every recruiter list, detail,
   edit, send, and withdraw operation use this check. No client-supplied company
   ID is used as authorization evidence.
3. PostgreSQL enforces one draft or sent offer per application with
   `offers_one_active_per_application_idx`, a partial unique index on
   `application_id` where `status IN ('draft', 'sent')`. It was created in
   migration `0009_nasty_richard_fisk.sql` and is represented in the Drizzle
   schema. Accepted, declined, withdrawn, and expired rows do not block a new
   offer. A `23505` violation during offer creation becomes a 409
   `ACTIVE_OFFER_EXISTS` response.
4. Focused regression tests cover ownership failures for candidate responses,
   cross-company/inactive/insufficient-permission recruiter access across
   management operations, client-supplied company IDs, terminal offer history,
   uniqueness conflicts, and concurrent creation attempts.

Verification command:

```powershell
pnpm --filter @workspace/api-server exec tsx --test src/offer-workflow.test.ts
pnpm --filter @workspace/api-server typecheck
```

### 2.10 `interviews` table

This table stores interviews associated with applications.

1. `application_id` references `applications.id` and cascades when an application is deleted.
2. `type` uses `interview_type`.
3. `status` uses `interview_status` and defaults to `pending`.
4. Scheduling, deadline, duration, invitation note, and completion timestamp fields are available.
5. Created and updated timestamps are included.
6. `interviews_application_id_idx` supports application-based interview lookup.

### 2.11 Generated database schemas and types

For each core table, the schema creates a Drizzle-Zod insert schema with the auto-generated `id` omitted:

- `insertUserSchema`
- `insertCandidateProfileSchema`
- `insertCompanySchema`
- `insertCompanyMemberSchema`
- `insertJobSchema`
- `insertApplicationSchema`
- `insertOfferSchema`
- `insertInterviewSchema`

The schema also exports inferred types for select and insert operations, including `User`, `CandidateProfile`, `Company`, `CompanyMember`, `Job`,
`Application`, `Offer`, and `Interview`.

### 2.12 Database phase status

The core database schema is already designed and implemented in code. The plan still lists environment provisioning, pushing the schema to a live PostgreSQL database, verifying the generated database objects, and creating a backup strategy as operational tasks. Those database operations are not represented as completed by the current source files.

## 3. Backend Server Implementation

### 3.1 API server entry point

1. `artifacts/api-server/src/index.ts` imports the Express app, configuration, and logger.
2. The server calls `app.listen(config.port, ...)`.
3. A listen error is logged and exits the process with status `1`.
4. A successful startup logs the active port.

### 3.2 Express application and middleware order

The application in `artifacts/api-server/src/app.ts` configures the following request pipeline:

1. CORS is configured from `config.corsOrigins`; no configured list uses the default CORS behavior.
2. `express.json()` parses JSON bodies.
3. `cookie-parser` parses request cookies.
4. `pino-http` attaches request and response logging.
5. Request serialization records request id, method, and path without query parameters.
6. Response serialization records the status code.
7. `express.urlencoded({ extended: true })` parses URL-encoded bodies.
8. The application router is mounted at `/api`.
9. Unmatched routes use the not-found handler.
10. Errors use the centralized error handler.

### 3.3 Authentication middleware and RBAC

The authentication middleware is implemented in `artifacts/api-server/src/middlewares/auth.ts`.

1. Supported user roles are restricted to `candidate`, `recruiter`, and `admin`.
2. Express's `Request` type is extended with an optional authenticated user containing id, role, email, and name values.
3. `authenticate` accepts a bearer access token or the HttpOnly
   `maqbool_access_token` cookie; an explicitly provided bearer header takes
   precedence.
4. The header must match `Bearer <token>`.
5. Missing bearer and cookie credentials return a `401` authentication-required error.
6. Malformed authorization returns a `401` invalid-credentials error.
7. The token is verified with the configured access secret and allowed algorithm.
8. The token payload must contain a non-empty string `sub` claim and a supported role.
9. Valid claims are copied to `req.user`.
10. `authorize(...roles)` checks that authentication exists and that the user role is allowed.
11. Missing authentication returns `401`; a disallowed role returns `403`.

### 3.4 Logging configuration

The logger is implemented in `artifacts/api-server/src/lib/logger.ts`.

1. Pino uses the validated configured log level.
2. Log timestamps use ISO time formatting.
3. Authorization headers, cookies, and `Set-Cookie` headers are redacted.
4. Development and test environments use `pino-pretty` for readable local logs.
5. Production uses structured Pino output without the pretty transport.
6. `pino-http` uses this logger for request and response events.

### 3.5 Environment configuration

The configuration module is implemented in `artifacts/api-server/src/config/index.ts`.

1. `dotenv/config` loads environment variables before configuration is evaluated.
   The API start command preloads dotenv with `DOTENV_CONFIG_PATH=../../.env`
   before executing the bundled server. This loads the repository-root file
   before the bundled database module initializes when pnpm starts the package
   from its own folder.
2. `NODE_ENV` accepts `development`, `production`, or `test`, defaulting to `development`.
3. `PORT` is required and must be between 1 and 65535.
4. `LOG_LEVEL` is validated against the supported Pino levels.
5. Development defaults to `debug`; other environments default to `info`.
6. `JWT_ALGORITHM` accepts `HS256`, `HS384`, or `HS512`, defaulting to `HS256`.
7. `CORS_ORIGIN` supports comma-separated, trimmed origins.
8. `DATABASE_URL` is loaded when provided.
9. Access and refresh JWT secrets can be configured independently.
10. Legacy `JWT_SECRET` is supported as a fallback for both token secrets.
11. Test mode has a test-only fallback secret.
12. Production requires effective access and refresh secrets of at least 32 characters.
13. Access tokens default to a 15-minute lifetime and refresh tokens default to 7 days.

The root `.env.example` documents the server, CORS, logging, JWT, and database variables.

### 3.5.1 Combined frontend and API server

The API Express application serves the Vite production build from
`artifacts/maqbool/dist/public` after mounting `/api`. Static asset requests
are served directly, and other non-API paths return the SPA entry point so
client-side routes continue to work. Unmatched `/api` requests still reach the
API not-found handler.

Run `pnpm --filter @workspace/api-server dev` at the repository root to build
the frontend with `VITE_API_BASE_URL=/api`, build the API, and start the
combined server. Set `PORT` in the root `.env` (for example `5000`) and browse
to `http://localhost:<PORT>`. This same-origin arrangement avoids browser
credentialed CORS requests. For a separately hosted frontend, configure
`CORS_ORIGIN` to its exact origin and enable credentialed requests as usual.

### 3.6 Authentication dependencies and development command (Task 3.1.1)

1. `bcryptjs` was added to hash and verify passwords.
2. `jsonwebtoken` is used for JWT creation and verification.
3. `@types/jsonwebtoken` supplies JWT TypeScript definitions.
4. `cross-env` was added for cross-platform environment variable assignment.

### 3.7 Browser session restoration

The browser frontend uses the same auth routes with HttpOnly cookies while
preserving bearer-token compatibility for other clients.

1. Login and refresh issue `maqbool_access_token` and
   `maqbool_refresh_token` cookies scoped to `/api`, marked HttpOnly and
   SameSite=Lax, with Secure enabled in production and expirations matching
   their JWTs.
2. Authentication middleware accepts either the existing bearer header or
   the access-token cookie; explicit bearer credentials take precedence.
3. Refresh accepts the refresh-token cookie or the existing JSON body and
   rotates both cookies. Logout clears both cookies after revoking the session.
4. The frontend calls `GET /api/auth/me` during provider initialization and
   waits before rendering candidate or recruiter routes. A `401` triggers one
   refresh attempt followed by another current-user request.
5. CORS enables credentials for explicitly configured `CORS_ORIGIN` values.
   Cross-origin browser deployments must list their frontend origin; same
   origin deployments need no additional CORS configuration.
6. The frontend removes legacy localStorage auth entries and never stores
   token values there. The current-user response is a top-level object with
   `id` (number), `email`, `role`, `name`, `avatarUrl`, and `createdAt`, plus
   an optional candidate `profile`.
7. The API server test suite covers cookie issuance, cookie-based current-user
   authentication, refresh token rotation, and cookie clearing. The frontend
   package does not currently define a React component test runner.

## 4. Application Submission Endpoint (Task 4.3.1)

### 4.1 Endpoint summary

The recruitment flow now includes `POST /jobs/:id/apply` in `artifacts/api-server/src/routes/jobs.ts`.

1. The route requires authentication and the `candidate` role via the existing middleware chain.
2. It validates the path ID and request body using Zod.
3. It resolves the authenticated candidate profile and reads any existing `resumeUrl` from `candidateProfiles`.
4. It rejects non-existent, unpublished, or already-applied jobs with the correct HTTP errors.
5. It inserts the application with the default `status` and `stage` values set to `applied`.
6. It returns the newly created application payload with `201 Created`.

### 4.2 Schema and data model reuse

No duplicate database schema changes were necessary for this task.

1. Existing `jobs` table rows already include publication status.
2. Existing `candidateProfiles` already store the candidate `resume_url` / `resumeUrl`.
3. Existing `applications` table already stores `job_id`, `candidate_id`, `resume_url`, `cover_letter`, `status`, and `stage`.
4. The unique index on `(job_id, candidate_id)` is the existing duplicate-prevention guard.

### 4.3 Validation and test coverage

1. `lib/api-zod/src/jobs.ts` adds a strict `applyJobBodySchema` with cover-letter size validation.
2. Route-level tests exercise successful application creation, duplicate submissions, invalid cover letters, and candidate-role auth enforcement.
3. The implementation also guards against missing candidate profiles and non-published jobs.

### 4.4 Status

This task is implemented and validated by the relevant backend tests. The route uses the project’s existing schema and auth patterns rather than creating a duplicate application sub-model.
5. The API server development script now sets `NODE_ENV=development`, builds the server, and starts the generated output.
6. The pnpm lockfile records the added dependency versions and resolutions.

### 3.7 Reusable authentication utilities (Task 3.1.2)

The reusable utilities are implemented in `artifacts/api-server/src/lib/auth.ts`.

#### Password functions

1. `hashPassword(password)` hashes passwords with bcrypt using 12 salt rounds.
2. `verifyPassword(password, passwordHash)` compares a supplied password to its stored bcrypt hash.

#### Access-token functions

1. `generateAccessToken(userId)` creates a JWT with the user id in the `sub` claim.
2. It uses the access secret, configured algorithm, and access expiration setting.
3. `verifyAccessToken(token)` verifies the signature, algorithm, expiration, and required subject claim.

#### Refresh-token functions

1. `generateRefreshToken(userId)` creates a JWT with the user id in the `sub` claim.
2. It uses the separate refresh secret, configured algorithm, and refresh expiration setting.
3. `verifyRefreshToken(token)` verifies the refresh token with the refresh secret.

#### Shared token validation

1. String JWT payloads are rejected.
2. A non-empty string `sub` claim is required.
3. Invalid, expired, malformed, or subject-less tokens become a consistent `401` error.
4. Separate access and refresh secrets prevent cross-purpose token acceptance.

### 3.8 User registration endpoint (Task 3.1.3)

The registration endpoint is implemented through the existing API router hierarchy. Because the Express application mounts the root router at `/api`, the complete runtime URL is `POST /api/auth/register`.

#### Request validation

1. `registerRequestSchema` is defined in the shared `@workspace/api-zod/auth` module.
2. The request requires `email`, `password`, and `name`, matching the required fields in the `users` table.
3. Email input is trimmed and must pass Zod email validation.
4. Password input must be at least 8 characters and include an uppercase letter, lowercase letter, number, and special character.
5. Name input is trimmed, must not be empty, and is limited to the database column's 200-character maximum.
6. Failed validation is converted to a safe `400 Invalid registration data` error through the existing centralized error handler.

#### User creation

1. The route normalizes the validated email to lowercase before querying or inserting it.
2. It checks the `users` table for an existing email before hashing or inserting.
3. Existing accounts return `409 An account with that email already exists` without database details.
4. The password is hashed with the existing `hashPassword` bcrypt utility using the configured 12 salt rounds.
5. New users receive the default `candidate` role.
6. The insert supplies only email, password hash, role, and name. The database generates the serial id and timestamp defaults.
7. A PostgreSQL unique-constraint violation (`23505`) is translated to the same safe `409` response, covering concurrent registration race conditions.

#### Response and security

1. Successful registration returns HTTP `201 Created`.
2. The response contains `message` and a public `user` object with only `id`, `email`, and `name`.
3. Plaintext passwords, password hashes, roles, timestamps, and database error details are not returned.
4. Unexpected errors are passed to the existing centralized error handler rather than handled in the route.

#### Tests added

The native Node test suite in `artifacts/api-server/src/register.test.ts` covers:

1. Successful registration and HTTP 201 response.
2. Email trimming and lowercase normalization.
3. Password hashing and verification against the stored hash.
4. Absence of password and password hash in the response.
5. Invalid email.
6. Password shorter than eight characters.
7. Missing uppercase, lowercase, number, and special character requirements.
8. Missing required fields.
9. Duplicate email conflict responses without internal database details.

The API server package now exposes a `test` script using the workspace's existing `tsx` runtime and Node's built-in test module. The router also exports `createAuthRouter(database)` so endpoint tests can use an isolated fake database without a live PostgreSQL instance.
#### Email verification status

Email verification is not implemented by the current backend. The `users`
table has no verification-status column, there is no verification-code storage
or expiry handling, and no email delivery service is connected. The auth router
does not expose `POST /auth/verify-email` or `POST /auth/resend-verification`.
Registration therefore creates an account immediately and returns only public
user data; it does not send a code or issue an authenticated session. The
frontend must not present a verification-code screen until these backend
capabilities, request/response contracts, and tests exist.

The frontend integration completed on 2026-10-08 sends
`{ email, password, name }` to `POST /api/auth/register`. On success it keeps
the user unauthenticated, switches to the existing Sign In tab, and prefills
the registered email. This reuses the existing login/session mechanism without
creating a second auth flow. Frontend typecheck and the backend registration
route test suite passed; email verification scenarios remain untestable until
the backend endpoints are implemented.

### 3.9 User login endpoint (Task 3.1.4)

The login endpoint is implemented through the same auth router and is available at `POST /api/auth/login` because the Express application mounts the root router at `/api`.

#### Request validation and authentication

1. `loginRequestSchema` in the shared `@workspace/api-zod/auth` module requires a valid email and a provided password.
2. The validated email is trimmed by Zod and normalized to lowercase before the user lookup.
3. The route selects only the user id, email, password hash, and name needed for authentication and the response.
4. The stored password hash is checked with the existing `verifyPassword` bcrypt utility; plaintext comparison and duplicate password logic are not used.
5. Missing users and incorrect passwords return the same generic `401 Invalid email or password` response.
6. Successful authentication creates an access JWT with the existing `generateAccessToken` utility and the user id in the `sub` claim.

#### Response and security

1. Successful login returns HTTP `200` with `message`, `token`, and a user object containing only `id`, `email`, and `name`.
2. Passwords, password hashes, JWT secrets, roles, and other database fields are not returned.
3. Invalid email or missing password input returns HTTP `400 Invalid login data` through the existing centralized error handler.
4. Unexpected route errors are forwarded to the existing centralized error handler.

#### Tests added

The API server test suite covers successful login, JWT subject generation, safe user response fields, nonexistent email, incorrect password, invalid email, and missing password. The authentication failure cases verify that nonexistent and incorrect credentials receive the same generic response.

### 3.10 User logout endpoint (Task 3.1.5)

The logout endpoint is implemented through the existing auth router and is available at `POST /api/auth/logout` because the Express application mounts the root router at `/api`.

#### Token revocation flow

1. Access tokens now include a unique `jti` claim alongside the user `sub`, standard `iat`, and `exp` claims. Refresh tokens also receive a `jti` so existing refresh-token verification remains compatible.
2. The route uses the existing `Authorization: Bearer <token>` convention and the shared `authenticate` middleware.
3. The middleware verifies access tokens through the existing `verifyAccessToken` utility, then checks the token's `jti` against the revocation store.
4. Logout stores only the `jti` and original expiration timestamp, never the raw JWT or user credentials.
5. A revoked token returns `401 Invalid authentication token` from protected routes, while a different valid token remains accepted.
6. Logout returns HTTP `200` with `{ "message": "Logout successful" }` and no token data.

#### Revocation storage and limitation

No Redis, cache, or revocation table exists in the current project. Revocations are therefore stored in an in-memory `Map` in `artifacts/api-server/src/lib/token-revocation.ts`. Expired entries are removed lazily and are never retained beyond the JWT expiration time. This is suitable for the current development/student implementation, but it is not sufficient for a multi-instance production deployment because each process has its own store; a shared Redis or database-backed store should be introduced before horizontal scaling.

#### Tests added

The API server tests cover successful logout, missing and malformed credentials, repeated logout, protected-route rejection for revoked tokens, acceptance of a different valid token, expiration cleanup, and the absence of sensitive token data in the logout response.

### 3.11 Refresh token endpoint (Task 3.1.6)

The refresh endpoint is implemented through the existing auth router and is available at `POST /api/auth/refresh`. The project consistently returns tokens in JSON, so the request body contains `{ "refreshToken": "<token>" }` rather than using a cookie.

#### Refresh-token architecture

1. Login now issues a short-lived access token and a long-lived refresh token. The existing `token` response field remains the access-token alias, and `accessToken` plus `refreshToken` are also returned explicitly.
2. Access tokens use the configured access secret and include `sub`, unique `jti`, `type: "access"`, `iat`, `exp`, and the claims required by the existing RBAC middleware.
3. Refresh tokens use the separate configured refresh secret and include `sub`, unique `jti`, `type: "refresh"`, `iat`, and `exp`.
4. Shared verification utilities enforce the expected secret and token type, so refresh tokens cannot authenticate protected endpoints and access tokens cannot call the refresh endpoint.

#### Rotation and server-side state

1. Refresh-token state is stored in the in-memory `Map` in `artifacts/api-server/src/lib/refresh-token-store.ts`, keyed by `jti` and containing only the user id, expiration, and revoked status.
2. A valid refresh request verifies the JWT, checks its stored state, confirms the user still exists, revokes the presented refresh token, and creates a new access/refresh token pair.
3. Reusing a revoked refresh token returns a generic `401 Invalid refresh token` response and revokes the remaining active refresh tokens for that user.
4. Logout revokes the user's active refresh-token session in addition to the access-token blacklist, so a logged-out refresh token cannot issue new credentials.
5. Expired refresh records are removed lazily and are never usable after their original expiration.

#### Storage limitation and tests

No Redis, cache, or token-session database table exists in the current project. The in-memory refresh store is appropriate for the current development/student implementation but is not suitable for a multi-instance production deployment because each process has independent state. A shared Redis or database-backed token-session store should replace it before horizontal scaling.

The API server tests cover successful refresh, new access-token use on protected routes, refresh-token rotation, old-token reuse rejection, expired/invalid/access-token rejection, revoked-token rejection, nonexistent-user rejection, logout invalidation, and protection against exposing refresh tokens from protected responses.

### 3.12 Get current user endpoint (Task 3.2.1)

The current-user endpoint is available at `GET /api/auth/me` because the root router is mounted under `/api`.

#### Request and lookup flow

1. The route reuses the existing `authenticate` middleware; it does not parse or verify JWTs independently.
2. The middleware validates the bearer access token and stores the verified subject in `req.user.id`.
3. The route converts only that verified subject to the numeric database id and rejects invalid subject values with the existing `401` error format.
4. The user query uses Drizzle and `eq(users.id, userId)`, so request body, query parameters, and client-provided user ids cannot select another user.
5. The user projection includes id, email, role, name, avatar URL, and creation timestamp only.
6. A missing database user returns `404 User not found` through the centralized error handler.

#### Role-specific profile data and security

1. Candidate users are looked up in the existing `candidate_profiles` table and receive a `profile` object when a profile row exists.
2. Recruiter-specific and admin-specific profile tables are not currently implemented, so those roles return the public user object without a profile property.
3. Password hashes, refresh tokens, and other authentication secrets are not selected or returned.
4. The response is a direct JSON user object, matching the generated client contract for `getMe`.

#### Tests added

The API server test suite verifies that the endpoint rejects unauthenticated requests, uses the JWT subject even when a conflicting query parameter is supplied, includes candidate profile data, excludes sensitive fields, and returns `404` when the authenticated user is absent.

### 3.13 Update user profile endpoint (Task 3.2.2)

The basic profile update endpoint is available at `PUT /api/auth/profile` because the root router is mounted under `/api`.

#### Validation and authorization

1. The route reuses the existing `authenticate` middleware and reads the target user id only from `req.user.id`.
2. `updateProfileRequestSchema` in the shared API Zod package accepts optional `name` and `avatarUrl` fields.
3. Names are trimmed, required to be non-empty when supplied, and limited to 200 characters to match the database column.
4. Avatar values must be valid URLs; `null` is accepted to clear an existing avatar URL.
5. The schema is strict and requires at least one update field, so protected fields such as id, email, role, passwordHash, and createdAt are rejected rather than ignored.

#### Database update and response

1. The route updates only `users.name`, `users.avatarUrl`, and `users.updatedAt`.
2. The Drizzle `where(eq(users.id, userId))` condition scopes the update to the authenticated user.
3. A missing user returns `404 User not found` through the existing error handler.
4. The response returns only id, email, role, name, avatar URL, and creation timestamp.
5. Password hashes, refresh tokens, and other authentication data are never returned or accepted as update fields.

#### Tests added

The API server test suite covers updating name only, avatar URL only, both fields together, unauthenticated requests, invalid names, invalid avatar URLs, and attempts to modify protected fields. The shared API Zod declaration output was rebuilt so the API server consumes the new schema through the existing workspace package boundary.

## 3.14 Candidate profile management (Task 4.1.1)

Candidate profile management is available at `/api/candidates/profile` because
the root router is mounted under `/api`.

### Endpoints and authorization

1. `POST /api/candidates/profile` creates the authenticated candidate's profile.
2. `GET /api/candidates/profile` returns the authenticated candidate's profile.
3. `PUT /api/candidates/profile` applies partial updates to the authenticated
	candidate's profile.
4. All three routes reuse `authenticate` and `authorize("candidate")`; the
	authenticated JWT subject is the only source of profile ownership.
5. Requests cannot provide or change `userId`, `id`, role, or authentication
	fields. Duplicate creation returns `409`, missing profiles return `404`, and
	non-candidate users receive `403`.
6. The response includes the user's identity plus headline, location, phone,
	education, experience, skills, resume and professional URLs, summary,
	availability, salary expectation, and timestamps. `yearsOfExp` is returned
	as a number or `null`, mapped from the database's numeric
	`yearsOfExperience` column.

### Validation and persistence

1. Candidate request schemas use strict Zod validation for phone, location,
	education, experience, and a bounded array of non-empty string skills.
2. `candidate_profiles.skills` remains a typed PostgreSQL JSONB string array.
3. The existing one-to-one `candidate_profiles.user_id` unique index and users
	foreign key are reused.
4. Education and experience are stored as candidate-owned text fields; user
	name, email, and avatar URL are returned through the existing users join
	rather than duplicated in the candidate profile table.
5. Updates set `candidate_profiles.updated_at` and only write supplied fields.
6. Headline, summary, professional URLs, experience years, and availability
	are now included in create/update persistence. Nullable profile fields can
	be cleared by sending `null`; invalid non-empty URLs and invalid years still
	fail schema validation.

### Tests and database migration

The API test command now runs both `register.test.ts` and `candidates.test.ts`.
Candidate profile tests cover successful create/get/update flows, partial
updates, duplicate creation, invalid skills, ownership-field rejection,
authentication, candidate-role enforcement, and missing profiles. The complete
API suite passes with 32 tests.

Drizzle generated `lib/db/drizzle/0000_fuzzy_kid_colt.sql`. This is an initial
full-schema snapshot because the repository had no previous migration history;
it includes the two candidate profile columns and was not applied automatically.

### 3.15 Candidate profile validation schemas (Task 4.1.2)

Candidate profile request validation is defined in
`lib/api-zod/src/candidates.ts` and exported through the existing
`@workspace/api-zod/candidates` package entry point. The existing create and
partial update schemas now share these rules:

1. `headline` is trimmed, required when supplied, and limited to 255 characters.
2. When supplied, `yearsOfExperience` must be a finite, non-negative integer
	from 0 through 100; `null` clears the stored value.
3. `skills` must contain 1 to 100 trimmed, non-empty skill names, each no longer
	than 100 characters; duplicate names are rejected after trimming.
4. `portfolioUrl`, `linkedinUrl`, and `githubUrl` are optional trimmed URLs;
	empty strings and malformed URLs are rejected.
5. Unknown fields remain rejected by the existing strict object schemas, and the
	update schema continues to require at least one supplied field.
6. `summary` and `availability` are trimmed and bounded; nullable headline and
	professional-link fields support clearing values.

Focused schema tests live in
`artifacts/api-server/src/candidate-profile-schema.test.ts`. They cover valid
values, trimming, partial updates, omitted optional fields, invalid experience
values, empty skills, duplicate skills, and valid or invalid URLs. No endpoint,
authentication, database schema, frontend, or dependency changes were made for
this task.

### 3.16 Published jobs listing (Task 4.2.1)

`GET /api/jobs` is public and is registered by the existing `/api` router. It
returns only rows where `jobs.status = 'published'`, joins the existing
`companies` table, and returns `{ jobs, pagination }` with `page`, `limit`,
`total`, and `totalPages` metadata.

The validated query parameters are `page`, `limit` (default 20, maximum 100),
`companyId`, `jobType`, `locationType`, `experienceLevel`, `minSalary`,
`maxSalary`, `skills`, `sortBy`, and `sortOrder`. Sorting is restricted to
`postedAt` or `salary` and `asc` or `desc`; arbitrary column names are rejected.
Salary filtering uses overlap semantics against `salaryMin` and `salaryMax`,
with null bounds treated as open-ended. Skills are matched against the
existing `jobs.skills` JSONB string array and all requested comma-separated
skills must be present.

Focused coverage is in `artifacts/api-server/src/jobs.test.ts` and includes
pagination, every filter and supported sort, invalid queries, empty results,
and protection against returning unpublished jobs. No database schema change
was required.

### 3.17 Single published job details (Task 4.2.2)

`GET /api/jobs/:id` is public and returns details only for published jobs. The
path parameter is validated as a positive integer, and the endpoint atomically
increments the existing `jobs.view_count` column before returning the updated
count. The response includes company information as a nested `company` object.

When a valid candidate JWT is supplied, the endpoint joins `applications` to
`candidate_profiles` by the JWT subject's user ID and returns the application
status for that job. Requests without authentication, or candidates who have
not applied, receive `applicationStatus: null`. Invalid IDs return `400`, and
missing or unpublished jobs return the existing `404` error response.

Focused coverage is in `artifacts/api-server/src/jobs.test.ts` and includes
published, missing, unpublished, invalid-ID, unauthenticated, candidate
without an application, candidate with an application, and view-count
increment behavior.

### 3.18 Saved jobs (Task 4.2.3)

Saved jobs are implemented at `/api/jobs/:id/save` and
`/api/candidates/saved-jobs` using the existing JWT middleware, candidate role
authorization, Drizzle query patterns, and centralized error handler.

#### Database and migration

1. `lib/db/src/schema/core.ts` defines `savedJobs` with `id`, `candidateId`,
	`jobId`, and timezone-aware `createdAt` columns.
2. `saved_jobs.candidate_id` references `candidate_profiles.id`, matching the
	existing applications relationship; `job_id` references `jobs.id`.
3. Both foreign keys cascade on deletion. Candidate and job indexes support
	ownership and join lookups.
4. `saved_jobs_candidate_job_unique` prevents duplicate saves for one
	candidate and job pair.
5. `lib/db/drizzle/0001_saved_jobs.sql` and the Drizzle journal record the
	migration. The schema also exports insert and inferred saved-job types.

#### Endpoint behavior and security

1. `POST /api/jobs/:id/save` requires an authenticated candidate, validates a
	positive integer job ID, verifies the job exists, resolves the candidate
	profile from `req.user.id`, and returns the created saved record with `201`.
2. Duplicate saves return `409 Job already saved`, including a database unique
	violation race-condition fallback.
3. `DELETE /api/jobs/:id/save` deletes only the row matching the authenticated
	candidate profile and requested job. Missing rows return `404`; successful
	deletion returns `{ success: true, message: "Job unsaved" }`.
4. `GET /api/candidates/saved-jobs` uses the existing jobs-list pagination
	defaults and returns `{ jobs, pagination }`. Each result includes saved-row
	metadata and a nested job projection with company, location, type,
	experience, salary, posted, and created dates.
5. No endpoint accepts candidate or user ownership IDs from request bodies or
	query parameters. Unauthenticated users receive `401`, non-candidates
	receive `403`, invalid IDs receive `400`, and missing jobs receive `404`.

#### Tests and migration command

Focused coverage is in `artifacts/api-server/src/saved-jobs.test.ts` and covers
successful saves, duplicate prevention, candidate-scoped unsaving and listing,
unsaving a missing record, unauthenticated access, non-candidate access,
invalid IDs, and nonexistent jobs.

Apply the migration with the repository's configured Drizzle command:

```text
pnpm --filter @workspace/db run push
```

This requires `DATABASE_URL` in the root environment. No frontend files were
changed.

### 3.19 Candidate application list (Task 4.3.2)

Candidate application listing is implemented at
`GET /api/candidates/applications` in
`artifacts/api-server/src/routes/candidates.ts`.

#### Endpoint behavior and security

1. The endpoint requires `authenticate` and `authorize("candidate")`.
2. Candidate ownership is resolved from the JWT subject with
   `candidate_profiles.user_id = req.user.id`; no `candidateId` is accepted
   from query parameters or request bodies.
3. If the authenticated user has no candidate profile, the endpoint returns
   the existing `404 Candidate profile not found` behavior.
4. Results are scoped to `applications.candidate_id` for that profile only.
5. Each item includes application `id`, `status`, `stage`, `appliedAt`,
   `createdAt`, nested job details, and nested company information.
6. Optional filters are `status` and `stage`.
7. `sortOrder` supports `asc` and `desc`; the default is `desc` so newest
   applications appear first.
8. Pagination supports `page` default `1`, `limit` default `20`, maximum
   `100`, and returns `{ page, limit, total, totalPages }`.

#### Validation and tests

1. `lib/api-zod/src/candidates.ts` defines
   `listCandidateApplicationsQuerySchema` with strict Zod validation for
   filters, sort order, and pagination.
2. `lib/api-zod/src/jobs.ts` now also exports the existing
   `getJobParamsSchema` dependency used by `artifacts/api-server/src/routes/jobs.ts`
   so rebuilt `api-zod` declarations continue to satisfy existing job routes.
3. Focused coverage is in
   `artifacts/api-server/src/candidate-applications.test.ts` and covers
   authenticated retrieval, candidate scoping, status filtering, stage
   filtering, sorting, pagination, unauthenticated access, invalid query
   parameters, and missing candidate profiles.
4. Verification run:

```text
pnpm --filter @workspace/api-zod exec tsc -p tsconfig.json
pnpm --filter @workspace/api-server typecheck
pnpm --filter @workspace/api-server test
```

The API server typecheck passed, and the API server test suite passed with
57 tests.

### 3.20 Single candidate application details (Task 4.3.3)

Single application retrieval is implemented at `GET /api/applications/:id` in
`artifacts/api-server/src/routes/candidates.ts`.

#### Endpoint behavior and security

1. The endpoint requires `authenticate` and `authorize("candidate")`.
2. `:id` is validated with `getApplicationParamsSchema` from
   `lib/api-zod/src/candidates.ts`.
3. Candidate ownership is never accepted from the route, query, or body. The
   query joins `applications` to `candidate_profiles` and requires both
   `applications.id = :id` and `candidate_profiles.user_id = req.user.id`.
4. Missing applications and applications owned by another candidate both return
   `404 Application not found`, avoiding ownership disclosure.
5. The response includes application `id`, `status`, `stage`, `appliedAt`,
   `createdAt`, `updatedAt`, `resumeUrl`, and `coverLetter`.
6. The response reuses the application-list job projection and nests company
   information under `job.company`.
7. Interview information is loaded with a left join. Applications without an
   interview return `"interview": null`.
8. Feedback currently uses the existing candidate-visible
   `applications.rejection_reason` column. Rejected applications return that
   value as `feedback`; non-rejected applications return `"feedback": null`.
   Internal fields such as `notes`, `aiScore`, and `aiSummary` are not exposed.

#### Validation and tests

Focused coverage is in `artifacts/api-server/src/candidate-applications.test.ts`
and covers successful detail retrieval, nested job/company details,
applications with and without interviews, rejected and non-rejected feedback,
invalid IDs, nonexistent applications, cross-candidate access, and
unauthenticated access.

Verification run:

```text
pnpm --filter @workspace/api-zod exec tsc -p tsconfig.json
pnpm --filter @workspace/api-server typecheck
pnpm --filter @workspace/api-server test
```

The API server typecheck passed, and the API server test suite passed with
61 tests. No lint script exists in `@workspace/api-server`.

### 3.21 Withdraw candidate application (Task 4.3.4)

Application withdrawal is implemented at `DELETE /api/applications/:id` in
`artifacts/api-server/src/routes/candidates.ts`.

#### Endpoint behavior and security

1. The endpoint requires `authenticate` and `authorize("candidate")`.
2. `:id` is validated with the existing `getApplicationParamsSchema`.
3. The candidate profile is resolved from the JWT subject. The application
	lookup requires both the requested application ID and that profile's ID.
4. Missing applications and applications owned by another candidate return
	`404 Application not found`, matching the existing ownership-hiding
	convention used by the single-application endpoint.
5. Only `applied`, `reviewing`, `shortlisted`, and `interviewing` statuses are
	withdrawable. `offered`, `rejected`, and `withdrawn` return `409 Application
	cannot be withdrawn in its current status`.
6. Withdrawal updates the existing application row to `withdrawn` and refreshes
	`updatedAt`; the row is never physically deleted.
7. A successful request returns `200` with the updated application fields.

#### Validation and tests

Focused coverage is in `artifacts/api-server/src/candidate-applications.test.ts`
and covers successful withdrawal, missing applications, cross-candidate
access, invalid IDs, non-withdrawable applications, and repeated withdrawal of
an already withdrawn application.

Verification run:

```text
pnpm --dir artifacts/api-server typecheck
pnpm --dir artifacts/api-server test -- src/candidate-applications.test.ts
```

The API server typecheck passed, and the test command passed all 66 tests. No
schema or migration change was required because the existing application enum
already includes `withdrawn` and the table already has `updatedAt`.

## 3.22 Frontend Sign-In Integration

The candidate frontend sign-in form in `artifacts/maqbool/src/pages/auth.tsx`
now calls `POST /api/auth/login` through the existing `AuthProvider` in
`artifacts/maqbool/src/lib/auth.tsx`. It sends the entered email and password
as JSON with `Content-Type: application/json`. The API base is
`VITE_API_BASE_URL`, defaulting to the existing same-origin `/api` convention;
set it to the backend origin plus `/api` when the frontend and API are hosted
separately. Browser authentication uses HttpOnly access and refresh cookies;
the frontend sends requests with `credentials: "include"` and does not persist
token values in localStorage. The `AuthProvider` restores the session with
`GET /api/auth/me`, attempts one refresh after an access-token `401`, and
provides the authoritative user and role to the protected route gates.

The sign-in form routes recruiters to `/recruiter/dashboard` and candidates to
`/candidate/dashboard`. The provider also owns registration and logout.
Authentication errors and network failures are surfaced through the existing
form/page behavior.

### 3.23 Candidate profile page integration

The candidate profile page in
`artifacts/maqbool/src/pages/candidate/profile.tsx` now uses the authenticated
user from `AuthProvider` for identity and calls
`GET /api/candidates/profile` only after the candidate-role route gate passes.
`artifacts/maqbool/src/lib/candidate-profile-api.ts` uses the existing
`customFetch` client with the configured API base and cookie credentials. Its
candidate-specific React Query key and abort signal prevent cross-user cache
reuse and allow unmounted requests to be cancelled.

The page renders the real user name/email and profile headline, location,
experience, education, skills, summary, availability, and portfolio, LinkedIn,
and GitHub links. Missing fields have explicit empty states. The profile's
actual `experience` and `education` fields are database text values, despite
the generated OpenAPI client describing arrays; the focused frontend type
models the implemented route's response rather than asserting the stale array
shape. A missing profile receives a `404` state and can be initialized with
`POST /api/candidates/profile`. Headline and summary edits persist using `PUT`.
`401`/`403` responses sign out and return to the auth page; other server and
network errors show a retry action. No mock candidate or application fallback
is used.

## 3.24 Shared Inbox, conversations, and notification delivery

The backend now extends the existing shared Inbox contract; it does not add a
separate recruiter or candidate messaging system. The implementation uses
Drizzle schema definitions in `lib/db/src/schema/core.ts`, migration
`lib/db/drizzle/0010_shared_inbox_outbox.sql`, the shared route module
`artifacts/api-server/src/routes/inbox.ts`, and the workflow services in
`artifacts/api-server/src/services/`.

### Persistence and authorization

1. `conversations` associates one conversation with an application and records
   its candidate and recruiter users. A unique application index prevents
   parallel conversations for the same application.
2. `messages` stores sender, content, timestamp, conversation, and a required
   idempotency key. Database uniqueness on `(sender_user_id, idempotency_key)`
   prevents duplicate messages; changed content or conversation on key reuse
   is rejected. Message content is constrained to 1–5000 non-whitespace
   characters.
3. `message_read_receipts` stores reader and read timestamp, with a unique
   `(message_id, reader_user_id)` constraint. A participant can mark received
   messages read; own messages are not marked recipient-read. Repeating the
   operation leaves the receipt unchanged.
4. Candidate access is derived from the authenticated user and their own
   application. Recruiter access is derived through application → job →
   company and requires an active company membership with the existing
   `messages.manage` capability. Conversation lookups conceal unauthorized
   resources as not found. No global candidate directory access is granted.

### API

All routes are mounted beneath `/api` and require authentication:

| Method and path | Behavior |
| --- | --- |
| `GET /api/conversations` | Lists only conversations authorized for the caller. |
| `POST /api/conversations` | Creates or returns the application-linked conversation for an authorized participant. |
| `GET /api/conversations/:conversationId` | Retrieves an authorized conversation. |
| `GET /api/conversations/:conversationId/messages?limit=&beforeId=` | Retrieves paginated history. |
| `POST /api/conversations/:conversationId/messages` | Creates a message; requires `Idempotency-Key`. |
| `POST /api/conversations/:conversationId/read` | Creates idempotent read receipts for received messages. |
| `GET /api/notifications?limit=&beforeId=` | Lists the authenticated user's Inbox notifications. |
| `POST /api/notifications/:notificationId/read` | Marks an owned notification read. |
| `POST /api/notifications/read-all` | Marks the authenticated user's notifications read. |
| `GET /api/notifications/delivery?limit=&beforeId=` | Lists delivery state for the authenticated user's notifications. |

Request bodies and query parameters use the shared Zod contracts exported by
`lib/api-zod`. Message creation returns `201` for a new message and `200` for
an identical idempotent replay. The conversation creation route similarly
returns `201` when created and `200` when it already exists.

### Notification generation and delivery

1. `notifications` is the persisted shared Inbox, with read state kept
   separately from delivery state.
2. `notification_outbox` is written in the same database transaction as its
   source event. Unique idempotency keys and source-specific unique indexes
   prevent duplicate deliveries. Each row records pending/delivered/failed
   state, attempt count, last attempt, delivered time, last error, and next
   retry time.
3. New messages enqueue a notification for the other conversation participant.
   Application creation notifies active company members with
   `applications.view`; successful application status transitions notify the
   candidate through the existing centralized transition workflow. Offer
   events use the `offer_received` notification type.
4. The dispatcher runs at startup and every five seconds. It claims rows with
   row-level locking, materializes each delivery into the shared Inbox
   transactionally, and retries failures with exponential backoff capped at
   one hour. Unique source/idempotency keys make retries safe. Delivery is
   internal Inbox delivery only; no email or push provider is configured.
5. Notification enqueue failure rolls back the related message or application
   transition. Failed application transitions do not create notifications.

### Verification and remaining work

Focused coverage is in `artifacts/api-server/src/inbox-workflow.test.ts`,
`artifacts/api-server/src/notification-workflow.test.ts`, and
`artifacts/api-server/src/application-workflow.test.ts`. It covers
application-derived authorization, candidate/recruiter ownership, message
pagination and idempotency, concurrent duplicate requests, read-receipt
idempotency, notification rollback and retry, status notifications, and
failed transitions.

Verified in this implementation run:

```text
pnpm --filter @workspace/api-server test       # 158 passed, 0 failed
pnpm --filter @workspace/api-server typecheck  # passed
pnpm --filter @workspace/api-server exec tsx --test src/saved-jobs.test.ts
                                                # 7 passed, 0 failed
git diff --check                               # passed
```

Migration generation succeeded, but the migration was not applied. The
available Drizzle migration check could not connect because the configured
environment selected AWS Data API settings with no database name. Apply
`0010_shared_inbox_outbox.sql` through the project's configured deployment
migration process before relying on these endpoints in an environment.
The supported frontend integrations are documented in Section 12. A distinct
bulk status-update messaging endpoint is not part of this implementation.

The implementation exposed and corrected a backend projection/update gap:
the route previously returned only identity, location, skills, and basic
timestamps despite the profile table holding additional fields. Candidate
profile GET/POST/PUT now return/store the supported profile values. No
candidate-profile React test runner is configured; the frontend is verified
with typecheck/build, while route behavior and schema validation are covered
by the API server tests. An authenticated browser smoke test still requires a
running backend with a configured database and candidate account.

### 3.24 Candidate application resume source

The apply page now reads the authenticated candidate's profile using the
existing `GET /api/candidates/profile` API and shows that profile's saved
resume. A missing profile or resume blocks the flow and directs the candidate
to their profile. An invalid saved URL is surfaced before continuing.

The review step submits to the existing `POST /api/jobs/:id/apply` endpoint
using cookie authentication. The browser sends only the optional cover letter:
it does not submit a candidate ID or resume URL. The endpoint loads the
candidate profile by the authenticated session's user ID and copies its latest
resume URL into the application, preventing stale frontend values and
cross-candidate resume selection. The route rejects missing, blank, malformed,
or non-HTTP(S) resume references with `422` before inserting an application.
No database/API schema changes were needed; duplicate checks, applied status
and stage, and cover-letter storage remain on the existing code path.

Focused route tests verify application resume selection from the profile,
updated profile resume selection on a later submission, rejection of
client-provided resume URLs, and rejection of missing/invalid profile
references. The frontend validates the flat application object returned with
HTTP `201 Created`, including its positive numeric `id`, before changing to
the existing success step. Success navigation preserves the job ID in the
apply route and carries the returned application ID as
`?applicationId=:id`; malformed responses and failed requests stay on the
review step and use its inline error state. A synchronous pending guard blocks
duplicate submissions. Frontend flow tests cover the backend response shape,
201 success/navigation, request failure, and missing application IDs.
Job-detail/job-list integration remains outside this change.

### 3.25 Candidate resume upload and profile import

The candidate profile page opens a browser file picker from its **Upload
resume** / **Update resume** control. It accepts PDF and DOCX files up to 5MB
and sends multipart data to the authenticated
`POST /api/candidates/parse-cv` endpoint. The prior
`POST /api/candidates/profile/resume` endpoint remains supported by the same
handler. Both require the candidate role, validate the file extension and
signature, extract document text, store the original file using the existing
private S3-compatible storage, and update only the profile's protected
`resumeUrl`.

Parsed suggestions are restricted to fields displayed on the candidate
profile page and accepted by its existing profile update contract:
`headline`, `location`, `education`, `experience`, `skills` (`string[]`),
`summary`, `yearsOfExperience`, `availability`, `portfolioUrl`, `linkedinUrl`,
and `githubUrl`. The profile GET response names the years field `yearsOfExp`;
the update and parse shapes use `yearsOfExperience`. Authenticated-user
`name`, `email`, and `avatarUrl` are not parsed. Neither `phone` (not displayed
on this page) nor database-only fields such as `address` and
`salaryExpectation` are included.

The endpoint returns the suggestions separately from `resumeUrl`; it does not
write parsed profile fields. The profile page presents editable inputs for
every returned value, shows existing values when a suggestion conflicts, and
submits only the reviewed suggestions through the existing
`PUT /api/candidates/profile` endpoint after candidate confirmation. Missing
fields are omitted from that update and remain unchanged. The resume URL
continues to point to the stored document and remains the source used by job
applications. Scanned/image-only resumes need OCR and are not currently
parsed.

The API already includes `pdf-parse` and `mammoth` for local extraction and
has no AI provider integration. This implementation adds no AI dependency or
key; a future AI-backed extractor would need a backend-only provider client
and server-side API key.

`GET /api/candidates/profile/resume/:resumeId` authenticates the candidate,
checks that the requested resume ID matches that candidate profile's current
resume, then reads from private storage. In development, the API stores files
under `.local-data/candidate-resumes` relative to the API server working
directory (or `RESUME_STORAGE_DIR`) and partitions them by candidate ID. In production, it uses S3-compatible object storage and
requires `RESUME_S3_BUCKET`, `RESUME_S3_ACCESS_KEY_ID`, and
`RESUME_S3_SECRET_ACCESS_KEY`; `RESUME_S3_ENDPOINT` is optional for compatible
providers and `RESUME_S3_REGION` defaults to `us-east-1`. Credentials must only
be set on the API server, never in frontend environment variables. Resume
downloads remain authenticated and owner-checked; no object-store URL is
exposed and no database migration is needed.

Route tests cover PDF and DOCX signature validation, candidate authentication,
protected downloads, exact field mapping, preservation of missing values,
reviewed profile updates/refetch, and empty extraction. They use an in-memory
database, mock storage, and an injected text reader; a live upload smoke test
still requires configured S3-compatible credentials and an authenticated API.
The frontend package has no React component test runner configured, so review
control behavior is validated by workspace typechecking and the production
build rather than a browser component test.

Verification for this change: all 73 API-server tests passed, workspace
typechecking passed, and the API-server and candidate frontend production
builds passed. Vite emitted existing sourcemap-resolution notices and a
large-chunk warning. The full workspace build remains blocked by the unrelated
mockup-sandbox build's required `PORT` and `BASE_PATH` environment variables.

### 3.26 Recruiter applicant management

The recruiter applicant-management APIs are mounted behind
`RECRUITER_LIVE_ENABLED` and require recruiter authentication. Read operations
join each application to a job and an active company membership with
`applications.view`; mutations use `transitionApplication` and require the
company membership's `applications.manage` capability. Candidate visibility
is derived only from applications to jobs owned by a company. Candidate
profiles and application aggregates never include another company's
applications.

#### Listing and candidate projections

`GET /api/recruiter/jobs/:jobId/applicants` verifies that the requested job is
owned by a company where the recruiter has an active `applications.view`
membership, then returns its applicants. `GET /api/recruiter/applications`
supports the same query controls and an optional `jobId`:

| Parameter | Accepted values / behavior |
| --- | --- |
| `page` | Positive integer; defaults to `1`. |
| `limit` | Integer from `1` through `100`; defaults to `20`. |
| `status` | Existing application status enum. |
| `jobId` | Optional positive job ID, scoped to a company membership. |
| `search` | Optional text up to 200 characters; searches candidate name/headline/skills and job title. |
| `sortBy` | `appliedAt` (default), `updatedAt`, or candidate `name`. |
| `sortOrder` | `asc` or `desc` (default `desc`). |

Both return `{ applications, pagination }`; each application includes its
status/stage, timestamps, cover letter, safe candidate summary, job title, and
company. `GET /api/recruiter/candidates` adds `jobId`, `stage`, and `status`
filters to the same search/pagination/sort controls. Its candidates include an
application count and latest applied timestamp. `GET
/api/recruiter/candidates/:candidateId` returns the company-visible profile
and only that candidate's applications to jobs owned by the recruiter's
company.

#### Application detail, event history, and resumes

`GET /api/recruiter/applications/:applicationId` returns the authorized
candidate profile, job and company, application status/stage, cover letter,
rejection reason, stored internal notes, stored AI score/summary when present,
interviews, and all application events. `resumeUrl` is either `null` or the
protected `/api/recruiter/applications/:applicationId/resume` endpoint; the
stored candidate resume URL is not included in the detail payload.

The current schema stores interview scheduling/status fields but has no
screening-response or interview-result/feedback records. The detail endpoint
does not fabricate those fields or return empty placeholders for nonexistent
records. The existing events endpoint remains paginated. Resume access
revalidates company application ownership; internal stored resumes are
downloaded through the private resume storage using the candidate owner ID.

#### Pipeline and comparison

`GET /api/recruiter/pipeline` returns `statusCounts` keyed by application
status and `stages`, an array containing `{ stage, count, applications }`.
Each stage entry includes authorized application summaries with candidate and
job projections. An optional `jobId` is validated against active company
membership. The current implementation retrieves all matching application
summaries in one scoped query; very large-company pagination/virtualized stage
loading is a future UI/performance follow-up.

`POST /api/recruiter/applications/compare` accepts
`{ "applicationIds": [1, 2] }` with 2–10 unique positive IDs. All IDs must
resolve to applications belonging to jobs owned by the recruiter's company;
any missing or out-of-scope ID returns the same `404` error. The response is
`{ "applications": [...] }` in request order, with normalized candidate,
application status/stage, stored AI evaluation if present, and job summary.
Resume links and private application notes are not part of comparison data.

#### Single and bulk mutations

- `PATCH /api/recruiter/applications/:applicationId/status` accepts
  `{ "status": "reviewing" }`. Shortlisting and rejection use the supported
  `shortlisted` and `rejected` statuses.
- `PATCH /api/recruiter/applications/:applicationId/stage` accepts
  `{ "stage": "screening" }`.
- `PATCH /api/recruiter/applications/bulk/status` accepts
  `{ "applicationIds": [1, 2], "status": "reviewing" }`.
- `PATCH /api/recruiter/applications/bulk/stage` accepts
  `{ "applicationIds": [1, 2], "stage": "screening" }`.

The recruiter application transition graph remains `applied` → `reviewing`
or `rejected`; `reviewing` → `shortlisted` or `rejected`; `shortlisted` →
`interviewing` or `rejected`. Sending an offer is the only supported
`interviewing`/other eligible status → `offered` transition.
Candidate withdrawal remains limited to the existing candidate-only workflow.
Recruiter pipeline stages follow `applied` → `screening` → `interview` →
`decision` → `offer` → `hired`; a nonterminal stage may move to `rejected`.
Terminal `hired` and `rejected` stages cannot transition further.

Each single update and each bulk item runs through the same transactional
workflow: the application row is locked, company membership and capability
are checked, the transition is validated, and the update and event insert
commit together. Status events use `status_changed`; stage events use
`stage_changed` with `{ "previousStage": ..., "newStage": ... }` metadata.
Bulk items commit independently so one invalid, unauthorized, stale, or
duplicate ID does not roll back other successful IDs. The first occurrence of
a duplicate ID is processed; later occurrences appear in
`failedApplications` with `DUPLICATE_APPLICATION_ID`. Bulk responses include
`applications`, `succeededApplicationIds`, and `failedApplications` entries
containing `applicationId`, `code`, and `message`.

The event enum extension is in
`lib/db/drizzle/0008_recruiter_application_stage_history.sql`; no new tables
or candidate/application columns were needed. Apply migrations with
`pnpm --filter @workspace/db run push` using the configured `DATABASE_URL`.

Focused coverage is in `artifacts/api-server/src/recruiter-applications.test.ts`,
`application-workflow.test.ts`, and `recruiter-phase0.test.ts`. It covers
company scope, job ownership, candidate-derived visibility, application
detail/resume protection, pagination/filter/sort validation, pipeline counts,
comparison authorization, valid/invalid transitions, event recording,
partial bulk failures, duplicate IDs, and concurrent transitions.

## 3.27 Recruiter Dashboard and Record-Page API Integration

The recruiter dashboard uses `GET /api/recruiter/dashboard`. It returns
`activeJobs`, `totalApplications`, distinct `totalCandidates`,
`pendingReviews`, upcoming `scheduledInterviews`, `openOffers`, and
`pipelineByStage`. Counts are database aggregates over every company for
which the authenticated recruiter has an active membership with
`applications.view`; they are not derived from a paginated list response.
Pending review means applications with status `applied` or `reviewing`.
Scheduled interviews are future scheduled interviews excluding completed and
cancelled records. All stage keys are returned, including zero-count stages.
The recruiter router remains behind `RECRUITER_LIVE_ENABLED`.

The dashboard, candidate directory/profile and command-palette search, job
list, job applicants, application detail, pipeline, comparison, and supported
bulk actions use the authenticated API client, Zod response validation, and
React Query. Search and pagination are passed to their existing
company-scoped endpoints.
Application mutations invalidate dashboard, pipeline, application, and
candidate query families; job authoring invalidates recruiter job/dashboard
queries. Invalid IDs show not-found states, while API failures show explicit
errors and retry actions. No production fixture fallback is used.

Candidate visibility remains application-derived: recruiter candidate list
and profile projections only include candidates with applications to jobs in
authorized companies. Resume downloads continue through the existing
protected application-resume endpoint. No global-candidate or sourced-lead
endpoint was introduced. The application detail and final-decision pages
consume the protected application detail endpoint. Recruiter offer screens now
use the protected offer endpoints.

Interview listing/scheduling, interview question/feedback persistence,
messaging, and event-backed activity feeds remain
backend dependencies. Interview list, question, feedback, and decision screens
display explicit unavailable states rather than fixture interview/application/
candidate records or simulated decisions. Interview question/feedback workflows still require their own authorized
endpoints and are not represented as persisted functionality. Conversation,
message, read-receipt, notification, and application status-notification
functionality is described in Section 12.
Reports display available aggregate data only; unsupported metrics are not
fabricated.
Unused recruiter job, candidate, application, interview, dashboard-stat, and
interview-question fixture arrays and their record types were removed from the
frontend mock-data module after their consumers were migrated or gated.

Dashboard route coverage is in
`artifacts/api-server/src/recruiter-applications.test.ts`. Validation for this
implementation: all 129 API-server tests passed, workspace typechecking
passed, and the recruiter frontend production build passed. Vite emitted
existing sourcemap-resolution notices and a large-chunk warning.

## 4. Completion Boundary Through Phase 4.3.4

### Completed

- Core Drizzle/PostgreSQL schema definitions for users, candidates, companies, company members, jobs, applications, and interviews.
- Database enums, foreign keys, delete behavior, uniqueness constraints, indexes, generated insert schemas, and inferred types.
- Express application entry point and middleware stack.
- JWT authentication middleware and role-based authorization.
- Structured Pino logging with credential redaction.
- Environment loading and startup validation.
- Authentication dependencies from task 3.1.1.
- Password, access-token, and refresh-token utilities from task 3.1.2.
- User registration endpoint from task 3.1.3.
- User login endpoint from task 3.1.4.
- User logout endpoint from task 3.1.5.
- Refresh token endpoint from task 3.1.6.
- Get current user endpoint from task 3.2.1.
- Update user profile endpoint from task 3.2.2.
- Candidate profile management endpoints from task 4.1.1.
- Candidate profile page integration with `/api/auth/me` session state and
  `/api/candidates/profile`.
- Published jobs listing endpoint from task 4.2.1.
- Single published job details endpoint from task 4.2.2.
- Saved jobs endpoints from task 4.2.3.
- Candidate application list endpoint from task 4.3.2.
- Single candidate application details endpoint from task 4.3.3.
- Candidate application withdrawal endpoint from task 4.3.4.
- Recruiter job applicant listing, application detail, company-scoped
  candidate list/profile, pipeline aggregation, candidate comparison, and
  single/bulk status and stage mutations.
- Recruiter dashboard aggregate counts and the supported candidate, job,
  application, pipeline, comparison, and bulk-action page integrations,
  including the recruiter application detail route.

### Not yet implemented

Interview scheduling and feedback, recruiter messaging, offer UI integration,
event-backed recruiter activity, extended report aggregates, billing, and
broader tenant-isolation end-to-end verification remain planned.

## 5. Source Reference

- `lib/db/src/schema/core.ts`
- `lib/db/src/schema/index.ts`
- `lib/db/src/index.ts`
- `artifacts/api-server/src/index.ts`
- `artifacts/api-server/src/app.ts`
- `artifacts/api-server/src/config/index.ts`
- `artifacts/api-server/src/lib/auth.ts`
- `artifacts/api-server/src/lib/refresh-token-store.ts`
- `artifacts/api-server/src/routes/auth.ts`
- `artifacts/api-server/src/register.test.ts`
- `lib/api-zod/src/auth.ts`
- `lib/api-zod/package.json`
- `artifacts/api-server/src/lib/logger.ts`
- `artifacts/api-server/src/middlewares/auth.ts`
- `artifacts/api-server/src/middlewares/error.ts`
- `artifacts/api-server/src/routes/index.ts`
- `artifacts/api-server/src/routes/jobs.ts`
- `artifacts/api-server/src/jobs.test.ts`
- `artifacts/api-server/src/saved-jobs.test.ts`
- `artifacts/api-server/src/candidate-applications.test.ts`
- `lib/db/drizzle/0001_saved_jobs.sql`
- `artifacts/api-server/package.json`
- `lib/api-zod/src/jobs.ts`
- `lib/api-zod/src/candidates.ts`
- `.env.example`

## 6. Candidate Job Search Query Parameters

The candidate job list uses the existing `GET /api/jobs` endpoint. The list
query schema is defined in `lib/api-zod/src/jobs.ts`, and the endpoint applies
these parameters in the Drizzle query in `artifacts/api-server/src/routes/jobs.ts`:

| Parameter | Accepted values / behavior |
| --- | --- |
| `page` | Positive integer; defaults to `1`. |
| `limit` | Integer from `1` through `100`; defaults to `20`. |
| `companyId` | Positive database company ID. |
| `search` | Optional text up to 200 characters; substring-matches job title, company name, and serialized skills. |
| `location` | Optional text up to 255 characters; substring-matches location, with `remote` also matching remote location type. |
| `jobType` | `full_time`, `part_time`, `contract`, or `internship`. |
| `locationType` | `remote`, `hybrid`, or `onsite`. |
| `experienceLevel` | Optional text up to 100 characters; matched against the stored varchar value. |
| `minSalary`, `maxSalary` | Non-negative integer bounds; the minimum must not exceed the maximum. |
| `skills` | Comma-separated skill names, maximum 20; JSONB containment requires every requested skill. |
| `sortBy` | `postedAt` (default) or `salary`. |
| `sortOrder` | `asc` or `desc` (default `desc`). |

Salary filtering uses overlapping ranges: a posting matches a requested minimum
when its maximum is at least that minimum, and matches a requested maximum when
its minimum is at most that maximum. A missing salary endpoint is retained as
unknown for that endpoint rather than silently excluding the job. Count and
page queries use the same predicates, and pagination returns `{ jobs,
pagination: { page, limit, total, totalPages } }`.

The candidate page sends the current filters and sort selection to the API,
uses a page size of 20 by default, and exposes page-size choices up to the
backend maximum of 100. React Query keys include every request parameter.
Changing a filter, search, location, or sort order resets pagination to page 1.
The company control accepts the numeric company ID because there is no company
directory endpoint to resolve an arbitrary company name to an ID. Filter and
pagination state is synchronized with the URL: `q` maps to API parameter
`search`, and unrelated URL parameters are preserved.

Before querying, the page validates pagination, company IDs, search/location
lengths, job and location types, experience text, salary bounds, skills, and
sorting against the API schema. Invalid parameters block the request and show
field-specific explanations; resetting them preserves valid filters. Initial
loads show skeleton cards. Filter changes keep the prior cards visible with an
updating indicator, but a failed request for the new filters replaces those
stale cards with an error and Retry action. Background refresh errors keep the
current result set visible. One automatic React Query retry is configured.
Successful empty responses distinguish no published jobs, no filter matches,
and a valid page number with no rows because the result set changed.

Implementation and verification steps for this feature:

1. Confirmed the `jobs` JSONB skills, salary, company, posting-date, experience,
   job-type, and location-type fields in the existing schema.
2. Reused and tightened the existing Zod schema and `/jobs` Drizzle route;
   no endpoint or dependency was added.
3. Replaced the candidate client’s all-pages fetch with a single paginated
   request carrying the active query parameters.
4. Connected the candidate search/filter/sort/page controls to React Query and
   reset page state on changes.
5. Added route tests for default pagination, query acceptance/validation,
   combined-filter count predicate reuse, empty results, and published-only
   results. No database-backed integration fixture or React component test
   framework is configured in this repository.
6. Added focused frontend unit tests for URL validation/correction, valid filter
   and pagination changes, and loading/error/empty/results view-state selection.
7. Added explicit loading, empty, invalid-query, background-refresh, and retry
   presentation without changing the API contract or adding dependencies.
8. Verified the candidate frontend type-check/build, focused frontend query
   tests, and existing jobs API contract tests.

## 7. Candidate Job Bookmark Integration

The candidate job list, job detail, and saved-jobs page use persisted saved-job
records from the authenticated API. The implementation uses the existing
`authenticatedApiRequest` helper, which shares the existing API client's fetch
and session-refresh behavior; no second client or dependency was added.

1. `POST /api/jobs/:id/save` saves a job and
   `DELETE /api/jobs/:id/save` removes it. Both authenticated candidate-only
   routes already exist in `artifacts/api-server/src/routes/jobs.ts`.
2. `GET /api/candidates/saved-jobs?page=N&limit=100` supplies the saved state.
   The frontend validates the paginated `{ jobs, pagination }` response and
   loads all pages; each saved row includes the saved record ID, job ID, save
   timestamp, and the partial nested job fields returned by the backend.
3. Job-list cards and job detail determine whether a job is saved by matching
   its ID against the saved-jobs query. The saved-jobs screen renders the
   nested job from that same query. There is no client-only saved-state array
   or optimistic toggle.
4. Successful save/unsave mutations invalidate the candidate's
   `["saved-jobs", candidateId]` query, the matching
   `["candidate-job", jobId, candidateId]` detail query, and the `["jobs"]`
   prefix so all matching active list queries refetch. Failed mutations show
   an error toast and preserve the backend-derived status.
5. Bookmark controls are disabled while saved status is loading/unknown or a
   mutation is pending. The saved-jobs query also displays retry/error states
   in the list, detail, and saved-jobs views. The job-alert controls remain
   local mock state because the backend has no job-alert endpoint.
6. Updated the OpenAPI paths and saved-jobs response schema to match the
   existing runtime routes and pagination payload; generated API-client and
   Zod outputs are kept aligned with that contract.

Focused validation included the candidate frontend type-check, candidate job
API/query tests, and the existing backend saved-jobs route tests.

## 8. Candidate Applications Dashboard Integration

The candidate dashboard now reads its application data from
`GET /api/candidates/applications` using the existing authenticated API client
and cookie refresh flow.

1. `artifacts/maqbool/src/lib/candidate-applications-api.ts` validates the
   backend's paginated `{ applications, pagination }` response. Each list item
   uses its application `id`, `status`, `stage`, `appliedAt`, `createdAt`, and
   nested `job` fields including `title`, `location`, and `company.name` /
   `company.logoUrl`.
2. The service requests 100 items per page and loads each backend page so
   dashboard totals include all applications. It rejects malformed responses
   and totals that change during a multi-page load.
3. `artifacts/maqbool/src/lib/use-candidate-applications.ts` provides the
   React Query hook. Its `["candidate-applications", candidateId]` key scopes
   cached results per authenticated candidate and matches the submit flow's
   invalidation.
4. The dashboard renders the backend job, company, status, date, progress, and
   summary data. Job links retain their existing job IDs, while the application
   action navigates with the backend application ID to the candidate detail
   route. The dashboard does not combine list data with mock application or
   interview records.
5. The detail route calls the candidate-owned `GET /api/applications/:id`
   endpoint, displays interview information only when present, and displays
   feedback only for rejected applications.
6. Loading uses application-card skeletons; empty results retain the Browse
   jobs action; failures show a generic retryable message. Unauthorized
   requests continue through the shared refresh/session-expiration behavior.
7. API contract tests cover optional logo/date fields, malformed pagination,
   loading multiple pages, and inconsistent totals. No frontend test runner or
   component-test framework is configured in the package.
8. The dashboard renders the Withdraw Application action only for the exact
   backend statuses `applied`, `reviewing`, `shortlisted`, and `interviewing`.
   It uses a reusable status utility, confirms the job and company before
   sending `DELETE /api/applications/:id`, and disables withdrawal controls
   while the request is pending.
9. The withdrawal service validates the returned application ID and
   `withdrawn` status. On success, the mutation invalidates the candidate
   applications, application details, and candidate job detail query keys;
   the application stays in history and displays the refreshed backend status.
10. A `409` refreshes those affected queries and displays a specific stale-status
    message. `401`, `404`, and network/server failures receive user-safe error
    feedback; failed requests do not optimistically change application data.
    API tests cover exact eligibility comparisons and one DELETE request with
    the requested ID.

## 9. Recruiter Job Authoring, Versioning, and Publication

The recruiter job API is implemented in
`artifacts/api-server/src/routes/recruiter.ts` and is mounted only when
`RECRUITER_LIVE_ENABLED` is enabled. All recruiter job reads and mutations
resolve the active company from the authenticated user's active membership;
clients cannot assign a `companyId` or creator identity. The public
`GET /api/jobs` and `GET /api/jobs/:id` routes remain published-only candidate
discovery/detail APIs.

### Endpoints

| Method and path | Behavior |
| --- | --- |
| `GET /api/recruiter/jobs` | Paginated active-company jobs; supports `page`, `limit`, `status`, and title/department `search`. |
| `POST /api/recruiter/jobs` | Creates a company-owned draft at version `1`. |
| `GET /api/recruiter/jobs/:jobId` | Returns an authorized company's job, including status and version. |
| `PUT /api/recruiter/jobs/:jobId` | Updates job fields; requires `expectedVersion`. Status and ownership fields are not accepted. |
| `POST /api/recruiter/jobs/:jobId/publish` | Validates and publishes a draft. |
| `POST /api/recruiter/jobs/:jobId/unpublish` | Returns a published job to draft. |
| `POST /api/recruiter/jobs/:jobId/close` | Closes a published job. |
| `POST /api/recruiter/jobs/:jobId/reopen` | Explicitly reopens a closed job after publication validation. |
| `GET /api/jobs/:jobId/screening-questions` | Returns the authorized job's persisted screening questions in display order. |
| `POST /api/jobs/:jobId/screening-questions` | Adds a bulk question set; may include `expectedVersion`. |
| `PUT /api/jobs/:jobId/screening-questions` | Replaces, edits, removes, and reorders a question set atomically; may include `expectedVersion`. |
| `DELETE /api/jobs/:jobId/screening-questions/:questionId` | Deletes a question after verifying the job's company authorization. |

Job and question operations use the existing recruiter error envelope:
`{ "error": { "code", "message", "details" } }`. Stale versions return `409`
with `JOB_STALE`; invalid status changes return `409` with
`JOB_INVALID_TRANSITION`; publication failures return `422` with
`JOB_PUBLICATION_INVALID` and a field-keyed `errors` list. Unauthorized or
cross-company job IDs return `404`.

### Schema and migration

Migration `lib/db/drizzle/0006_mysterious_surge.sql` adds the positive integer
`jobs.version` column, defaulting existing and new rows to `1`, plus a
`jobs_version_positive` database check. It also adds nullable
`jobs.closed_at`; the existing `jobs.posted_at` field records the current
publication time. The existing company foreign key remains the ownership
source, and the existing screening-question table remains independent from
AI-generated interview questions. Its foreign key cascades question deletion
when a job is deleted.

### Versioning and status policy

Updates require the version read by the client. A changed update atomically
checks the expected version and increments it; stale writes return `409`.
Unchanged job updates return the current job without incrementing. Question
create/update/delete/reorder operations also increment the parent job version
in the same transaction. Screening-question replacement updates persisted
records in place when IDs are supplied, removes omitted records, and accepts a
reordered `order`; bulk replacement and creation are transactional. Choice
questions require at least two unique, non-empty options, while other question
types reject options.

The centralized transition service permits `draft -> published` only after
validation, `published -> draft` through unpublish, `published -> closed`,
and `closed -> published` only through the explicit reopen operation.
Publishing and reopening set `posted_at`, clear `closed_at`, and increment the
version. Unpublishing clears both timestamps; closing sets `closed_at`.
General job updates cannot set status. The existing `paused` enum value is
preserved for compatibility but no new pause transition is exposed. Candidate
application submission continues to require `published`; closing does not
reject or otherwise alter existing applications.

Publication validation is reusable and reports missing/blank title or
description, invalid company association, absent employment/workplace type,
missing onsite/hybrid location, and malformed screening questions/options.
The company association is additionally enforced by the existing database
foreign key and active-company authorization.

### Tests, verification, and frontend integration

`artifacts/api-server/src/recruiter-jobs.test.ts` covers initial version,
changed and unchanged updates, stale update rejection, invalid publication,
publish/close/reopen, and rejected closed-to-publish transitions.
`artifacts/api-server/src/recruiter-screening-questions.test.ts` covers
question persistence, ordering/replacement/deletion, invalid configurations,
transaction rollback, and tenant authorization.

Verification:

```text
pnpm run typecheck:libs
pnpm --filter @workspace/api-zod exec tsc --noEmit -p tsconfig.json
pnpm --filter @workspace/api-server typecheck
pnpm --filter @workspace/api-server test
```

At the time of this Phase 2 backend implementation, the API server suite
passed 117 tests and API Zod/API server typechecks passed. The migration was
generated but not applied to a live database; deployers must apply pending
migrations before enabling recruiter job authoring. The job authoring UI was
subsequently wired to these endpoints; current recruiter UI integrations and
validation are documented in Section 3.27.

## 10. Application Event History and Protected Recruiter Projections

The application-history and recruiter projection APIs are mounted alongside
the existing recruiter routes when `RECRUITER_LIVE_ENABLED` is enabled. The
candidate-facing application submission and withdrawal endpoints retain their
existing paths and response shapes.

### Database and transition service

Migration `lib/db/drizzle/0007_application_event_history.sql` adds the
`application_event_type` enum and `application_events` table. Events store the
application, type, previous/new status, actor, optional JSON metadata, and
creation time. The application/time and actor columns are indexed. Foreign
keys restrict deleting an application or actor that has recorded history.
Normal application operations only insert events; they do not update or
delete historical rows.
No synthetic events are backfilled for applications that predate this
migration: their earlier status transitions and actor history cannot be
reconstructed reliably, so persisted history starts when this feature is
deployed.

`artifacts/api-server/src/services/application-workflow.ts` owns application
submission and status transitions. Submission inserts its `application_created`
event in the same transaction as the application. Candidate withdrawal and
recruiter transitions use the same service; transitions lock the application
row, check the existing lifecycle, update only the expected prior status, and
insert a `status_changed` event atomically. Candidate withdrawal retains the
existing allowed states (`applied`, `reviewing`, `shortlisted`, and
`interviewing`). Recruiter status transitions permit the forward review
workflow with rejection from active stages. Offer-specific status changes use
the same centralized service with an internal offer action and append
offer-specific events; generic application status routes cannot create or
resolve offers. Invalid transitions and permission failures create no event.

### Protected API endpoints

| Method and path | Behavior |
| --- | --- |
| `GET /api/recruiter/applications` | Paginated applications visible through active company memberships with `applications.view`. |
| `PATCH /api/recruiter/applications/:applicationId/status` | Performs a validated transition with `applications.manage`. |
| `GET /api/recruiter/applications/:applicationId/events` | Returns paginated chronological history only after company-scoped application authorization. |
| `GET /api/recruiter/applications/:applicationId/resume` | Serves stored application-snapshot files using the candidate owner ID, or returns an authorized external HTTP(S) resume URL. |
| `GET /api/recruiter/candidates` | Lists deduplicated candidate projections derived from matching company-owned job applications. Supports pagination, application stage/job filters, and search within that scoped set. |
| `GET /api/recruiter/candidates/:candidateId` | Returns a limited profile projection only when that candidate applied to a job in an authorized company. |

Every projection query joins the application to its job and an active
`company_members` row for the authenticated recruiter. The company ID is
derived from the job, not trusted from a request parameter. Application
transitions additionally check the member role's `applications.manage`
capability. Recruiter candidate endpoints do not provide a platform-wide
directory, sourced-lead support, or independent candidate search. Resume
downloads resolve the candidate user ID through the authorized application and
use the existing private resume storage; unrelated candidate or resume IDs do
not grant access.

### Tests and verification

`artifacts/api-server/src/application-workflow.test.ts` covers creation and
transition events, retained event history, invalid and unauthorized
transitions, candidate ownership, concurrent attempts, and transaction
rollback. `artifacts/api-server/src/recruiter-applications.test.ts` covers
application-derived candidate/history access, denied projections, resume
ownership, candidate-role denial, and manipulated IDs. Existing candidate
application and submission tests verify preserved API behavior and creation
events.

The migration was generated and its Drizzle snapshot/journal were updated.
After a missing-table error in the configured local/development environment,
`pnpm --filter @workspace/db run push` completed successfully on 2026-12-14;
`public.application_events` was verified to exist afterward. Apply pending
migrations separately to any other target database before deploying these
routes. Recruiter API and UI integration added after this historical
implementation is recorded in Section 3.27.

## 11. Offers and Candidate Response Workflow

Migration `lib/db/drizzle/0009_nasty_richard_fisk.sql` adds the `offers` table,
the `offer_status` enum, the `hired` and `offer_declined` application statuses,
and five offer-specific application event types. Salary/currency, employment
type, proposed start date, expiry, message, recruiter creator, previous
application status, send/response timestamps, candidate response message, and
creation/update timestamps are persisted. A partial unique index allows only
one draft or sent offer per application; terminal offers remain as history.

`artifacts/api-server/src/services/offer-workflow.ts` owns offer operations.
Recruiter scope is derived through application → job → company and an active
membership with `offers.manage`; candidate scope is derived exclusively from
the application’s candidate profile. The offer row and application row are
locked during every state-changing action. Offer mutations, calls to the
centralized application transition service, and append-only application
events share one transaction.

| Method and path | Behavior |
| --- | --- |
| `POST /api/recruiter/applications/:applicationId/offers` | Create a draft for an eligible application. |
| `GET /api/recruiter/applications/:applicationId/offers` | List authorized application offer history. |
| `GET /api/recruiter/offers/:offerId` | Retrieve an offer after tenant authorization. |
| `PATCH /api/recruiter/offers/:offerId` | Edit draft terms only. Sent and terminal offers are immutable. |
| `POST /api/recruiter/offers/:offerId/send` | Send a draft and transition an eligible application to `offered`. |
| `POST /api/recruiter/offers/:offerId/withdraw` | Withdraw a sent offer and restore its previous eligible application status. |
| `GET /api/candidates/offers` | List the authenticated candidate’s available sent offers. |
| `GET /api/candidates/offers/:offerId` | Retrieve owned offer details; drafts are hidden. |
| `POST /api/candidates/offers/:offerId/accept` | Accept an owned sent offer and transition `offered` → `hired`. |
| `POST /api/candidates/offers/:offerId/decline` | Decline an owned sent offer, optionally with a response message, transitioning `offered` → `offer_declined`. |

Offer expiration transitions `offered` back to the saved eligible status and
records `offer_expired` in the same transaction that marks the offer `expired`.
Expiry is lazy: recruiter and candidate listings reconcile due offers,
candidate/recruiter detail retrieval returns the updated status, and
withdrawal/accept/decline attempts reconcile due offers before returning
`409 OFFER_EXPIRED` with the offer ID and `expired` status in error details.
The candidate listing continues to include only sent offers, so expired offers
are removed from the available-offers list after reconciliation. Conditional
database updates compare expiry against PostgreSQL `clock_timestamp()` and
require the expected offer status, preventing a response or withdrawal from
winning a race with expiry. No periodic expiration worker or scheduler is
configured; an offer not queried after its expiry timestamp remains marked
sent until the next listing, retrieval, or action.

`artifacts/api-server/src/offer-workflow.test.ts` covers draft create/edit,
send/withdraw, accept/decline, invalid transitions, duplicate/concurrent
responses, expiry during listing/retrieval/actions, concurrent expiry and
response, candidate ownership, cross-company access, event metadata, and
rollback of expiration when event recording fails. The migration and generated Drizzle metadata are committed and
the configured database was synchronized with `pnpm --filter @workspace/db
run push`; apply the schema to any other target database before deploying the
endpoints.

## 12. Offer, messaging, status, and notification frontend integration

Implemented on 2026-12-28 using the existing authenticated API client,
cookie-refresh flow, Zod contracts in `lib/api-zod`, and React Query. No
duplicate API client or new state-management library was added.

### API operations and screens

| Feature | Integrated operations and UI |
| --- | --- |
| Recruiter offers | `GET /api/recruiter/applications/:applicationId/offers` lists full application offer history. Application details support `POST` draft creation, `PATCH` draft edits, `POST .../send`, and `POST .../withdraw`. The offer screen loads authorized applications and their offer history; there is no recruiter-wide offer-list route. |
| Candidate offers | `GET /api/candidates/offers` fetches candidate-owned sent offers for `/candidate/applications/:id`. Accept/decline use the corresponding candidate actions and invalidate offer/application queries. Offer send/response/withdraw/expiry transitions are reflected by the backend application status. |
| Shared Inbox | Both role message routes reuse `components/shared/inbox.tsx`: `GET /api/conversations`, `GET /api/conversations/:conversationId/messages?limit=100`, `POST` message with a fresh `Idempotency-Key`, and `POST /api/conversations/:conversationId/read`. Opening a thread creates backend read receipts; sent-message and conversation queries refresh after successful mutations. |
| Application statuses | The recruiter status screen reads paginated `GET /api/recruiter/applications` and uses the existing bulk status `PATCH`; application detail uses single status `PATCH` and displays the event history included in the authorized application detail response. The UI exposes only transitions allowed by the backend. The centralized workflow generates candidate notifications. |
| Notifications | Candidate and recruiter feeds fetch `GET /api/notifications` across supported `limit`/`beforeId` cursors, display type/title/body/time/read state, and use `POST /api/notifications/:notificationId/read` or `/read-all`. Notification clicks mark unread items read and navigate to role-specific message/application pages. Shell unread badges use the same user-scoped React Query cache. |

Mutation buttons prevent duplicate submissions; API failures remain visible,
and successful operations invalidate dependent application, offer, conversation,
message, and notification queries. Validation uses backend-aligned request and
response Zod schemas. Role capability checks gate recruiter offer and status
actions; backend ownership and tenant checks remain authoritative.

### Fixture retirement and remaining integration dependencies

- Removed `MOCK_CONVERSATIONS`, `MOCK_NOTIFICATIONS`,
  `RECRUITER_NOTIFICATIONS`, and the associated mock conversation/user helpers.
- Replaced fixture-based Inbox sends/read state and local notification
  mutations with API operations. The shared screen remains the single Inbox
  implementation.
- Replaced the disabled offer actions with persisted offer details and
  recruiter/candidate offer operations.
- Replaced the status screen's fixture candidate list and simulated message
  action with supported bulk status transitions. Successful transitions use
  the backend's existing automatic status notification.
- **Outstanding backend dependency:** a distinct authorized bulk
  status-update message endpoint does not exist. The UI explicitly documents
  this dependency and does not invent or call a route for it.
- Candidate-facing chronological status-event history is not currently
  exposed by the backend. Candidates see their current application status and
  offer lifecycle; the recruiter application detail shows recorded events.
- Inbox currently loads the latest 100 messages in each selected conversation;
  older history is available through backend cursors but has no load-older UI.
- Expiration is lazy in the backend. Lists/actions reconcile due offers; no
  periodic scheduler or push synchronization is configured.
- Apply migration `0010_shared_inbox_outbox.sql` in each deployment database
  before enabling the inbox and notification routes.

### Files changed for this integration

- `artifacts/maqbool/src/lib/workflow-api.ts` (new shared API operations,
  response validation, query keys, and notification hooks).
- `artifacts/maqbool/src/lib/workflow-api.test.ts` (focused frontend API
  request and response-contract tests).
- `lib/api-zod/src/inbox.ts`, `lib/api-zod/src/offers.ts`, and
  `lib/api-zod/src/recruiter.ts` (backend-aligned response schemas).
- `artifacts/maqbool/src/components/shared/inbox.tsx` and
  `notification-feed.tsx`; `components/layout/candidate-shell.tsx` and
  `recruiter-shell.tsx`.
- Candidate application detail and notification pages; recruiter application
  detail, offers, status-update, and notification pages.
- `artifacts/maqbool/src/lib/recruiter-api.ts` (bulk-result validation and
  query invalidation) and `src/lib/mock-data.ts` (retired communication
  fixtures).
- `RECRUITER_BACKEND_INTEGRATION_PLAN.md`.

### Verification

Validation performed for this change:

```text
pnpm run typecheck:libs                         passed
pnpm --filter @workspace/maqbool typecheck      passed
pnpm --filter @workspace/maqbool build          passed
pnpm --filter @workspace/api-server typecheck   passed
pnpm --filter @workspace/api-server test        passed (158 tests)
pnpm --filter @workspace/api-server exec tsx --test ..\maqbool\src\lib\workflow-api.test.ts
                                                passed (6 tests)
git diff --check                                passed
```

The production build reports sourcemap-resolution, mixed static/dynamic import,
and large-chunk warnings; it completes successfully. No authenticated browser
test was run because this validation environment did not have a configured
running database/API and test accounts.
