# miniTA PA5 · Implementation, deployment and retrospective

**Owner** Nguyễn Cao Triết  
**Evidence date** 13 December 2026  
**Build under review** Local `codex/pa5-backend` worktree based on main `0bbaa18`
and applicant review `c795b68` at integration merge `e822d4a`.
The PA5 implementation is in the working tree.
This draft supports the team report. Release approval and team sign-off are pending.

## 1. Member contribution assessment

| Student ID | Member | Role and scope | Evidence | Contribution |
| --- | --- | --- | --- | --- |
| 24127572 | Nguyễn Cao Triết | Team lead, job and rubric backend, matching, notes and scorecards, dashboard, release verification | [PR 19](https://github.com/tritngyn/miniTA/pull/19), [PA5 API contract](../../docs/pa5-backend-contract.md), [regression tests](../../source/backend/tests/test_pa5_backend.py) | Awaiting team sign-off |
| 24127447 | Phùng Gia Mẫn | Applicant authorization, inbox, CV and status, QA and traceability | [Applicant review snapshot](https://github.com/tritngyn/miniTA/tree/c795b68), [applicant contract](../../docs/applicant-api-contract.md) | Awaiting team sign-off |
| 24127323 | Tống Vân Anh | Frontend flows, integration, browser QA and demo | [PR 15](https://github.com/tritngyn/miniTA/pull/15), [PR 16](https://github.com/tritngyn/miniTA/pull/16) | Awaiting team sign-off |
| 24127207 | Nguyễn Thục Nghi | Auth and database integration, application submission, candidate tracking and recovery | [PR 5](https://github.com/tritngyn/miniTA/pull/5), [PR 6](https://github.com/tritngyn/miniTA/pull/6), [PR 20](https://github.com/tritngyn/miniTA/pull/20) | Awaiting team sign-off |

Confirm the four PA5 percentages from task and review evidence and check that the
total is 100% before submitting.

## 2. Implementation

### 2.1. Source code and structure

| Repository location | PA3 responsibility |
| --- | --- |
| [source/frontend](../../source/frontend) | Browser client for Recruiter, Hiring Manager and Candidate workflows |
| [source/backend/app](../../source/backend/app) | FastAPI routes, authentication, job/rubric workflow, applications, reviews, matching and tracking |
| [source/backend/alembic](../../source/backend/alembic) | Versioned PostgreSQL data model |
| [source/backend/tests](../../source/backend/tests) | Business and API regression tests against PostgreSQL |
| [docker-compose.yml](../../docker-compose.yml) | API, PostgreSQL, private CV volume, matching worker and local Mailpit |
| [.github/workflows/ci.yml](../../.github/workflows/ci.yml) | CI jobs for migrations, seed, backend pytest and frontend typecheck |

See the [miniTA repository](https://github.com/tritngyn/miniTA), [setup guide](../../README.md)
and [PA5 frontend handoff](../../docs/pa5-backend-contract.md). Release tag is pending.

### 2.2. Feature status

Statuses refer to the full user workflow on an integrated release build.
The local evidence column records which parts have been exercised.

| Feature / use case | PA2 priority | Status | Local evidence and remaining work |
| --- | --- | --- | --- |
| F01 / UC-01 · Staff authentication and authorization | Must | Partial | Staff login, CSRF and role access passed in local regression. Verify HTTPS session handling on staging. |
| F02 / UC-02 · Job lifecycle | Must | Partial | Draft, manager assignment, publish, stable public URL, closure and submission rejection passed locally. Connect and verify the Recruiter Close action on the integrated frontend. |
| F03 / UC-03 · Rubric | Must | Partial | Manual save/approval and AI success, timeout, malformed output and unavailable provider passed with a stub. Verify live provider and frontend fallback. |
| F04 / UC-04 · Candidate application | Must | Partial | Twenty fictional PDF submissions passed through the running API and persisted. Candidate form UI is on main in PR 16. Run integrated browser and staging acceptance. |
| F05 / UC-05 · Tracking and recovery | Must | Partial | Real SMTP delivery to local Mailpit, token lookup and changed Candidate status passed. Recovery has backend regression; verify the frontend and staging SMTP. |
| F06 / UC-06 · Matching | Must | Partial | Automatic matching, 0%, failure, evidence and safe retry passed locally. Verify UI rendering and NFR-02 on staging. |
| F07 / UC-07 · Applicant review | Must | Partial | Scope, internal notes, scorecards and independent official status/history passed locally. Verify the combined frontend and QA matrix. |
| F08 / UC-08 · Dashboard | Should (FR-32), Could (FR-33/34) | Partial | Counts, 25/50/75 bands, status history and empty results passed locally. Connect dashboard UI and run TC-25 on the release candidate. |

### 2.3. Coding conventions and review evidence

FastAPI routes use typed request and response schemas, shared staff authorization
and the standard error body with field-level errors. Transactions protect job
lifecycle changes, persisted matching results and scorecard writes. Python files
use explicit imports and Alembic revisions track database changes.

The local first-parent history of main `0bbaa18` shows **18 pull-request merges**
from the start of the repository. The total review count and exact comment text
await the team’s PR evidence. Two traceable review-fix commits cover disabling
rubric edits during pending saves and handling concurrent publishing conflicts
in the confirmation dialog. [Rubric editor fix](https://github.com/tritngyn/miniTA/commit/9659298) ·
[Publish conflict fix](https://github.com/tritngyn/miniTA/commit/13a8c35)

### 2.4. Static analysis

Ruff passed on backend application, tests and migration files using import,
syntax, and Pyflakes rules `E4,E7,E9,F`. TypeScript typechecking was part of
the frontend production build. A broader Ruff profile flagged style rules
across the existing tree and was outside this run’s pass criteria.
The frontend build reported a bundle-size warning.
[Static analysis result](evidence/backend-ruff.png)

### 2.5. Deviations and implementation decisions

- The code uses the existing `source/frontend` and `source/backend` directories.
- Matching reuses the existing `pypdf` parser for upload validation and worker extraction.
  Its scoring is deterministic and uses the approved rubric and CV text.
- PostgreSQL stores queued work and matching results. The matching service reads
  the shared private CV volume and commits evidence and final work status together.
- Scorecard ratings use four constrained columns on one record. The note, rating
  and recommendation workflows use the applicant review permission rules.
- The review migration joins the two previously published Alembic heads for
  status history and tracking recovery, allowing upgrades from either path.

## 4. Deployment

### 4.1. Environment and verification

Local verification used Docker Compose, PostgreSQL 16, the API and matching
worker images, a private CV volume and Mailpit. Alembic upgraded a clean database
to `0008_application_reviews`, including independent upgrade tests from both
previous branch heads. Running the seed twice returned the same record counts. The API smoke covered login, publication, twenty applications, real local
SMTP, Candidate tracking, changed official status, Hiring Manager scope, notes,
scorecards, original CV retrieval, dashboard totals and closing the job. The smoke
processed the queued email through the existing one-shot tracking worker.

A custom-format PostgreSQL dump and private-CV archive were restored into an
isolated database and directory. The restored data contained 20 applications,
one note and one scorecard. The selected application’s status, result and private
CV key matched the source, and the original and restored PDFs had identical SHA-256
digests.

| Check | Result |
| --- | --- |
| Backend pytest on PostgreSQL | 127 passed, including nine targeted PA5 cases. Backend coverage is 92% statement and 73% branch. [Coverage report](evidence/backend-coverage.png) |
| Frontend TypeScript and production bundle | Passed |
| Frontend Playwright | 76/76 checks passed with an explicit mock build, including the separate real-mode browser request test with intercepted API responses. [Browser flow results](evidence/browser-flow.json) |
| NFR-01 local sustained API checks | 50 concurrent sessions for 300 seconds. 11,250 successful requests and zero HTTP or transport errors. Highest endpoint P95 was 1.859 seconds. |
| NFR-02 local PDF processing | 20 synthetic selectable-text PDFs, P95 1.157 seconds on the final smoke run, including upload and polling |
| Staging HTTPS, test accounts and end-to-end acceptance | Pending. The team has no HTTPS staging environment yet. |

The NFR-01 load used one FastAPI instance on Docker Desktop’s Linux engine
with 8 CPUs and 7.6 GiB RAM available to Docker. It used 50 independent staff
sessions and up to one request per second per session. Sessions rotated across
these four read endpoints. The measured image predates the final change that
records the closure timestamp during the Close Job request.

| Read endpoint | Requests | P95 |
| --- | ---: | ---: |
| Public job | 2,812 | 1.203 s |
| Staff jobs | 2,813 | 1.859 s |
| Applicant inbox | 2,811 | 1.781 s |
| Dashboard | 2,814 | 1.766 s |

Repeat the performance checks on the deployment environment with the integrated
frontend and representative PDFs.

### PA4 evidence for QA

| PA4 cases | Local backend evidence |
| --- | --- |
| TC-11–13 | Job and rubric regression covers Draft editing, approval/publish and assignment history. The PA5 closure case covers the close timestamp, existing application, stable public slug and blocked new submissions. |
| TC-14–15 | Provider stubs exercise preview, invalid weights, timeout and unavailable service. The same test verifies manual save and explicit approval after each response. |
| TC-16–17 | Tests exercise 65% criterion scoring, 70% through the worker, Completed 0%, failure without partial evidence, and safe retry without an official status event. |
| TC-03–05 and TC-19 | Notes persist on the selected application with Recruiter author and timestamp. Scorecards enforce current job assignment and Shortlisted scope, four ratings, Hiring Manager comments and one recommendation. |
| TC-25 | Dashboard reconciliation covers counts, Completed 0%, the 75-point boundary, Pending and Failed, the 30-day cohort and the empty denominator. |

See [job and rubric tests](../../source/backend/tests/test_jobs_rubric.py) and
[PA5 backend regression tests](../../source/backend/tests/test_pa5_backend.py).
Full PA4 acceptance depends on the integrated release build.

### 4.2. Release and user guide

Use the [README](../../README.md) to configure, migrate, seed and start the
application and matching worker. Use the [API handoff](../../docs/pa5-backend-contract.md)
for routes, request payloads and fallback behavior.

Draft release notes for `v1.0.0` include preserved closed job links, AI-assisted
rubric previews with manual fallback, weighted PDF matching with supporting text,
Recruiter notes, authorized human scorecards, dashboard metrics, and the migration
joining tracking and official status history.

To prepare staging, deploy the reviewed backend and frontend build, configure the
HTTPS reverse proxy and the frontend’s same-origin `/api` route, use private
PostgreSQL/CV volumes and keep SMTP and AI configuration in environment variables.
Set `TRACKING_PAGE_URL` to the HTTPS frontend’s `/candidate/tracking` route after
the tracking UI is integrated.
Run migrations, start matching and configure how staging will run the tracking
worker for queued emails. Provide fictional test accounts through the team’s
internal channel. Attach the CI run, smoke result,
QA exit-criteria evidence and demo video to the release record before tagging.

## 5. Retrospective

| Item | PA1 baseline | Observed by 13 December |
| --- | --- | --- |
| Schedule | PA5 internal finish on 4 December and release baseline on 9 December | The team PA5 guide moved feature freeze to 16 December and release to 24 December. Backend and local smoke evidence are available. HTTPS staging remains pending. |
| Effort | 173 person-hours for PA5 | Actual team hours remain unconfirmed. Obtain each owner’s logged effort before calculating variance. |
| Scope | Release all Must features with automated and manual tests, a working deployment and setup instructions | Local PA5 backend scope is implemented. Integrated UI, staging and QA acceptance remain release work. Dashboard keeps the original Should/Could priorities. |

Feature contracts and PA4 fixtures made differences visible before release. For
example, tests distinguish Completed 0% from a failed result and verify that the
conversion cohort excludes older applications. A combined branch exposed two
Alembic heads that each passed independently. Resolving them in the review
migration removed a setup failure for the integrated environment.

The Waterfall phase gates meant the combined environment and cross-feature risk
received most attention late. A Scrum approach would put a working publish,
apply, track and review slice into an earlier Sprint and include shared migration,
browser smoke and deploy evidence in each Sprint’s Definition of Done.

Codex sped up the guide-to-code comparison, backend changes and test setup.
The first regression caught a missing criterion-evidence primary key and an
incorrect assumption about empty Draft rubrics. Local test execution and fault
injection verified the corrections. Live-provider and public deployment
acceptance still need direct verification.

## 7. AI usage log

| Member | Tool | Task or purpose | How the output was verified and changed |
| --- | --- | --- | --- |
| Nguyễn Cao Triết | OpenAI Codex | Compared PA5/PA4 scope with Git, implemented PA5 backend features, and drafted the API handoff and report | Checked route contracts and role rules against the guides. Ran PostgreSQL migrations, 127 backend tests, frontend build, Docker/Mailpit smoke and backup/restore. Corrected the Alembic heads and matching evidence persistence after test failures. Verified AI success and fallback using a stub. |

Collect reviewed AI logs from the other members and insert them in the team submission.

## Presentation notes for Triết

miniTA helps Recruiters move applications through a hiring pipeline and gives Hiring
Managers a defined role in reviewing shortlisted candidates. I will cover the backend,
the release checks and what the team learned from integration.

A Recruiter creates a job, approves a weighted rubric and publishes a public link.
Candidates use that link to submit a PDF and receive a tracking email. When a job
closes, the same link shows that applications are closed. Recruiters can continue
reviewing the applications already submitted.

Matching runs in a background worker. It reads the private CV and the approved
rubric recorded with the application. Each matched criterion has supporting CV text.
A completed zero score means the worker found no matching criterion. An extraction
failure gives the reviewer an N/A result and leaves the CV available for manual review.
Reviewers record their judgments in scorecards, and a separate Recruiter action
changes the official status the Candidate sees.

We verified this with PostgreSQL and Docker. All 127 backend tests passed. The local
smoke exercised real email delivery to Mailpit and confirmed that the Candidate could
see a later status update. We processed 20 synthetic PDFs at a 95th-percentile time
of 1.157 seconds. In a separate five-minute test with 50 staff sessions, the slowest
measured API had a 95th-percentile response time of 1.859 seconds.

The Waterfall plan made the requirements clear, but combined testing uncovered
migration conflicts late. In Scrum, I would make a working publish-to-tracking slice
and its deployment evidence part of an earlier Sprint. The next release gate is
integrated browser and HTTPS staging evidence.
