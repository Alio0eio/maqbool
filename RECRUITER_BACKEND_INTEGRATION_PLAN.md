# Recruiter Backend Integration Plan

## 1. Scope and current-state summary

This plan connects **every recruiter route currently registered in
`artifacts\maqbool\src\App.tsx` (lines 73–102)** to persisted, tenant-scoped
backend behavior. It covers job authoring and management, applicant review,
candidate records, pipeline actions, interviews, offers, messaging,
notifications, activity, analytics, company/team settings, and billing.

Several recruiter areas still require backend work, especially interviews,
activity, and billing; custom bulk status-update messaging also remains
pending. Recruiter/candidate UI integration for offers, the shared Inbox,
application status updates, and notifications is now implemented. Recruiter context/company/team,
job management, candidate/application review, pipeline, and dashboard count
flows now use authenticated company-scoped APIs. The root API
mounts health, auth, candidate, public-jobs, company-registration, and
conditionally the recruiter router (`artifacts\api-server\src\routes\index.ts`).
Shared conversation, message, read-receipt, and Inbox notification routes are
registered independently of the recruiter feature flag.
In particular, existing
`GET /api/jobs` is a public, **published-only** candidate-discovery endpoint
(`artifacts\api-server\src\routes\jobs.ts:45–152`), not a recruiter job
management API.

### Implementation assessment (2026-12-28)

- **Phase 0 — Complete.** Phase 0 contracts, recruiter tenancy decisions,
  the feature flag, Zod schemas, and contract tests are implemented.
- **Phase 1 — Complete.** The recruiter
  context, explicit company selection, company profile, team membership,
  invitations, constrained tenant roles, and last-owner protection are
  implemented behind `RECRUITER_LIVE_ENABLED`. Company registration creates
  the initial active owner membership; the separate approval workflow
  described in the original provisioning text is not currently implemented.
- **Phase 2 — Backend slice and core job UI integration implemented; broader
  tenant-isolation verification remains.** Company-scoped recruiter
  job list/detail/create/update and explicit
  publish/unpublish/close/reopen endpoints are mounted behind
  `RECRUITER_LIVE_ENABLED`. The recruiter jobs page now loads company-scoped
  jobs from the API, and the create/edit wizard saves versioned drafts and
  screening questions before step navigation; the job ID in the URL restores
  the draft after refresh. Shell and command-palette job results share a
  debounced, tenant-scoped jobs query with retry/error and no-match states.
  Recruiter keyword matching covers title, department, location, and skills.
  Candidate job discovery retains its URL-backed filters and backend
  pagination, with stale-page correction and distinct no-published-jobs and
  no-match states. Search interfaces were browser-smoke-tested against a
  deterministic local API; broader two-tenant isolation UI verification
  remains outstanding.
- **Phase 3 — Applicant-management backend and core UI integration
  implemented.** Job applicant listing, detailed application reads, protected
  resumes, company-scoped candidate listing/profile, pipeline aggregation,
  comparison, single status/stage changes, bulk mutations, and dashboard
  aggregates are implemented behind `RECRUITER_LIVE_ENABLED`. Candidate,
  job, application, pipeline, comparison, and bulk-selection pages consume
  real API data where supported. The offer-list page and application detail
  now use offer APIs; recruiter application details display persisted status
  history and support valid individual status transitions. Application status
  and stage transitions use the shared transactional workflow and write audit
  events. Candidate visibility remains derived only from applications to
  company-owned jobs. Screening responses and interview results are not
  persisted by the current schema, so detail responses do not invent them.
  The recruiter event timeline is integrated; broader two-tenant UI/E2E
  verification remains.
- **Phase 4 — Not implemented.** Interview question, feedback, decision,
  reminder, and delivery-persistence models/routes are not implemented. The
  interview list, question, feedback, and decision screens now state this
  dependency instead of displaying fixture records or simulating decisions.
- **Phase 5 — Backend and supported frontend integration implemented;
  outstanding bulk-message dependency remains.** Offers are persisted, company/application-authorized, and
  coupled transactionally to the centralized application transition service.
  Candidate-owned offer listing, detail, acceptance, and decline are
  implemented. Conversations/messages, read receipts, user-scoped Inbox
  notifications, and a retrying notification outbox are persisted. Successful
  application status transitions generate candidate notifications through
  the centralized transition service. Recruiter and candidate offer screens,
  the shared Inbox, application status/history controls, notification feeds,
  and unread navigation badges now use the authenticated API client. A
  dedicated bulk status-update message endpoint has not been added.
- **Phase 6 — Partially implemented.** Dashboard job/application/candidate,
  pending-review, open-offer, and pipeline counts use a company-authorized
  aggregate endpoint. Reports reuse available aggregates; activity feeds and
  time-based reports still require event-backed APIs/definitions.
- **Phase 7 — Not implemented.** Billing remains a local mock/unavailable
  workflow; no provider integration or webhook synchronization exists.
- **Phase 8 — Partially started.** Fixture-backed candidate/job/application
  record flows were removed where supported APIs exist. Remaining unsupported
  interview and billing actions are gated. Full recruiter fixture retirement,
  tenant-isolation E2E, cutover, and operational rollout remain.

Verified on 2026-12-09: the API server suite passed 101 tests, including job
versioning, stale updates, publication validation, status transitions,
screening-question persistence, and recruiter membership authorization.

The database provides users, companies, company memberships, jobs, screening
questions, candidate profiles, applications, and interviews in
`lib\db\src\schema\core.ts`. Recruiter routes now use the company/job/question
entities for Phase 2; later phase entities remain unimplemented. Existing
integration architecture, cookie-auth behavior,
error handling, query patterns, and package execution guidance are documented
in `BACKEND_FRONTEND_INTEGRATION_PLAN.md` (particularly “Target Architecture,”
“Suggested Frontend Modules,” and “Known Follow-up Backend Work”). The latter
explicitly lists recruiter/company APIs and recruiter frontend migration as
out of scope (lines 512–520); this plan is the next, separate vertical slice.

**Approved candidate-access decision:** Recruiters can view and search candidates
only when those candidates have an application to at least one job posted by
their authorized company. Candidates who have not applied to a company job,
including candidates visible only to another company, are outside that
recruiter's candidate directory. A candidate may legitimately appear for more
than one company if they applied independently to jobs at both companies, but
each recruiter may view only the applications and candidate information exposed
through their company's own jobs. No recruiter API may return a candidate's
cross-company application history, or reveal that another company has reviewed
the candidate. Sourced leads and the current mock "Add Candidate" workflow are
out of scope for this plan unless a later product decision changes this rule.

**Constraints:** Do not imply that missing recruiter endpoints already exist.
Do not ship recruiter mutations that only update component state or silently
substitute fixtures after an API failure. Phase 2 job APIs exist; each UI action
must be wired to them before it is represented as persisted.

## 2. Complete recruiter flow and screen inventory

All paths below are nested under the recruiter-only `RequireAuth` and
`RecruiterShell` in `artifacts\maqbool\src\App.tsx:73–103`. Route parameters
such as `:id` are currently numeric fixture IDs; after migration they must be
treated as opaque server resource IDs and verified by the API.

| Route / screen | Current behavior and source | Backend-backed target |
| --- | --- | --- |
| `/recruiter/dashboard` — `pages\recruiter\dashboard.tsx` | `MOCK_STATS`, `MOCK_JOBS`, `MOCK_ACTIVITY`, and `MOCK_CANDIDATES` drive KPIs, recent jobs, trends, and activity. | Company-scoped summary, job counts, application funnel, workload, recent activity, and recent jobs; links resolve to tenant-visible records. |
| `/recruiter/jobs` — `pages\recruiter\jobs.tsx` | Loads company-scoped jobs from the recruiter API; search, status, and location filters operate on the first 100 returned rows. | Backend supports paginated company-scoped job lists; UI pagination and server-backed search remain in Phase 2 item 6. |
| `/recruiter/jobs/new/:step` — `pages\recruiter\create-job.tsx` | Saves job fields and screening questions before step navigation; the `jobId` query parameter reloads the server draft after refresh. Publish uses the guarded backend transition. | Remaining: autosave during editing, conflict recovery, and expanded job-status actions. |
| `/recruiter/jobs/:id/applicants` — `pages\recruiter\job-applicants.tsx` | Joins `MOCK_APPLICATIONS`, `MOCK_JOBS`, and `MOCK_CANDIDATES` in memory; stage and search filters plus selected candidates are local. Links to candidate, invite, compare, and bulk routes. | Tenant-checked job and paginated applications with candidate summary, stage/status, scores, and permitted actions. |
| `/recruiter/jobs/:id/applicants/bulk` — `pages\recruiter\bulk-selection.tsx` | Local selection/action state. “Advance,” “reject,” “invite,” and “message” update only the fixture-derived list/show a timeout confirmation; rejection uses shared `ConfirmAction`. | Validated bulk stage/status transitions and invitation/message jobs. Return per-application results; no false success on partial failure. |
| `/recruiter/jobs/:id/applicants/compare` — `pages\recruiter\candidate-comparison.tsx` | Joins fixture candidates/apps, computes display criteria locally, and keeps “invited” state in a local `Set`. | Load only this job’s authorized applicants; comparison criteria must be explicitly classified as user-provided or separately computed, not presented as persisted/AI facts without provenance. Invite action calls interview invitation API. |
| `/recruiter/candidates` — `pages\recruiter\candidates.tsx` | `MOCK_CANDIDATES`/`MOCK_APPLICATIONS`; local text/skill filtering, saved IDs, tabs, and Add Candidate dialog. Submit prepends a synthetic candidate only in state. | Search only candidates who applied to this company. Remove or hide sourced-lead and Add Candidate functionality. A candidate is visible only because at least one application joins to an authorized company job. |
| `/recruiter/candidates/:id` — `pages\recruiter\candidate-profile.tsx` | Looks up fixture candidate/application by ID; profile actions navigate to candidate list, interviews, or offers. | Tenant-scoped profile allowed only when the candidate has an application to an authorized company job. Return only that company's application history; never disclose applications or activity from other companies. Include protected resume access and permitted company-owned applications. |
| `/recruiter/pipeline` — `pages\recruiter\pipeline.tsx` | Fixture applications/candidates/jobs; job selector and drag-and-drop stage overrides are local. | Company-wide or selected-job pipeline query; drag/drop sends a guarded stage mutation and records audit history. |
| `/recruiter/interviews` — `pages\recruiter\interviews.tsx` | Joins `MOCK_INTERVIEWS`, applications, and candidates. | Company-scoped interview list with status, schedule, completion, job, and candidate labels. |
| `/recruiter/interviews/:id/invite` — `pages\recruiter\send-invitations.tsx` | `MOCK_CANDIDATES.slice(0, 3)`, local `react-hook-form` note/deadline and simulated send/redirect. | Create interview invitation(s) for selected authorized application(s), deliver notifications/email, and expose delivery/result states. |
| `/recruiter/interviews/:id/questions` — `pages\recruiter\interview-questions.tsx` | Local questions from `INTERVIEW_QUESTIONS`; add/remove/reorder/type/time-limit/retakes with local validation and a success timer. Removal uses `ConfirmAction`. | Persist versioned question sets and ordering; define whether changes apply to already-invited candidates or only future invitations. |
| `/recruiter/interviews/:id/feedback` — `pages\recruiter\interview-feedback.tsx` | Fixture interview/questions and hard-coded criteria/summaries. | Authorized interview response and reviewer feedback endpoints, with explicit provenance and visibility controls. |
| `/recruiter/interviews/:id/decision` — `pages\recruiter\interview-decision.tsx` | Fixture interview/questions; local hire/reject/reason state, then navigates to decision or interviews. | Persist a decision against the interview/application, enforce transition rules, and record actor/reason/time. |
| `/recruiter/decision/:id` — `pages\recruiter\final-decision.tsx` | Always selects first fixture candidate/application; offer/reject choice and confirmation live locally. | Load the identified application and persist offer/rejection outcome; require explicit candidate, job, and application linkage. |
| `/recruiter/completion-monitoring` — `pages\recruiter\completion-monitoring.tsx` | `INITIAL_COMPLETION_DATA`; reminders only announce local success; “extend” changes an in-memory deadline. | Query outstanding invitations; send a real reminder and persist deadline changes with audit data. |
| `/recruiter/status-updates` — `pages\recruiter\status-updates.tsx` | Live, tenant-scoped application list; selected applications use `PATCH /api/recruiter/applications/bulk/status` with only backend-allowed transitions. Successful mutations refresh recruiter queries; the server sends candidate status notifications. | Custom bulk status-update messages remain unavailable until a dedicated authorized backend endpoint exists; the UI calls no assumed endpoint. |
| `/recruiter/offers` and `/recruiter/applications/:id` — `pages\recruiter\offers.tsx`, `pages\recruiter\application-detail.tsx` | Application-scoped offer history from `GET /api/recruiter/applications/:id/offers`; create/edit/send/withdraw operations use verified recruiter offer routes. | No generic recruiter-wide offers list API exists; the screen retrieves offer history for the current paginated authorized application list. |
| `/candidate/applications/:id` — `pages\candidate\application-detail.tsx` | Candidate-owned sent offers are fetched with `GET /api/candidates/offers`; accept/decline operations refresh candidate offer and application state. | Candidate application event-history API is not implemented; current status and offer lifecycle are shown, while full chronological event history is recruiter-only. |
| `/recruiter/messages` and `/candidate/messages` — shared `components\shared\inbox.tsx` | Shared Inbox uses `/api/conversations`, per-thread message history, idempotent sends, and `/read` receipts. Query invalidation refreshes thread previews/unread counts; message notification links reopen the relevant conversation. | Backend currently returns at most 50 conversations and supports paged message history; the UI requests the latest 100 messages per selected thread. |
| `/recruiter/notifications` and `/candidate/notifications` — shared `components\shared\notification-feed.tsx` | User-scoped `GET /api/notifications` with cursor pagination, `POST /read`, and `/read-all`; role shell badges use the same notification cache. Clicks mark read and route to role-specific message/application pages. | Delivery status is not surfaced in the notification feed; the existing delivery listing remains available for operational tooling. |
| `/recruiter/activity` — `pages\recruiter\activity.tsx` | `MOCK_ACTIVITY` and local category filter. | Paginated immutable audit/activity feed derived from persisted actions and scoped to company visibility. |
| `/recruiter/reports` — `pages\recruiter\reports.tsx` | `MOCK_STATS`, `MOCK_JOBS`, and `MOCK_CANDIDATES`; trends and funnel are calculated from fixtures. | Server-calculated, company-scoped metrics with documented definitions and time range; export only after access and privacy rules are defined. |
| `/recruiter/settings/company` — `pages\recruiter\settings\company.tsx` | Local company form/benefits and save indicator; initial values are hard-coded. | Read/update persisted `companies` profile under company-admin permission; version-safe updates and logo storage workflow. |
| `/recruiter/settings/enterprise` — `pages\recruiter\settings\enterprise.tsx` | Local tabs, hard-coded `TEAM`, invite email/role, security and notification toggles. Invite and member removal only change component state; remove uses `ConfirmAction`. | Persist company memberships/invitations, role changes, member deactivation, and explicitly supported settings. Do not label UI-only toggles as enforced security controls. |
| `/recruiter/settings/billing` — `pages\recruiter\settings\billing.tsx` | Hard-coded `PLANS`, local plan/cancel state; payment action is a toast explaining no secure form exists. Cancel uses `ConfirmAction`. | Provider-backed plan/subscription/checkout/portal and signed webhook synchronization; until implemented, gate billing mutations and clearly mark unavailable. |

### Shared recruiter navigation and UI components

- `components\layout\recruiter-shell.tsx:18–135` contains the primary/Workspace
  navigation, active workspace label, API-backed unread count, and
  `RecruiterSearch` over mock jobs/candidates (local query/open state). Its
  links include dashboard, jobs, candidates, pipeline, interviews, offers,
  messages, reports, company, enterprise, and billing.
- `components\layout\app-shell.tsx` supplies the common responsive/pinnable
  sidebar, mobile `Sheet`, account dropdown/logout/profile link, notification
  link, header, and global command palette. Sidebar pin state is stored in
  `localStorage` (`maqbool_sidebar_pinned`); this is presentation state and
  may remain client-side. Current profile identity comes from `useAuth`.
- `components\shared\command-palette.tsx` has static recruiter page entries
  and fixture job/candidate results; `components\shared\confirm-action.tsx`
  is the destructive-action confirmation primitive. Keep confirmations but
  connect confirmation to a pending/error-aware mutation.
- `components\shared\inbox.tsx` implements the shared two-pane inbox for both
  roles; conversation, message, read-receipt, and unread state come from the
  shared authenticated APIs and React Query cache.
- Existing design components (dialogs, tabs, selects, cards, tables, toasts,
  skeletons, empty states) can remain presentation components. Domain and
  persistence state must move out of them.

## 3. Component/page-to-backend mapping

Add a recruiter service boundary under
`artifacts\maqbool\src\lib\api\` (see frontend plan below), backed by shared
contracts in `lib\api-zod\src\` and routes in
`artifacts\api-server\src\routes\`. The table in §2 is the exhaustive screen
mapping; this table specifies the service ownership and cross-screen reuse:

| UI/service responsibility | Proposed API/domain source |
| --- | --- |
| Recruiter shell company identity, current workspace, global search | `GET /api/recruiter/context`; `GET /api/recruiter/search?q=...&types=jobs,candidates,interviews`; return only resources visible to the active company. |
| Dashboard, reports, activity, notifications | `GET /api/recruiter/dashboard`; `GET /api/recruiter/reports?...`; `GET /api/recruiter/activity?...`; shared `GET /api/notifications?limit=&beforeId=`; `POST /api/notifications/:notificationId/read`; `POST /api/notifications/read-all`. |
| Company settings/team | `GET/PATCH /api/recruiter/company`; `GET /api/recruiter/team`; `POST /api/recruiter/invitations`; `POST /api/recruiter/invitations/:token/accept`; `PATCH /api/recruiter/team/:memberId`; `DELETE /api/recruiter/team/:memberId`. |
| Jobs and wizard | Implemented: `GET/POST /api/recruiter/jobs`; `GET/PUT /api/recruiter/jobs/:jobId` with `expectedVersion`; `POST /api/recruiter/jobs/:jobId/{publish,unpublish,close,reopen}`. Screening questions use the existing `GET/POST/PUT/DELETE /api/jobs/:jobId/screening-questions` resource paths, with the question ID on delete. Frontend draft autosave remains outstanding. |
| Applicants, candidate list/profile, comparison, pipeline | `GET /api/recruiter/jobs/:jobId/applications`; `GET /api/recruiter/applications/:applicationId`; `PATCH /api/recruiter/applications/:applicationId`; `POST /api/recruiter/applications/bulk`; `GET /api/recruiter/candidates` (application-derived company directory); `GET /api/recruiter/candidates/:candidateId` (authorized only through this company's applications); `GET /api/recruiter/jobs/:jobId/comparison?applicationIds=...`; `GET /api/recruiter/pipeline?...`. |
| Interviews and completion monitoring | `GET/POST /api/recruiter/interviews`; `GET/PATCH /api/recruiter/interviews/:interviewId`; `POST /api/recruiter/interviews/:interviewId/invitations`; `GET/PUT /api/recruiter/interviews/:interviewId/questions`; `GET/POST /api/recruiter/interviews/:interviewId/feedback`; `POST /api/recruiter/interviews/:interviewId/decision`; `POST /api/recruiter/interviews/:interviewId/reminders`; invitation deadline updates via a scoped `PATCH`. |
| Offers/final decisions | Integrated routes: `POST/GET /api/recruiter/applications/:applicationId/offers`; `GET/PATCH /api/recruiter/offers/:offerId`; `POST /api/recruiter/offers/:offerId/{send,withdraw}`; candidate `GET /api/candidates/offers`, `GET /api/candidates/offers/:offerId`, and `POST /api/candidates/offers/:offerId/{accept,decline}`. Candidate offer access derives only from authenticated application ownership. |
| Messages/status updates | Integrated shared APIs: `GET /api/conversations`; `GET /api/conversations/:conversationId/messages`; `POST /api/conversations/:conversationId/messages` with `Idempotency-Key`; `POST /api/conversations/:conversationId/read`; `GET /api/notifications`; `POST /api/notifications/:notificationId/read` and `/api/notifications/read-all`; application detail `GET` (including events); `PATCH /api/recruiter/applications/:applicationId/status`; and `PATCH /api/recruiter/applications/bulk/status`. Successful status changes notify the candidate through the central workflow. No bulk status-update message endpoint is implemented or called. |
| Billing | `GET /api/recruiter/billing`; provider session creation and cancel/change-plan operations under `/api/recruiter/billing/...`; signed provider webhook on a separately protected webhook route. Keep payment instrument data at the provider. |

Prefer flat, resource-oriented operations and explicit action endpoints for
state transitions; do not expose unrestricted generic table CRUD. All list
routes need validated pagination, filter/sort allowlists, and stable response
envelopes. All mutations need schema validation, normalized
`{ error: { message, code, details? } }` errors, and explicit status codes.

## 4. Proposed recruiter domain model and API contracts

### Existing foundation and required additions

The current Drizzle schema (`lib\db\src\schema\core.ts`) has:

- `users` with global roles `candidate | recruiter | admin` (lines 19, 65–78);
- `companies` with profile/benefit fields (108–121);
- `company_members` with `companyId`, `userId`, free-form `role`, and
  `active | invited | inactive` status plus company/user uniqueness (123–139);
- `jobs` with company FK, content, status, view count, and dates (141–170);
- `applications` with job/candidate FKs, status/stage, notes/rejection reason,
  unique `(jobId,candidateId)` and indexes (191–218);
- `interviews` with application FK, type/status, schedule/deadline/note and
  timestamps (220–237).

Add migrations/schema/contracts for:

1. **Membership invitations**: `company_invitations` keyed by company and
   normalized email; role, inviter, hashed one-time token, expiry, accepted,
   revoked, and created timestamps. On accept, atomically create/activate a
   company member. The current `company_members.userId` is non-null and cannot
   model an email-only pending invite by itself.
2. **Constrained organization roles**: define and validate roles such as
   `owner`, `admin`, `recruiter`, `hiring_manager`, and `billing_admin`.
   Migrate existing free-form roles deliberately. Preserve distinction between
   global `users.role` (recruiter route eligibility) and tenant membership
   role (company permissions).
3. **Job authoring**: add `createdByUserId`, optional version/updated
   concurrency field, and a persisted ordered `screening_questions` model
   (or a validated JSON structure with a migration path). Current wizard's
   question template is not in `jobs`. Ensure publish/close transitions set
   dates and cannot expose drafts through public `GET /api/jobs`.
4. **Application history**: add an append-only `application_events` audit
   table (application, company via job, actor, previous/next stage/status,
   note/reason, timestamp, request/idempotency metadata). `applications.stage`
   and `applications.status` currently have separate enums; define one
   authoritative transition table and keep both consistent. Do not add a
   sourced-lead/company-candidate relationship unless the product explicitly
   replaces this application-only access model.
5. **Interview detail**: extend `interviews` or add interview question-set,
   question, candidate response, reviewer-feedback, and invitation-delivery
   tables. The current schema has only summary scheduling/status fields; the
   UI's typed questions, scores, and video/text responses are not represented.
6. **Offers**: `offers` with application FK, creator, amount/currency,
   expiration, status, response timestamps, message/terms, and audit. Enforce
   one active offer per application as product policy requires.
7. **Messaging/notifications/audit**: tenant-aware conversations and
   participants, messages and read receipts; user/company notifications;
   activity should derive from durable audit events, not a separately editable
   fixture. Define candidate-facing access to each message/notification.
8. **Billing**: provider customer/subscription identifiers, plan/status and
   webhook event idempotency. Store no raw card numbers/payment secrets.
9. **Company settings**: current `companies` fields cover the existing profile
   form. Decide whether enterprise security/notification controls are real
   server-enforced settings; model only controls with defined semantics.

### Contract conventions and endpoint set

Routes marked implemented below are live; the rest remain proposals. Use
shared Zod schemas for query/params/body and response parsing, following the current
`lib\api-zod\src\candidates.ts` and `jobs.ts` contract style. Prefer company
context established by active membership (`GET /api/recruiter/context`) and
server-side company scoping. If the user belongs to multiple companies, make
the selected company explicit in the context/session or a validated company
route parameter; never trust a client-supplied ID without membership check.

**Context and company**

- `GET /api/recruiter/context` → authenticated recruiter identity, active
  company, permissible role/capabilities, and available memberships.
- `GET/PATCH /api/recruiter/company` → current company profile; only company
  admin/owner may edit.
- Team/invitation routes from §3; return pending/active/inactive status and
  allowed role options. `POST invitations` must be idempotent or conflict
  cleanly for duplicate pending invitations.

**Jobs and application management**

- Implemented: `GET/POST /api/recruiter/jobs`; `GET/PUT
  /api/recruiter/jobs/:jobId`; `POST /publish`, `/unpublish`, `/close`, and
  `/reopen` actions scoped under `/api/recruiter/jobs/:jobId`.
- Implemented screening question operations at
  `/api/jobs/:jobId/screening-questions` (GET/POST/PUT) and
  `/api/jobs/:jobId/screening-questions/:questionId` (DELETE).
- Job payload maps existing fields (`title`, `department`, `location`,
  `locationType`, `type`, salary/currency, description, requirements,
  responsibilities, benefits, skills, experience level, closing date).
  Screening questions remain in their separate persisted table.
  `companyId`, `status`, `postedAt`, `viewCount`, and creator must be
  server-owned or transition-controlled. The API derives ownership from
  `companyId` and does not add a separate creator column.
- Implemented: `GET /api/recruiter/jobs/:jobId/applicants` and
  `GET /api/recruiter/applications` support status, search, pagination, and
  sorting; the job route verifies company ownership before listing. Both
  return application data with a safe candidate/job projection.
- Implemented: `GET /api/recruiter/applications/:applicationId` returns the
  authorized candidate/job projection, submitted cover letter, application
  status/stage, internal notes and stored AI evaluation when present,
  interview records, event history, and a protected resume locator. The
  existing `GET .../:applicationId/events` and `GET .../:applicationId/resume`
  routes remain company-scoped. Screening responses and interview results
  are omitted because no such records are stored in the current schema.
- Implemented: `PATCH /api/recruiter/applications/:applicationId/status`
  accepts `{ "status": ... }`; `PATCH
  /api/recruiter/applications/:applicationId/stage` accepts
  `{ "stage": ... }`. Both use the shared transition workflow, enforce
  lifecycle rules, and append an event in the same transaction.
- Implemented: `PATCH /api/recruiter/applications/bulk/status` accepts
  `{ "applicationIds": [...], "status": ... }`; `PATCH
  /api/recruiter/applications/bulk/stage` accepts
  `{ "applicationIds": [...], "stage": ... }`. Each unique application is
  authorized and transitioned independently; successful updates commit with
  their audit event, failures are reported per ID, and later IDs still run.
  The first occurrence of a repeated ID is processed and each later
  occurrence returns `DUPLICATE_APPLICATION_ID`.
- Implemented: `POST /api/recruiter/applications/compare` accepts 2–10 unique
  application IDs. Every item must be company-authorized or the request
  returns `404`; output order matches request order and includes a normalized
  candidate/application/job projection.
- `GET /api/recruiter/candidates` and `/:candidateId` must not become an
  unscoped directory of every user/candidate. Restrict results to company
  applications only. Comparison receives only authorized application IDs,
  and profile responses exclude applications from all other companies.

**Pipeline, dashboard, analytics**

- Implemented: `GET /api/recruiter/pipeline` (optionally `?jobId=`) returns
  application counts by status and stage groups containing the authorized
  application summaries. A supplied job ID is validated against active
  company membership. The current pipeline response includes every matching
  application; pagination/virtualized stage loading is a follow-up if company
  volumes require it.
- `GET /api/recruiter/pipeline?stage=&page=&limit=` may add stage filtering
  and pagination after the UI contract is defined.
- `GET /api/recruiter/dashboard` returns documented count/time-window
  summaries and recent records; `GET /api/recruiter/reports` accepts
  validated date range, job, and grouping. Use server aggregation; never trust
  client-calculated totals as security or billing facts.
- `GET /api/recruiter/activity` returns events actor is allowed to see, with
  cursor/page pagination.

**Interviews, offers, communication**

- Interview APIs in §3 must bind every interview to an existing application
  and tenant-owned job. Invitation create/reminder calls need deduplication
  keys, a deadline policy, and delivery status. Questions and feedback need
  author/time/version and an explicit distinction between internal recruiter
  notes and candidate-visible feedback.
- Offer create/update/withdraw/response operations bind to an application;
  enforce valid status transitions and expiration. Candidate accept/decline
  must be separately authenticated and cannot mutate another candidate's
  offer.
- Message conversation access is participant-based and tenant-scoped. Bulk
  status update input is a set of application IDs plus a supported template
  and message; do not accept arbitrary candidate IDs or allow client selection
  to bypass per-application authorization.
- Notifications support list, mark-read, and read-all. Completion monitoring
  must use persisted invitation status/deadline and return delivery errors.

## 5. Authorization, tenant boundaries, and ownership rules

`artifacts\maqbool\src\components\layout\require-auth.tsx` gates the current UI
by global role, while `artifacts\api-server\src\middlewares\auth.ts:62–141`
provides `authenticate` and global-role `authorize`. These are necessary but
not sufficient: the backend must additionally enforce company membership and
resource ownership on **every** recruiter request.

1. Require `authenticate` for recruiter APIs and active approved company
   membership for tenant resources. The existing public
   `POST /api/auth/register` creates `role: "candidate"`; preserve that global
   role and never trust a client-supplied role. An authenticated user submits a
   company registration application, which remains pending without owner
   membership until approval. Approval must create the applicant's active
   owner membership; rejection grants no access. Email verification is not
   implemented and is deferred.
2. Resolve caller's active `company_members` row(s) from the authenticated
   user ID. Never derive authority from `companyId` in body, URL, localStorage,
   or frontend role label alone. Multi-company selection is a requested
   context, not a grant. Reject inactive, revoked, or expired memberships.
3. Every job read/mutation must include `jobs.companyId = authorizedCompanyId`.
   A job is company-owned, not owned solely by its creator. A recruiter from
   company A cannot discover, update, publish, close, or count company B jobs.
4. Every application/interview/offer is authorized through its parent job:
   join `applications.jobId → jobs.id` and require that job's company to be
   authorized. Every write also validates that the target application and
   referenced interview/offer belong together. Never authorize by comparing
   an application ID supplied by the browser alone.
5. Candidate profile access is application-based, not tenant membership-based.
   The relationship that grants recruiter access is an existing
   `applications` row joining the candidate to a job whose `companyId` is the
   active authorized company. There is no global candidate directory and no
   sourced-lead relationship in the current backend design. Candidate list and
   search endpoints must join `candidates → applications → jobs` and filter
   `jobs.companyId` to the active company. Profile endpoints must require at
   least one authorized application and must filter returned application
   history to the active company. Candidate resumes must use a private,
   short-lived or application-authorized download endpoint; do not expose raw
   private storage URLs. Avoid returning candidate email/phone/resume fields in
   list endpoints unless required by the job and permissions. Never infer
   company access from candidate visibility, a stored candidate ID, or a
   candidate's application to a different company.
6. Apply tenant scope to counts, exports, search, comparison, notifications,
   team, billing, messages, and all reporting queries—not only the main page
   list. A message is visible only to authorized participants; an invitation
   cannot enumerate arbitrary accounts.
7. Define tenant role permissions centrally (e.g. owner/admin manage company
   and team; recruiter manage jobs/applications/interviews; hiring manager
   view or act only within an explicitly assigned scope; billing admin manage
   billing). If job-level assignments are introduced, add a job-member or
   assignment table and check it in addition to company membership. Audit
   sensitive actions and deny by default.
8. Use consistent `401` unauthenticated, `403` authenticated but disallowed,
   `404` for inaccessible resource where non-disclosure is preferred, `409`
   stale/invalid transition, `422` semantically invalid payload, and `429`
   rate-limited actions. Never leak whether another tenant owns a supplied ID.

## 6. Frontend API, state, and navigation changes

Follow `BACKEND_FRONTEND_INTEGRATION_PLAN.md`'s same-origin `/api`, cookie
authentication, normalized errors, and focused-client recommendation. The
candidate-facing `AuthProvider` already restores `/auth/me`; recruiter pages
should wait for that state and then load company context. The current
`RecruiterShell` still hardcodes company and fixture-derived search/count
data, and the route guard redirects to `/` for role mismatch; change it to
show loading, no-company/invitation, multi-company selection, and recoverable
errors.

1. Add `lib\api-zod\src\recruiter.ts` with strict request and response schemas;
   export types from `lib\api-zod\src\index.ts`. Align or regenerate the
   generated API client only after route contracts match; the existing
   integration plan warns that the generated contract is broader and can
   mismatch implemented responses.
2. Add focused frontend modules, reusing the existing authenticated fetch and
   error helpers (`artifacts\maqbool\src\lib\authenticated-api.ts`,
   `authenticated-api.test.ts`):
   `lib\api\recruiter.ts`, `recruiter-query-keys.ts`, hooks/services for
   jobs, applications, interviews/offers, company/team, messages, and
   dashboard/notifications. Include cookie credentials, abort signals, one
   refresh-and-retry policy, response validation, and no token storage.
3. Use React Query as the server-state source. Keys include authenticated user
   and company context, for example
   `["recruiter", userId, companyId, "jobs", filters]`,
   `["recruiter", userId, companyId, "application", applicationId]`,
   `["recruiter", userId, companyId, "interviews", filters]`. Clear recruiter
   queries on logout, role change, membership/company switch, or expired
   session. Mutations invalidate all dependent dashboard/count/pipeline/list
   keys.
4. Move shareable job/applicant/pipeline/report filters, sort, and pagination
   into URL query state with validation and history support. Keep only
   presentation state (open tab/dialog, drag ghost, draft text not yet sent,
   selected rows) local. Route parameter IDs and query values must be parsed
   and validated; keep current navigation links but route to actual
   server-returned resource IDs.
5. Convert every page in §2 to explicit loading, retryable error, empty,
   forbidden, and stale/conflict states. Keep prior data during background
   refetch where safe. Do not show fixture content on `401`, `403`, network
   errors, or empty responses.
6. Wizard form state must survive step navigation and refresh: create a
   backend draft and use its ID in the route (or persist a server draft keyed
   by current user/company). Validate each step client-side for usability and
   validate the full draft/publish contract server-side. Prevent duplicate
   saves/publishes; show the API's canonical job state after mutation.
7. Keep `ConfirmAction` and offer/team dialogs, but disable duplicate submit,
   show pending state, preserve user input on recoverable errors, and close
   only after confirmed server success. Bulk actions show per-row result,
   including stale statuses and partial failures.
8. Replace both `RecruiterSearch` and `CommandPalette` fixture result lists
   with one debounced, cancellable search service and provide “no results,”
   loading, and authorization-aware navigation. Static page-jump entries can
   remain local.
9. Treat mock fixtures as design-only. If visual mock mode remains, require an
   explicit development-only flag and a visible “Mock data” indicator that
   cannot be enabled in production. Do not let mock mode be the error fallback.

## 7. Data migration, seed, and fixture requirements

1. **Inventory before migration:** confirm the deployed Drizzle migration
   journal and existing rows; do not infer production contents from
   `0000_fuzzy_kid_colt.sql`. `lib\db\drizzle\0000_fuzzy_kid_colt.sql` creates
   the core tables and `0001_saved_jobs.sql` adds candidate saved jobs.
2. **Schema migrations:** migrations for invitations/role constraints,
   job creator/screening questions, application audit events, offers,
   conversations/messages/read receipts, and Inbox notification delivery are
   implemented. Remaining migrations include interview questions/responses/
   feedback and billing metadata. Add foreign keys, uniqueness,
   check constraints, indexes, created/updated timestamps, and safe
   `ON DELETE` behavior. Keep the existing unique application-per-job/candidate
   rule unless product explicitly changes it.
3. **Existing row compatibility:** current companies have no user ownership
   FK except through `company_members`; reconcile every existing recruiter
   account and company membership before requiring tenant checks. Resolve
   orphan companies, duplicate/pending memberships, invalid free-form member
   roles, and jobs without a valid company. Backfill owners/membership only
   from verified administrative data; never guess ownership from email domain
   or mock fixture identity. Migration must be resumable and auditable.
4. **Stage/status reconciliation:** existing enum values differ (`application
   status` includes `reviewing`, `shortlisted`, `interviewing`, `offered`,
   `withdrawn`; `application stage` includes `screening`, `interview`,
   `decision`, `offer`, `hired`, `rejected`). Specify one mapping and retain
   historical transitions. Decide the representation of hired/withdrawn and
   make terminal-state mutations explicit. Backfill `application_events`
   with an “initial/imported state” marker rather than fabricating historical
   actors or timestamps.
5. **Fixture policy:** do not bulk-import `MOCK_USERS`, `MOCK_JOBS`,
   `MOCK_CANDIDATES`, `MOCK_APPLICATIONS`, `MOCK_INTERVIEWS`, or mock messages,
   stats, notifications, and activity into production. Fixture IDs are not
   database identity and the fixtures contain illustrative candidate data.
   Keep them for explicitly isolated development/testing only.
6. **Seed design:** provide repeatable, idempotent development/test seeds for
   at least two companies, multiple recruiter membership roles, jobs in
   draft/published/paused/closed states, candidates/applications across stages,
   and interview/offer/message/notification/audit examples. Include a second
   tenant with deliberately similar job/candidate values to test isolation.
   Use environment-provided test passwords or generated credentials; do not
   hard-code production secrets. Add cleanup/reset instructions to the
   database package/seed tooling.
7. **Rollout:** deploy additive schema first, backfill/verify, deploy APIs,
   then frontend. Keep backfill checks and rollback instructions. Do not
   enable live recruiter pages for tenant records until owner membership and
   per-resource scoping are verified.

## 8. Validation, state transitions, and edge cases

- Validate IDs as positive bounded integers/UUIDs according to the final
  schema; reject malformed IDs and unknown query keys rather than coercing
  ambiguous data.
- Job create/update: required title, company-derived ownership, salary min
  ≤ max, valid currency, dates, status transitions, valid arrays/limits,
  description sizes, valid location/type/experience values. Publish requires
  required fields and screening questions if policy says so. Prevent
  publish/close races with a version or conditional update.
- Job wizard lifecycle: step refresh/back/forward, switching jobs, unsaved
  edits, failed autosave, two-tab edits, duplicate publish, expired session,
  closed job with active applications, and draft visibility on public API.
- Applications: one row selected multiple times in bulk; candidates applying
  concurrently; stale transition; withdrawn/duplicate/terminal states; reject
  reason visibility; application removed/deleted; invalid mixed-tenant bulk
  IDs. Return stable per-item results without applying unauthorized entries.
- Candidate privacy: missing profile, empty optional fields, candidate
  deletion/anonymization, profile changes after application, resume moved or
  inaccessible, and a candidate with applications to multiple companies.
- Interviews: invitation delivery failure/retry and idempotency, invalid or
  expired deadline, rescheduling/cancellation, candidate completion race,
  question-set edit after invitation, feedback visibility, duplicate reviewer
  feedback, and interview/application/company mismatch.
- Offers: only eligible application status, expired offer, accept/decline race,
  two active offers, withdrawal after acceptance, currency/amount precision,
  and candidate-facing disclosure. Define whether offer action also updates
  application status atomically.
- Messages/notifications: pagination, read race, repeated send, blank/oversize
  message, inactive member, inaccessible conversation, delivery failure, and
  duplicate notification delivery. Escape/render untrusted content safely.
- Team/security settings: duplicate email, existing account in another
  company, role escalation, last owner removal/demotion, expired/reused invite,
  inactive member, concurrent membership change, and revocation of active
  sessions/permissions.
- Billing: provider timeout/webhook retries/out-of-order events, duplicate
  webhook event IDs, canceled/past-due state, plan downgrade with active jobs,
  permissions, and checkout return not being treated as payment confirmation.
- Reports/search: empty company, timezone boundaries, future/invalid date
  ranges, stable pagination when data changes, PII exclusion, and aggregate
  totals matching the same tenant filters used by detail pages.
- Every persistent mutation returns canonical server state; refresh after
  `409` and show a useful recovery path instead of overwriting newer data.

## 9. Testing strategy

Use the existing API server test runner (`artifacts\api-server\package.json`,
`test`: `tsx --test src/*.test.ts`) and current route-test patterns such as
`artifacts\api-server\src\jobs.test.ts`,
`candidate-applications.test.ts`, and `candidates.test.ts`. Add focused
schema and frontend helper tests; the existing integration plan notes that
React component tests are not currently configured for this package.

**Contract/unit tests**

- Zod request/response coverage for every new recruiter route, enum, pagination
  and mutation error shape.
- API client cookie credentials, refresh once on `401`, normalized errors,
  response parsing, aborts, and no token persistence.
- React Query key isolation by user/company, status mutation invalidation,
  company-switch/logout cache clearing, and stale-result handling.
- Shared stage transition matrix, role/capability matrix, validation,
  idempotency, and date/currency normalization.

**Backend route/DB tests**

- Unauthenticated, wrong global role, no membership, inactive membership,
  insufficient tenant role, own-company allowed, and cross-company `404/403`
  for every resource/action class.
- Verify IDs in bulk payloads, counts, search, exports, reports, comparisons,
  and notifications cannot leak another tenant's rows.
- CRUD and status-transition lifecycle for jobs, applications, interviews,
  offers, team invitations, messages, and company settings.
- Concurrent duplicate application, stale version, duplicate invitation,
  repeated bulk request, webhook replay/order, and transactional atomicity.
- Protected resume access, audit records, redacted logs, and candidate-visible
  versus internal fields.
- Migration and seed idempotency from empty DB and representative existing
  company/member/job/application rows; verify rollback/backfill checks.

**Frontend page and end-to-end flows**

- For every route in §2: loading, populated, truly empty, API failure/retry,
  forbidden, invalid/missing ID, and server conflict. Assert no mock fixture
  appears on an API failure.
- E2E as provisioned company owner: create/edit draft, refresh mid-wizard,
  publish, open applicants, update pipeline, bulk reject/advance, schedule and
  complete interview, submit feedback/decision, create/respond to offer, send
  message/status update, mark notification read, update company/team, and
  reload to verify durable state.
- E2E as ordinary recruiter and hiring manager: permitted actions succeed,
  restricted company/team/billing actions are denied in UI and API.
- E2E as two companies: attempt direct URL, altered company ID, guessed job,
  application, candidate, interview, offer, conversation, notification, and
  report IDs; verify neither data nor counts are disclosed.
- E2E auth/session: restore via `/auth/me`, one refresh retry, logout/cache
  clearing, role switch, expired membership, and no-company onboarding.
- Billing provider sandbox/webhook tests before exposing production billing.

Run API tests and typecheck/build at each phase; run the two-tenant E2E suite
before enabling recruiter endpoints in a production rollout. Include tests
for direct URL access and server enforcement—hidden buttons alone do not
constitute authorization.

## 10. Security and performance considerations

### Security and privacy

- Keep browser auth on the existing HttpOnly cookie model; use same-origin
  `/api` where possible. Retain `credentials: "include"` and configured
  credentialed CORS only for approved origins. Add CSRF protection/origin
  validation for state-changing cookie-auth requests if cross-site deployment
  permits requests; use SameSite/Secure/HttpOnly cookie settings appropriate
  to deployment.
- Centralize tenant resolution and permission checks in backend middleware or
  service functions. Include tenant predicates in the actual SQL query, not
  post-filtered response arrays. Add integration tests for every new route
  family. Never accept role or ownership claims from request bodies.
- Return only necessary candidate PII, protect resume downloads, and enforce
  retention/deletion policies. Separate candidate-facing fields from internal
  notes, scores, and rejection rationale. Do not expose AI/mock scores as
  authoritative; disclose provenance and require authorization.
- Validate and limit request body sizes, free text, arrays, file access,
  pagination, search patterns, and bulk sizes. Use rate limits for login,
  invite/reminder/send, bulk operations, search, and billing callbacks.
- Record security-sensitive changes in append-only audit history; redact
  tokens, invite tokens, message bodies, candidate PII, and payment data from
  request logs. Hash one-time invitation tokens and verify expiration/reuse.
- Escape/render messages and rich job content safely; defend against stored
  XSS. Validate outbound links and uploads. Prevent open redirects on return
  URLs. Use server-side idempotency for email, bulk actions, and payment
  operations.
- Protect public job visibility: recruiter-only drafts/paused/closed records
  remain unavailable to candidate `GET /api/jobs`; recruiter counts and
  applicants must not be joined into public response payloads.

### Performance and reliability

- Use database pagination and server-side filtering; never load the entire
  tenant's applicants/messages to filter in the browser. Add suitable
  composite indexes, including company/job + status/stage + created/updated
  time, membership user/company + status, interview status/schedule, message
  conversation + timestamp, and notification recipient + read/time. Confirm
  query plans before adding speculative indexes.
- Select only fields needed by list cards. Avoid N+1 candidate/job/company
  lookups; use joins or batched queries. Use one consistent filtered relation
  for result rows and counts. Use cursor pagination for large activity/message
  histories and cap bulk page sizes.
- Aggregate dashboard/report summaries in SQL with bounded date ranges and
  cache only with company/user-aware keys and explicit invalidation. Do not
  let stale cache cross a tenant switch. Defer email/video processing to
  background jobs with retries and durable delivery state; return queued vs
  sent accurately.
- Use conditional updates/version checks for pipeline and wizard writes.
  Add API timeouts, retry only safe/idempotent operations, cancellation for
  obsolete searches, and observability for request latency, database query
  time, delivery failures, and tenant-scoping errors.

## 11. Phased implementation and order

Ship vertical slices with backend contracts, authorization, tests, and UI
loading/error states together. Do not begin with reports or decorative
screens; establish tenant identity first.

### Phase 0 — Contract and tenancy decisions

**Status: Complete.**

1. Confirm production DB state, company ownership/membership, tenant-selection
   UX, recruiter provisioning, role matrix, the application-based candidate
   visibility rule, status transition policy, interview/offer visibility,
   and billing provider. The approved decisions are recorded in
   `RECRUITER_PHASE0_DECISIONS.md`.
2. Write Zod contracts and response/error conventions. Define the query
   scoping helper and route test harness. Reconcile generated API contract
   choice with the candidate integration plan. Recruiter contract schemas are
   in `lib\api-zod\src\recruiter.ts`, and contract behavior tests are in
   `artifacts\api-server\src\recruiter-phase0.test.ts`.
3. Add a feature flag default-off for recruiter live mode; decide production
   no-company/invitation states. `RECRUITER_LIVE_ENABLED=false` is the default
   server configuration; invalid values fail startup.

**Exit:** approved domain/authorization matrix and test cases exist; the API
can identify the caller's company context without using mock data. Phase 0
does not implement the context endpoint; that is the exit artifact and first
deliverable of Phase 1.

### Phase 1 — Membership and company context

**Status: Complete.**

- [x] Add schema migrations for constrained tenant roles and the invitation
  lifecycle.
- [x] Implement recruiter provisioning, context/membership endpoints,
  team/invitations, and company read/update.
- [x] Test missing and inactive memberships, role boundaries, and
  cross-company isolation.
- [x] Wire `RequireAuth`, recruiter shell company identity, no-company
  handling, team page, and company profile form.

**Exit:** a provisioned recruiter can load only their authorized company and
team; company settings persist.

### Phase 2 — Job authoring and management

**Status: Backend authoring and lifecycle APIs implemented; job list, draft wizard, and job-search integration wired. Broader tenant-isolation verification remains.**

1. [x] Add job version tracking; enforce optimistic concurrency for job edits.
2. [x] Reuse persisted screening questions; validate question options and
   ordering, and include question changes in job version increments.
3. [x] Add reusable publication validation and explicit status transitions.
4. [x] Implement company-scoped list/detail/create/update/publish/unpublish/
   close/reopen APIs and route tests; public candidate job visibility remains
   published-only.
5. [x] Wire job list and create/edit wizard; persist drafts before navigating
   between `:step` routes and after refresh.
6. [x] Replace shell search and command-palette job results with the shared
   tenant-scoped API query; retain backend pagination and URL-backed search,
   filter, and sort state; recover stale pages and expose loading, empty,
   retry/error, and no-fixture states.

**Exit:** backend create/edit/publish/close persists and tenant authorization
is enforced. Full phase exit remains pending broader two-tenant
authorization/UI verification.

### Phase 3 — Applications, candidates, and pipeline

**Status: Backend and core recruiter UI integration implemented; interview
and event-timeline work remains.**

1. [x] Add application event history, a centralized transition service, and
   protected candidate/resume projections. Candidate visibility is derived
   exclusively from applications to company-owned jobs; no sourced-lead or
   global-candidate access was added.
2. [x] Implement job applicants, application detail, candidate list/profile,
   pipeline, comparison, single and bulk mutations.
3. [x] Wire dashboard aggregates and replace candidate/job/application
   fixture lookups in the supported recruiter pages with API queries,
   pagination, search, and explicit error/empty states.
4. [x] Add partial bulk result UI and stale-state recovery. The application
   event timeline remains a follow-up.

**Backend exit:** recruiter APIs review authorized applicants and persist/audit
status and stage actions; no candidate detail or cross-company application
history is accessible unless the candidate applied to an authorized company
job. Core frontend wiring is complete; full phase exit remains pending event
timeline UI and broader two-tenant UI/E2E verification.

### Phase 4 — Interviews and completion

**Status: Backend not implemented.**

1. Add interview question/response/feedback schemas, invitation delivery
   lifecycle, reminders, deadlines, and transition rules.
2. Implement list/detail/create/invite/questions/feedback/decision/reminder
   endpoints and delivery retries.
3. Wire interview, invitation, question, feedback, decision, final decision,
   and completion-monitoring screens. Preserve URL navigation and show actual
   delivery and completion states.

**Exit:** invitation, question set, response/feedback, decision, reminder,
and completion deadline survive reload and have audit records.

### Phase 5 — Offers and candidate communications

**Status: Offer, Inbox, notification, and supported status-update integrations implemented; custom bulk status messaging remains pending.**

1. [x] Add offers and candidate response workflow. Draft → sent → accepted,
   declined, withdrawn, or expired transitions are persisted; sent offers are
   immutable and revised terms require a new offer. Sending moves an eligible
   application status to `offered`; acceptance moves it to `hired`; decline
   moves it to `offer_declined`; withdrawal and expiration restore the saved
   prior eligible status. Every application status transition and its
   offer-specific event use the centralized transition service in the same
   database transaction as the offer update.
2. [x] Candidate access is derived from the authenticated user's candidate
   profile and application ownership; offer IDs alone never authorize access.
   Recruiter access is derived from application → job → company and an active
   company member with `offers.manage`. PostgreSQL's partial unique index in
   migration `0009_nasty_richard_fisk.sql` prevents concurrent draft/sent
   offers for one application while allowing terminal offer history. A
   uniqueness conflict returns HTTP 409.
3. [x] Enforce lazy expiration when offers are listed, retrieved, withdrawn,
   or answered. Database-clock conditional updates serialize expiry with
   acceptance/rejection and withdrawal; the offer, application restoration,
   and expiration event commit atomically. Expired action attempts return
   `409 OFFER_EXPIRED` with the updated offer ID and status. No periodic
   background expiration worker or scheduler is configured.
4. [x] Add application-linked conversations/messages/read receipts and
   user-scoped Inbox notifications. Message idempotency and receipt uniqueness
   are database-enforced. Status notifications share the existing application
   transition transaction; a database outbox records and retries notification
   delivery to the Inbox.
5. [x] Connect recruiter/candidate offer workflows, the shared Inbox,
   individual and supported bulk application status transitions, recruiter
   status history, notification feeds, read actions, navigation, and unread
   counts to the authenticated APIs. The client uses role-specific operations
   and invalidates related React Query caches after mutations.
6. [ ] Add a distinct authorized bulk status-update message endpoint. Do not
   implement this through an assumed route; the status page states that this
   custom-message integration is pending and uses the existing bulk status API
   only.

**Exit:** offer, conversation, messaging, read-receipt, status-notification,
and Inbox delivery persistence are implemented and the supported frontend
flows are now connected. Full phase exit still requires a separate authorized
bulk status-update messaging workflow and verification against a migrated,
running database.

### Phase 6 — Activity, dashboard, and reports

**Status: Dashboard aggregates implemented; activity and extended reports
remain pending.**

1. [x] Implement company-authorized dashboard aggregates for active jobs,
   total applications, distinct candidates, pending reviews, scheduled
   interviews, open offers, and pipeline stages. Counts are database
   aggregates over all authorized records, not the current page.
2. Derive the activity feed from audit events and add remaining report
   aggregates with agreed definitions/time zones. Unsupported report values
   and activity are not presented as live data.
3. Add filters/date range and tenant-safe cache invalidation for the remaining
   reports when their backend support exists.

**Exit:** totals reconcile to the same underlying records and never include
another company.

### Phase 7 — Billing

**Status: Not started.**

1. Integrate the selected billing provider, secure checkout/portal, persisted
   subscription state, signed/idempotent webhooks, and role permissions.
2. Replace local plan/cancel state; disable actions until provider state is
   confirmed.

**Exit:** sandbox checkout/change/cancel/webhook/replay tests pass and UI
reflects authoritative subscription status.

### Phase 8 — Cutover and fixture retirement

**Status: Partially started; supported offer, message, notification, and
application-status screens now use backend APIs. Other unsupported recruiter
flows remain gated or fixture-backed. Full fixture retirement and
tenant-isolation E2E remain.**

1. Run migration/backfill checks, tenant isolation suite, full recruiter
   E2E, performance checks, and operational review.
2. Enable feature flag for a test tenant, monitor, then roll out gradually.
3. Remove recruiter imports/use of mock data and fake success timers; retain
   fixtures only for explicit non-production visual tests.

**Exit:** §12 readiness gate passes; rollback and support runbooks are
available.

## 12. Explicit definition of ready

Recruiter backend integration is **ready** only when all of the following are
true:

1. Every recruiter route in `artifacts\maqbool\src\App.tsx:73–102` is either
   backed by its documented, authorized API and durable storage or is
   intentionally hidden/disabled with a clear unavailable state. There is no
   visible recruiter workflow that reports a local-only action as successful.
2. No live recruiter screen or shell search uses `MOCK_*`,
   `RECRUITER_NOTIFICATIONS`, `INITIAL_COMPLETION_DATA`, local synthetic
   domain records, or stale fallback fixtures as server data. API errors never
   silently turn into empty success or mock success.
3. Company context, invitations, membership role checks, job ownership, and
   application/interview/offer/message/notification/report tenant scoping are
   enforced server-side and covered by cross-tenant tests, including direct
   URL/ID tampering and aggregate/search paths. Candidate directory, profile,
   search, comparison, resume, interview, offer, and pipeline access requires
   an application to an active authorized company job.
4. Job drafts/statuses, applicant transitions and audit history, interviews,
   feedback/questions, offers, messages, notification read state, company
   settings, and team membership persist across reloads. Billing is
   provider-backed and webhook-verified before billing actions are enabled.
5. Every page has tested loading, empty, retry/error, unauthorized, stale
   conflict, and mutation-pending/success behavior. Bulk and delivery actions
   report partial failures accurately; no duplicate mutation is created by a
   retry.
6. Schema migrations/backfills and repeatable seeds pass; seeded two-company
   fixtures demonstrate isolation and are not imported as production users.
   Resume/candidate PII access and audit/log redaction pass security checks.
7. API route/schema tests, relevant frontend helper/page tests, typecheck,
   production build, migration tests, and recruiter E2E flows pass. The
   two-tenant E2E suite demonstrates both authorized operation and denied
   cross-tenant access.
8. Operational readiness includes a feature-flagged rollout, health/error
   monitoring, migration/rollback steps, documented role and status
   semantics, and ownership of email/billing-provider configuration.

## Repository references

- `BACKEND_FRONTEND_INTEGRATION_PLAN.md` — current API client, cookie auth,
  React Query, environment, test and integration conventions; explicitly
  excludes recruiter/company APIs.
- `artifacts\maqbool\src\App.tsx:73–103` — recruiter route registry and
  role-gated shell.
- `artifacts\maqbool\src\components\layout\recruiter-shell.tsx:18–135` and
  `artifacts\maqbool\src\components\layout\app-shell.tsx` — recruiter nav,
  global search, notification count, account/navigation state.
- `artifacts\maqbool\src\lib\mock-data.ts:29–500+` — mock user, job,
  candidate, application, interview, notification, stats, conversations and
  activity sources; recruiter-specific imports are identified per screen in
  §2.
- `lib\db\src\schema\core.ts:19–247` and
  `lib\db\drizzle\0000_fuzzy_kid_colt.sql`,
  `lib\db\drizzle\0001_saved_jobs.sql` — current enums/tables/FKs/indexes and
  migration baseline.
- `artifacts\api-server\src\routes\index.ts:1–14`,
  `artifacts\api-server\src\middlewares\auth.ts:62–141`,
  `artifacts\api-server\src\routes\jobs.ts:45–369`,
  `artifacts\api-server\src\routes\candidates.ts:118–746`, and
  `artifacts\api-server\src\routes\auth.ts:78–321+` — current mounted
  endpoints, auth/role middleware, and candidate/public-job behavior.
- `lib\api-zod\src\candidates.ts` and `lib\api-zod\src\jobs.ts` — current
  request-schema conventions to extend.
- `artifacts\api-server\src\jobs.test.ts`,
  `artifacts\api-server\src\candidate-applications.test.ts`,
  `artifacts\api-server\src\candidates.test.ts` — existing backend test
  patterns.
