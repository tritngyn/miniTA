# miniTA PA5 — Applicant Review API Contract v4

**Status:** Backend implementation verified locally on PostgreSQL; frontend integration and Candidate Tracking smoke testing remain pending. Full backend regression: 111 passed on 10 December 2026.
**Backend:** Phùng Gia Mẫn · **Frontend coordination:** Tống Vân Anh  
**Basis:** PA4 test cases TC-01–05, TC-13, TC-16–18 and TC-20; approved decisions O-1, O-5, Q-A1, Q-A4 and CL-01; backend implementation on feature/gman-applicant-review.

## 1. Conventions

- Same-origin base URL `/api`. Pass `/applications` (without duplicating `/api`) to `apiRequest<T>()` if `API_BASE_PATH` is `/api`; confirm config before integration.
- Staff authentication: existing `minita_session` HttpOnly cookie. No role/user ID from client. Existing session expiration applies. Mutations require `X-CSRF-Token`.
- JSON keys: camelCase. Timestamps: ISO 8601 with timezone; frontend handles display timezone. IDs are opaque strings.
- `ApplicationStatus`: `Applied | Under Review | Shortlisted | Hired | Rejected`.
- Errors use existing `{ "code": "FORBIDDEN", "message": "You do not have permission to access this application.", "fieldErrors": {} }` envelope.
- No real candidate data in mock fixtures. Never return `cvKey`, storage path, raw token or credentials.

## 2. Endpoint overview

| Method | Path | Role/scope | Delivery |
|---|---|---|---|
| GET | /api/applications | Recruiter / scoped HM | M2 |
| GET | /api/applications/{applicationId} | Recruiter / scoped HM | M2 |
| GET | /api/applications/{applicationId}/cv | Recruiter / scoped HM | M3 |
| PATCH | /api/applications/{applicationId}/status | Recruiter only | M3; implemented and locally tested |
| GET | /api/applications/{applicationId}/status-history | Recruiter / scoped HM | PR-10 integration; implemented and locally tested |

## 3. Authorization

- Recruiter: read all applications in current workspace (current schema is single-workspace).
- HiringManager: application must belong to a currently assigned job AND currently be Shortlisted. Apply the condition in database queries before search, ordering, pagination and counts. Recheck on every detail/CV/history request; no stale assignment from session or client. Unknown staff roles denied.
- Existing applications of Closed jobs remain readable within the same scope. No automatic change in application status.
- Anonymous and candidate tracking tokens cannot authenticate staff APIs. Under O-5, Candidate Tracking exposes submitted information and official status only. Original CV access is restricted to authorized staff.
- HM cannot read or write internal notes or change official status. Notes and scorecards have separate owner contracts; this base detail response does not return them for either role.
- Under approved O-1, HM search, filtering, sorting, counts and pagination operate strictly within assigned Shortlisted applications.

- Status history read access: Recruiters and Hiring Managers within their existing application scope, confirmed by Triet on 10 December 2026. Hiring Managers remain unable to update official status. Candidate and anonymous access is denied.

## 4. Applicant Inbox

`GET /api/applications?q=linh&jobId=job_001&status=Shortlisted&sort=newest&page=1&pageSize=20`

| Parameter | Type | Default | Meaning |
|---|---|---|---|
| q | string, optional | omitted | Case-insensitive literal substring of full name or email; trim whitespace |
| jobId | string, optional | omitted | Exact job ID |
| status | ApplicationStatus, optional | omitted | Exact official status |
| sort | newest / oldest / match_score | newest | Submitted time descending/ascending or completed matching score descending |
| page | integer >=1 | 1 | 1-based page |
| pageSize | integer 1–100 | 20 | Page capacity |

All supplied filters combine with AND; the name/email search itself is OR. Pagination is an implemented technical convention, not a new business requirement. Invalid enum or pagination values: 422. Out-of-scope filters return no matching rows, not cross-scope data. Use application ID as deterministic tie-breaker; score sort places nonnumeric scores last, then newest, then ID. Score sorting is integrated with persisted matching results. Completed scores, including zero, are sorted numerically; Pending and Failed results have null scores and appear last.

200 example (fictional):

```json
{
  "items": [
    {
      "id": "app_demo_001",
      "referenceCode": "APP-DEMO-001",
      "fullName": "Linh Le",
      "email": "linh@example.test",
      "jobId": "job_demo_001",
      "jobTitle": "Frontend Engineer",
      "status": "Shortlisted",
      "submittedAt": "2026-12-02T04:00:00Z",
      "matchState": "Pending",
      "matchScore": null
    }
  ],
  "total": 1,
  "page": 1,
  "pageSize": 20
}
```

Empty response uses `items: []`, `total: 0`, requested page and pageSize. `total` is the number of scoped, filtered rows BEFORE pagination. An out-of-range page returns an empty items array with the true total.

## 5. Applicant Detail

`GET /api/applications/{applicationId}`

200 example (fictional):

```json
{
  "id": "app_demo_001",
  "referenceCode": "APP-DEMO-001",
  "fullName": "Linh Le",
  "email": "linh@example.test",
  "phone": "0900000000",
  "jobId": "job_demo_001",
  "jobTitle": "Frontend Engineer",
  "jobStatus": "Published",
  "status": "Shortlisted",
  "submittedAt": "2026-12-02T04:00:00Z",
  "answers": [
    { "questionId": "sq_demo_001", "prompt": "Why are you interested?", "answer": "I want to contribute to this role." }
  ],
  "cv": {
    "filename": "demo-cv.pdf",
    "sizeBytes": 12345,
    "url": "/api/applications/app_demo_001/cv"
  },
  "matchState": "Pending",
  "matchScore": null,
  "rubricId": "rubric_demo_001",
  "calculatedAt": null,
  "evidence": [],
  "permissions": {
    "canViewCv": true,
    "canReadNotes": false,
    "canAddNote": false,
    "canSubmitScorecard": true,
    "canUpdateStatus": false,
    "allowedTransitions": []
  }
}
```

Example is a scoped HM on a Published job. `permissions` expresses business permissions, not proof that the corresponding feature has been implemented; the UI must also respect integration availability. Recruiter note/status controls are separate from base read operations. Under approved Q-A4, Recruiters may update existing applications of Published and Closed jobs. canUpdateStatus is true only when at least one valid transition exists. allowedTransitions contains valid targets for authorized Recruiters and is empty for HM and terminal applications. Do not treat permission flags as security checks: backend independently validates every endpoint.

`submittedAt` maps from `Application.created_at`; `status` maps from `Application.status`. `answers` uses stored snapshots (`questionId`, `prompt`, `answer`). CV metadata maps from `cv_filename`/`cv_size`; generated URL is a protected endpoint, never a public storage path.

### Matching integration — aligned with Triết's handoff

- List returns `matchState: Pending | Completed | Failed` and `matchScore: number | null`.
- Completed has a real score in [0,100], including 0. Pending and Failed return null; display N/A in the score field, with the separate state label distinguishing Pending from Failed.
- Detail additionally returns `rubricId`, `calculatedAt`, and `evidence[]` ordered by the application's own rubric criterion order. Each completed criterion entry contains `criterionId`, `criterionLabel`, `criterionType`, `weightPercent`, `outcome` (Matched or Missing), `evidenceExcerpt`, and `evidenceNotFound`. Pending and Failed return `evidence: []`. No invented scores or supporting excerpts.
- Matching storage is integrated using `match_results` and `criterion_matches` from migration `0006_match_results`.
- `rubricId` is the non-null application rubric ID. `calculatedAt` is null for Pending and populated for persisted Completed or Failed results.
- `criterionType` follows `required_skill | preferred_skill | experience`. `weightPercent` is numeric, `evidenceExcerpt` is string or null, and `evidenceNotFound` is boolean.
- Missing result storage maps to Pending. Unknown persisted matching states return HTTP 503 with `MATCHING_UNAVAILABLE`.
- Result projection and score ordering are locally tested using seeded matching results; this does not verify the complete extraction and matching worker.

- Matching does not change official application status or status history. Score sorting uses actual completed scores, including 0, with nulls last.

Completed evidence example (fictional criterion, not an actual matching result):

```json
{
  "criterionId": "crit_demo_001",
  "criterionLabel": "JavaScript",
  "criterionType": "required_skill",
  "weightPercent": 40,
  "outcome": "Matched",
  "evidenceExcerpt": "Built a JavaScript application with React.",
  "evidenceNotFound": false
}
```

### TypeScript draft

```ts
export type ApplicationStatus = 'Applied' | 'Under Review' | 'Shortlisted' | 'Hired' | 'Rejected';
export type MatchState = 'Pending' | 'Completed' | 'Failed';
export type ApplicationSort = 'newest' | 'oldest' | 'match_score';
export interface ApplicationListQuery {
  q?: string;
  jobId?: string;
  status?: ApplicationStatus;
  sort?: ApplicationSort;
  page?: number;
  pageSize?: number;
}
export interface ApplicantSummary {
  id: string;
  referenceCode: string;
  fullName: string;
  email: string;
  jobId: string;
  jobTitle: string;
  status: ApplicationStatus;
  submittedAt: string;
  matchState: MatchState;
  matchScore: number | null;
}
export interface ApplicantListResponse {
  items: ApplicantSummary[];
  total: number;
  page: number;
  pageSize: number;
}
export interface ApplicantDetail extends ApplicantSummary {
  phone: string;
  jobStatus: 'Draft' | 'Published' | 'Closed';
  answers: { questionId: string; prompt: string; answer: string }[];
  cv: { filename: string; sizeBytes: number; url: string };
  rubricId: string;
  calculatedAt: string | null;
  evidence: {
    criterionId: string;
    criterionLabel: string;
    criterionType: 'required_skill' | 'preferred_skill' | 'experience';
    weightPercent: number;
    outcome: 'Matched' | 'Missing';
    evidenceExcerpt: string | null;
    evidenceNotFound: boolean;
  }[];
  permissions: {
    canViewCv: boolean;
    canReadNotes: boolean;
    canAddNote: boolean;
    canSubmitScorecard: boolean;
    canUpdateStatus: boolean;
    allowedTransitions: ApplicationStatus[];
  };
}
```

## 6. Private CV

- View: `GET /api/applications/{applicationId}/cv`.
- Download: `GET /api/applications/{applicationId}/cv?download=true`.
- Success: 200 binary `application/pdf`, Content-Disposition inline by default, attachment for download, safe original filename; `Cache-Control: private, no-store`. Recheck the same application authorization, then resolve only the server-stored key beneath the private storage directory. Do not expose file path or accept a user-supplied filename/path for lookup.
- Frontend uses same-origin URL or dedicated fetch with credentials `same-origin` and `Accept: application/pdf`. Check response status before reading `blob()`. Handle JSON error envelope on non-2xx; revoke object URLs when finished. Do not use current `apiRequest<T>()` to parse a successful PDF as JSON. No CSRF header needed for GET.
- Missing application/file: 404. Authenticated out-of-scope: 403; missing/expired session: 401. No PDF bytes on denial.

## 7. Official status update

`PATCH /api/applications/{applicationId}/status`

### Request

```json
{
  "expectedStatus": "Applied",
  "status": "Under Review",
  "confirmed": true
}
```

Requires a valid Recruiter session and `X-CSRF-Token`.
All three fields are required. `confirmed` must be a JSON boolean.
Unknown fields and invalid status values return HTTP 422.

### Successful response — HTTP 200

```json
{
  "id": "app_demo_001",
  "status": "Under Review"
}
```

### Approved transition policy — Q-A1

| Current status | Allowed target statuses |
|---|---|
| Applied | Under Review, Rejected |
| Under Review | Shortlisted, Rejected |
| Shortlisted | Hired, Rejected |
| Hired | None |
| Rejected | None |

Hired and Rejected are terminal. Skipped, backward and same-status transitions are rejected.

### Authorization and consistency

- Recruiter only; Hiring Managers cannot update official status.
- Existing applications of Published and Closed jobs remain eligible for permitted transitions under Q-A4.
- Explicit confirmation is required. Frontend Cancel must not send a mutation.
- `confirmed=false` returns HTTP 422 with `CONFIRMATION_REQUIRED`.
- A stale `expectedStatus`, disallowed transition or ineligible job state returns HTTP 409 with `CONFLICT`.
- The backend locks the application row using `SELECT FOR UPDATE` and rechecks its current status.
- The status update and one `status_changes` event are committed atomically.
- History records application ID, previous status, new status, authenticated actor and timestamp.
- Failed transactions roll back both writes.
- Concurrent requests with the same expected status permit only one successful transition; the stale request returns HTTP 409.
- Status changes are independent of notes, scorecards and automated matching under CL-01.
- After leaving Shortlisted, the application becomes inaccessible to Hiring Managers on their next protected request.

### Frontend integration

Use `permissions.canUpdateStatus` and `permissions.allowedTransitions` from Applicant Detail. Do not hard-code an independent transition policy.

Reload list, detail and status history after success. On HTTP 409, refresh the application before another attempt.

Candidate Tracking must expose the updated official status through the existing valid tracking link. Integrated smoke testing remains pending.

### TypeScript

```ts
export interface ApplicationStatusUpdateRequest {
  expectedStatus: ApplicationStatus;
  status: ApplicationStatus;
  confirmed: boolean;
}

export interface ApplicationStatusUpdateResponse {
  id: string;
  status: ApplicationStatus;
}
```

## 8. Status history

`GET /api/applications/{applicationId}/status-history`

### Authorization

- Recruiter: read history for applications in the current workspace.
- Hiring Manager: read only when the application belongs to a currently assigned job and is currently Shortlisted.
- Recheck authorization on every request, including after reassignment or status changes.
- Published and Closed job applications remain readable within the same scope.
- Requires a valid staff session cookie. No CSRF header is required for GET.
- Candidate tracking tokens do not grant access to this endpoint.

### Successful response — HTTP 200

Fictional example:

```json
{
  "items": [
    {
      "id": "history_demo_001",
      "fromStatus": "Applied",
      "toStatus": "Under Review",
      "changedBy": "usr_demo_recruiter",
      "changedByName": "Demo Recruiter",
      "changedAt": "2026-12-10T14:00:00Z"
    }
  ]
}
```

- Returns persisted official status transitions only.
- History is ordered by changedAt descending, then ID descending as a deterministic tie-breaker.
- An application without transitions returns `{"items": []}`.
- changedByName is resolved from the current staff account name, not a historical name snapshot.
- Reading history does not modify application status or create history events.
- No raw token, credentials, internal notes or storage keys are returned.

### Errors

- 401 UNAUTHORIZED / SESSION_EXPIRED: missing or invalid staff session.
- 403 FORBIDDEN: application outside the current staff scope.
- 404 APPLICATION_NOT_FOUND: unknown application ID.

### Frontend integration

- Fetch history when opening or reloading Applicant Detail.
- Refresh history after a successful official status update.
- Display previous status, new status, actor name and timestamp.
- Render an empty history state when items is empty.
- On authorization failure, do not retain or display previously loaded protected history.
- Hiring Managers may view history within scope even though canUpdateStatus is false.
- Do not generate fake history events from local frontend state.

### TypeScript

```ts
export interface StatusHistoryItem {
  id: string;
  fromStatus: ApplicationStatus;
  toStatus: ApplicationStatus;
  changedBy: string;
  changedByName: string;
  changedAt: string;
}

export interface StatusHistoryResponse {
  items: StatusHistoryItem[];
}
```

## 9. Error mapping

| HTTP | Code | Condition |
|---|---|---|
| 401 | UNAUTHORIZED / SESSION_EXPIRED | Missing or invalid staff session |
| 403 | FORBIDDEN | Role or application scope denied |
| 403 | CSRF_INVALID | Missing/incorrect mutation CSRF |
| 404 | APPLICATION_NOT_FOUND | Unknown application ID |
| 404 | CV_NOT_FOUND | Authorized application but CV file missing |
| 422 | VALIDATION_ERROR | Invalid input/query |
| 404 | JOB_NOT_FOUND | Associated job missing |
| 422 | CONFIRMATION_REQUIRED | Explicit confirmation is false |
| 409 | CONFLICT | Stale status, invalid transition or ineligible job state |
| 503 | MATCHING_UNAVAILABLE | Unknown persisted matching state |

Resource-specific codes follow the current backend implementation. Denied requests must not return protected business data. Log denied access as required by TC-04/05, without CV content or tokens.

## 10. Acceptance and dependencies

- TC-01/02: staff sessions and direct anonymous/Candidate denial; existing auth tests plus protected endpoints.
- TC-03/04/05: permitted/denied detail and CV, current assignment, Shortlisted restriction, reassignment without login, no note/status privilege for HM. Scorecard and note owners cover their separate APIs.
- TC-13: existing Closed-job applications remain readable.
- TC-16/17: matching states/evidence, original CV still available, no automated status changes; coordinate matching owner.
- TC-18: Recruiter list, name/email, combined filters, newest/oldest/score sort, empty state, no business writes.
- TC-20: valid and invalid transitions, explicit confirmation, stale status, Recruiter-only mutation, Closed-job support, concurrent requests and simulated atomic rollback verified locally. Frontend Cancel and integrated acceptance remain pending.
- Status history API: persisted history readback, actor metadata, empty history, Recruiter/scoped HM access, anonymous and expired-session denial, missing application, reassignment and status-based revocation, and Closed-job support verified locally.
- Published/Closed assignment reassignment and history are integrated in the current backend baseline.
- Notes and human scorecard integration remain under their respective owner contracts.

## 11. Local verification evidence

Date: 10 December 2026.

Environment: Docker Compose `minita-gman-test`, PostgreSQL, Python 3.12, pytest 8.4.2.

Migration: `0007_status_changes` successfully applied.

| Test group | Passed |
|---|---:|
| Existing backend regression tests | 61 |
| Valid transitions and history | 6 |
| Invalid transitions and terminal states | 19 |
| Authentication, authorization and CSRF | 5 |
| Confirmation and stale status | 2 |
| Job lifecycle and allowed transitions | 4 |
| Hiring Manager access revocation | 2 |
| Concurrent status updates | 1 |
| Simulated atomic rollback | 1 |
| Status history API tests | 10 |
| Total | 111 |

Full regression result: **111 passed, 9 warnings in 5.49s**.

The warnings are dependency deprecation warnings.
This result is a backend test pass rate, not code coverage or full PA4 acceptance.

Pending: frontend integration, Candidate Tracking smoke, staging verification, cross-module regression and formal PA5 acceptance.
