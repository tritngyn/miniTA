# miniTA frontend prototype (PA3 §6.1–6.3)

Interactive React + TypeScript + Vite prototype used to produce the screen inventory,
the 28 standard screenshots and the accessibility evidence for PA3 §6.

Status: **P2 complete** — all 22 Screen IDs and 28 standard images implemented. Nineteen of
them were built in P2 on top of the approved navy + blue design system. A public homepage at
`/` introduces the product and links into the demo; it has no business Screen ID.

## Requirements

Node 20+ and npm. Nothing else; the Geist Sans woff2 files are committed under `public/fonts`.

```bash
npm install
npm run dev          # http://localhost:5173  (redirects to /gallery)
```

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server with HMR |
| `npm run build` | `tsc --noEmit` plus a production build into `dist/` |
| `npm run preview` | Serve the built app on port 4173 |
| `npm run shoot` | Build, then capture all 28 standard images |
| `npm run shoot:one -- SCR-07` | Capture one Screen ID (comma separated list allowed) |
| `node scripts/screenshot.mjs --evidence` | Capture the extra scenario states into `redesigned/evidence` |
| `npm run shoot:home` | Capture the homepage at 1280×800 and 390×844 into `redesigned/evidence` |
| `npm run check:manifest` | Verify 22 Screen IDs, 28 image paths and the frozen basenames |
| `npm run a11y` | axe (WCAG 2.0/2.1/2.2 A/AA), contrast pairs, keyboard trace, hover/selected/error states |
| `npm run test:flows` | Browser checks for authentication, job management and reassignment, rubric validity, applications, tracking and status flows |

`shoot`, `a11y` and `test:flows` start `vite preview` themselves and stop it afterwards. If
bundled Chromium is missing, the scripts fall back to the installed Chrome channel
(`PLAYWRIGHT_CHANNEL=edge` switches to Edge).

## API and mock mode

The API client uses the same-origin `/api` base path and server-managed staff sessions. The
default mode is `real`; API failures are returned as errors and never replaced with fixture
successes. To use the existing shared fixtures during frontend development, explicitly set
`VITE_API_MODE=mock` before starting Vite. In PowerShell:

```powershell
$env:VITE_API_MODE = 'mock'
npm run dev
```

Mock authentication uses the existing demo users and the password `secret-demo`:

| Email | Role |
| --- | --- |
| `maya.chen@example.com` | Recruiter |
| `lena.fischer@example.com` | Hiring Manager |
| `marco.silva@example.com` | Hiring Manager |

Mock sessions and CSRF values exist only in memory and reset on reload. Clear `VITE_API_MODE`
or set it to `real` to use the backend. Real authentication uses the agreed
`/api/auth/session`, `/api/auth/login` and `/api/auth/logout` contract; it does not fall back
to mock mode after an API error.

## Application routes and authentication

| Route | Access | Reused screen |
| --- | --- | --- |
| `/login` | Public staff sign-in | SCR-01 |
| `/dashboard` | Recruiter | SCR-21 |
| `/jobs`, `/jobs/new`, `/jobs/:jobId`, `/jobs/:jobId/edit` | Recruiter | SCR-06, SCR-05, SCR-07 |
| `/applicants`, `/applicants/:applicationId` | Authenticated staff; backend remains authoritative for assignment access | SCR-04, SCR-17 |
| `/applicants/:applicationId/scorecard` | Recruiter | SCR-19 |
| `/hiring-manager/applicants/:applicationId/scorecard` | Hiring Manager | SCR-19 |
| `/public/jobs/:slug`, `/public/jobs/:slug/apply`, `/candidate/tracking` | Public Candidate routes | SCR-22, SCR-12, SCR-15 |
| `/access-denied` | Authenticated staff with an unsupported role | SCR-03 styling |

Product `/public/jobs/:slug` uses the anonymous public jobs API and maps to SCR-22. Product
`/public/jobs/:slug/apply` loads the slug-specific public job and renders the API-integrated SCR-12
application form. Applicant review and candidate tracking are not API-integrated; those remain
prototype behavior until their implementation milestones.

## Job management routes and API limits

Product routes `/jobs`, `/jobs/new`, `/jobs/:jobId`, and `/jobs/:jobId/edit` use the centralized
jobs API client. `/screens/SCR-05`, `/screens/SCR-06`, and `/screens/SCR-07` remain the original
prototype screens backed by the local demo store. Job creation uses `POST /api/jobs`, list/detail
use `GET /api/jobs` and `GET /api/jobs/{jobId}`, edits use `PATCH /api/jobs/{jobId}`, and assignment
changes use `PUT /api/jobs/{jobId}/assignments`. Mutations send the current CSRF token.

Recruiters use `GET /api/jobs/hiring-managers` to load active Hiring Managers and can replace
assignments for Draft, Published and Closed jobs. `GET /api/jobs/{jobId}/assignment-history`
returns changes in order, with `id`, `changedAt`, `changedBy` (ID and name),
`previousManagers` and `assignedManagers`. History starts after migration
`0005_job_assignment_history`. Mock mode keeps history in memory for the current session.
The API still omits `updatedAt` from job details.

The frontend does not block Job Details/JD edits based on lifecycle state because that restriction
is still a proposal. The current backend `PATCH` endpoint returns `409` for non-Draft jobs; this
response is shown as an API error. Product rubric editing uses the documented Draft-only
`PUT /api/jobs/{job_id}/rubric` and approval uses the separate
`POST /api/jobs/{job_id}/rubric/approve` endpoint. Screening questions are saved through the
documented job `PATCH` field. Published and Closed rubrics are read-only in the product UI and
the explicit mock API rejects their mutations with `409`. No rubric publishing workflow is part
of this frontend milestone.

The legacy gallery rubric fixture has group weights, including a “Screening responses” scoring
group that is not part of the backend criterion contract. Gallery data remains unchanged. Product
mock jobs expose independent, contract-shaped rubric instances and do not share mutable gallery
rubric records. Real API mode uses only the documented endpoints and never falls back to mocks.

Product job publication uses `POST /api/jobs/{jobId}/publish` and requires a Draft job, nonblank
title/description, and an Approved rubric whose positive weights total exactly 100%. A repeated
publish follows the Draft-only backend contract and returns `409 JOB_NOT_DRAFT`; the UI disables
the action after success and refreshes job state after a `409`. Recruiter-only route guards remain
in place, with backend authorization authoritative. The public route `/public/jobs/:slug` reads
only `GET /api/public/jobs/{slug}` and displays its safe public response fields. Published jobs
link to the SCR-12 candidate form; Closed and unavailable jobs cannot open that form. The candidate
form submits multipart data to the public application API and shows a receipt only after HTTP 201.
A successful submission displays the reference code and email delivery status from the response;
form failures keep the Candidate on the form.

The backend currently returns `publicUrl` as `/jobs/{slug}`, while this frontend's public product
route is `/public/jobs/{slug}`. After a successful publish the frontend maps the returned slug to
its public route for display and copy. Aligning `publicUrl` with the deployed frontend route remains
an API/deployment contract decision; this PR does not change the backend.

## Applicant inbox and detail — Applicant Review API Contract v3

Product `/applicants` (SCR-04) and `/applicants/:applicationId` (SCR-17) use the typed
`applicantReviewApi` and explicit synthetic mocks. The verified contract and implementation are on
`origin/feature/gman-applicant-review` at backend commit `562a535`. It defines `GET
/api/applications` with `q`, `jobId`, `status`, `sort`, `page`, and `pageSize`; detail uses `GET
/api/applications/{applicationId}`. Both use the existing same-origin `minita_session` cookie. The
frontend does not send role or staff identity; backend scope is authoritative. Responses map
`matchState` and `matchScore`. Applicant Detail also reads `evidence`, displays a completed score
of `0%` and handles an empty evidence array. The detailed criterion view is deferred.

The private CV endpoints are `GET /api/applications/{applicationId}/cv` and
`GET /api/applications/{applicationId}/cv?download=true`. The client checks the HTTP status before
reading PDF bytes, sends `Accept: application/pdf` with same-origin credentials, uses the returned
safe filename for downloads, and handles JSON denial/missing-file errors. Session expiry causes a
session recheck; stale inbox/detail data is refreshed when the protected page becomes visible again.
Hiring Managers see only their currently assigned jobs' Shortlisted applications; the backend
rechecks scope on each list, detail, and CV request. Synthetic applicant data and CVs stay isolated
from the gallery fixtures.

The review client lives in `src/api/applicantReviewApi.ts`; this leaves `src/api/applications.ts`
available for the separate anonymous Candidate submission client from #16. That separation avoids
the same-path export collision between the staff review and public submission APIs. The current
browser suite intercepts API requests to verify request construction, session cookie use, v3-shaped
responses, Recruiter and Hiring Manager states, PDF bytes, download naming, and 401/403/404 errors.
Backend contract v3 records the approved O-1/O-5/Q-A1/Q-A4/CL-01 decisions and its PostgreSQL test
results.

Matching-score sorting remains unavailable in real mode; the existing score-sort affordance is
mock-only and the real scoring UI is deferred to PR-12. Notes and scorecard editing are separate API milestones.

PR-10 uses Applicant Review API Contract v4 at backend commit `c795b68`. Product SCR-20 at
`/applicants/:applicationId/status` uses the transitions returned by Applicant Detail. Confirm sends
`PATCH /api/applications/{applicationId}/status` with the expected status and the session CSRF token.
Applicant Detail reads `GET /api/applications/{applicationId}/status-history` in the current staff
scope. Success and HTTP 409 trigger fresh reads, and opening the inbox fetches the current list.

## Recruitment Dashboard metrics (SCR-21)

Recruiters use `/dashboard`. Mock mode uses PA4 TC-25 rows D1–D6 from sections 4.2.25
and FR-32–34, with a fixed reporting instant of 2026-12-14 00:00 UTC. Real mode reads the Recruiter dashboard API. The job selector sends a jobId filter to the backend.

- **Current counts** count each application ID once by job and official current status.
  These totals include all submission dates for the selected jobs.
- **Matching distribution** counts Completed scores in `[0,25)`, `[25,50)`, `[50,75)`,
  and `[75,100]`. Pending and Failed/N/A are separate counts. The unfiltered TC-25 score
  bins contain **1, 0, 2, 1** records, with one Pending and one Failed/N/A.
- **30-day conversion** uses the selected jobs' unique submissions from
  `[reporting instant − 30 × 24 hours, reporting instant]` in UTC. Submission reaches Applied.
  Each later stage is reached once per application when status history records an entry into
  that stage by the reporting instant. Divide the current stage reach by the previous stage
  reach from the same cohort, then display the percentage to at most one decimal place.
  A zero denominator displays N/A. D6 remains in current counts and score bins but falls
  just outside the cohort. D1–D5 give **5 → 3 → 2 → 1** and **60%, 66.7%, 50%**.

The same job filter applies to all three sections. `JOB-PUB-2` contains only D5 at 100% and
reaches only Applied. The empty authorized dataset yields zero counts and N/A conversion.
The browser checks cover these scenarios and retry after a mock load failure.

## Screens and scenarios

| Route | Screen | Scenarios |
| --- | --- | --- |
| `/` | Public homepage (supplementary, no Screen ID) | — |
| `/gallery` | Review gallery (never captured) | — |
| `/screens/SCR-01` | Login | `?state=loading` |
| `/screens/SCR-02` | Login error | — |
| `/screens/SCR-03` | Access denied | — |
| `/screens/SCR-04` | Applicant Inbox | `?state=empty`, `?job=JOB-FE` |
| `/screens/SCR-05` | Create / edit job | `?state=new`, `?state=validation`, `?job=` |
| `/screens/SCR-06` | Job postings | `?state=empty` |
| `/screens/SCR-07` | Job detail, publish, close | `?state=draft`, `?state=closed`, `?job=` |
| `/screens/SCR-08` | Rubric builder (manual); product equivalent `/jobs/:jobId/rubric` | `?job=` |
| `/screens/SCR-09` | Rubric builder — error | preloaded invalid weights |
| `/screens/SCR-10` | AI rubric draft — JD input | `?state=unavailable`, `?state=invalid` |
| `/screens/SCR-11` | Review AI rubric draft | — |
| `/screens/SCR-12` | Application form | `?state=duplicate` |
| `/screens/SCR-13` | Application form — error | preloaded missing fields |
| `/screens/SCR-14` | Application submitted | `?application=` |
| `/screens/SCR-15` | Status portal (magic link) | `?state=expired`, `?state=invalid`, `?application=` |
| `/screens/SCR-16` | Link unavailable / replacement | `?state=invalid` |
| `/screens/SCR-17` | Applicant detail | `?state=extraction-failed`, `?application=` |
| `/screens/SCR-18` | Internal notes | `?application=` |
| `/screens/SCR-19` | Human scorecard | `?state=incomplete`, `?application=` |
| `/screens/SCR-20` | Update application status | `?state=confirmed`, `?application=` |
| `/screens/SCR-21` | Recruitment dashboard | `?state=empty`, `?state=error` |
| `/screens/SCR-22` | Public job page | `?state=closed` |

Screen IDs and image basenames are frozen. Extra states are query parameters on the same
screen, never new IDs. `SCR-09` and `SCR-13` reuse the SCR-08 and SCR-12 components.

The homepage is a marketing surface, not a business screen: it introduces who miniTA is for,
shows five cropped screenshots of the prototype and links to `/gallery`, SCR-01 and SCR-22.
It is not part of the 28-image set and has no entry in `screen-manifest.json`.

## Screenshots

Output: `../miniTA-screen-images/redesigned/screens/{hr-desktop,candidate-desktop,candidate-mobile}`
with the same basenames as the original images. Scenario evidence goes to
`../miniTA-screen-images/redesigned/evidence`.

| Group | Viewport | DPR | Result |
| --- | --- | --- | --- |
| `hr-desktop`, `candidate-desktop` | 1280 × 800 | 1 | full page, variable height |
| `candidate-mobile` | 390 × 844 | 2 | 780px wide full page |

Each capture waits for the app-ready marker and `document.fonts.ready`, disables transitions,
resets the fixture by loading the page fresh and records browser, viewport, route and scenario
in `redesigned/docs/{screenshot,evidence}-run.json`.

## Review workflow

1. `npm run dev`, open `/gallery`.
2. Pick a screen or scenario; use `Reset demo data` after trying actions (the fixture is shared
   by every screen and lives only in memory).
3. `npm run check:manifest`, `npm run a11y`, `npm run test:flows` to refresh evidence.
4. `npm run shoot` and `node scripts/screenshot.mjs --evidence` for images.

## Structure

```
screen-manifest.json        single source for gallery, capture and completeness
src/theme.ts                tokens, MUI theme, status palette
src/data/fixtures.ts        shared demo data, fixed clock, magic links, AI draft
src/data/store.tsx          in-memory store, reset, job/rubric/application actions
src/components/             shell, page header, fields, status chip, callout, dialogs,
                            stage rail, pipeline strip, applicant header
src/screens/auth/           SCR-01, SCR-02, SCR-03
src/screens/hr/             jobs, rubric, applicant, notes, scorecard, status, dashboard
src/screens/candidate/      application, submitted, status portal, link, public job
src/screens/public/         homepage (Persuade surface, local CSS)
src/gallery/                review-only gallery
scripts/                    screenshots, homepage shots, manifest check, accessibility, flow checks
public/homepage/            cropped homepage images derived from the standard screenshots
PRODUCT.md, DESIGN.md       product truth and design system decisions
```

## Known limits

No backend, auth, database, email, AI or PDF processing. File choice is validated in the
browser and only its name is kept. Role gating, magic-link validation and status permissions
are rendered, not enforced. Open issues (PDF scan, email recovery, Hiring Manager rights,
matching basis, scorecard scale, status transitions) are listed in `PRODUCT.md` and on the
gallery page.
