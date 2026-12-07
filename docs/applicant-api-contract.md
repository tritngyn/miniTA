# miniTA PA5 — Applicant Review API Contract v1

**Status:** Proposed integration contract — not implemented or team-approved yet.  
**Backend:** Phùng Gia Mẫn · **Frontend coordination:** Tống Vân Anh  
**Basis:** PA4-miniTA(5), TC-01–05, TC-13, TC-16–18, TC-20; backend and frontend source at main 0e16c1d as supplied. The recovered historical contract output is incomplete. Endpoint naming and new fields below are proposals, not existing APIs.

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
| PATCH | /api/applications/{applicationId}/status | Recruiter only | M3; transition policy pending |

## 3. Authorization

- Recruiter: read all applications in current workspace (current schema is single-workspace).
- HiringManager: application must belong to a currently assigned job AND currently be Shortlisted. Apply the condition in database queries before search, ordering, pagination and counts. Recheck on every detail/CV request; no stale assignment from session or client. Unknown staff roles denied.
- Existing applications of Closed jobs remain readable within the same scope. No automatic change in application status.
- Anonymous and candidate tracking tokens cannot authenticate staff APIs. Candidate own-PDF access under O-5 is pending and not implemented by this contract.
- HM cannot read or write internal notes or change official status. Notes and scorecards have separate owner contracts; this base detail response does not return them for either role.
- HM search/filter/sort is Draft under O-1. Proposed shared list interface can support the same controls strictly within the permitted scope, subject to team confirmation. Do not claim O-1 is approved.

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

All supplied filters combine with AND; the name/email search itself is OR. Pagination is a proposed technical convention, not a new business requirement. Invalid enum or pagination values: 422. Out-of-scope filters return no matching rows, not cross-scope data. Use application ID as deterministic tie-breaker; score sort places nonnumeric scores last, then newest, then ID. Score sort depends on the matching-result module and must not be implemented by sorting fake scores. Until integration, keep the UI score-sort control disabled or handle an explicit unsupported/unavailable response agreed with the matching owner.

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
      "matchingStatus": "Pending",
      "matchingScore": null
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
  "matchingStatus": "Pending",
  "matchingScore": null,
  "matchingEvidence": [],
  "permissions": {
    "canViewCv": true,
    "canReadNotes": false,
    "canAddNote": false,
    "canSubmitScorecard": true,
    "canUpdateStatus": false
  }
}
```

Example is a scoped HM on a Published job. `permissions` expresses business permissions, not proof that the corresponding feature has been implemented; the UI must also respect integration availability. Recruiter note/status controls are separate from base read operations. For Closed jobs, status mutation remains pending Q-A4; keep it unavailable pending a team decision. Do not treat permission flags as security checks: backend independently validates every endpoint.

`submittedAt` maps from `Application.created_at`; `status` maps from `Application.status`. `answers` uses stored snapshots (`questionId`, `prompt`, `answer`). CV metadata maps from `cv_filename`/`cv_size`; generated URL is a protected endpoint, never a public storage path.

### Matching integration (provisional interface)

`matchingStatus`: `Pending | Completed | Failed | null` (`null` means result state unavailable/unknown, not necessarily Pending).

`matchingScore`: number in [0,100] for Completed; otherwise null. Completed 0 is a real result. Failed displays N/A, not 0. Pending displays Pending without a fabricated score. `matchingEvidence` is a proposed array of `{ criterionId: string; criterionName: string; weight: string; outcome: 'Matched' | 'Missing'; evidence: string | null }`. Missing has no invented evidence; frontend displays an explicit not-found marker. No completed/partial breakdown for Pending or Failed. Matching data must be sourced from the application's own approved rubric/result. Confirm persistence, enum mapping and evidence shape with matching owner before coding. Existing queued Matching work item can indicate Pending, but missing result storage alone must not be reported as a completed or failed result.

### TypeScript draft

```ts
export type ApplicationStatus = 'Applied' | 'Under Review' | 'Shortlisted' | 'Hired' | 'Rejected';
export type MatchingStatus = 'Pending' | 'Completed' | 'Failed' | null;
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
  matchingStatus: MatchingStatus;
  matchingScore: number | null;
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
  matchingEvidence: {
    criterionId: string;
    criterionName: string;
    weight: string;
    outcome: 'Matched' | 'Missing';
    evidence: string | null;
  }[];
  permissions: {
    canViewCv: boolean;
    canReadNotes: boolean;
    canAddNote: boolean;
    canSubmitScorecard: boolean;
    canUpdateStatus: boolean;
  };
}
```

## 6. Private CV

- View: `GET /api/applications/{applicationId}/cv`.
- Download: `GET /api/applications/{applicationId}/cv?download=true`.
- Success: 200 binary `application/pdf`, Content-Disposition inline by default, attachment for download, safe original filename; `Cache-Control: private, no-store`. Recheck the same application authorization, then resolve only the server-stored key beneath the private storage directory. Do not expose file path or accept a user-supplied filename/path for lookup.
- Frontend uses same-origin URL or dedicated fetch with credentials `same-origin` and `Accept: application/pdf`. Check response status before reading `blob()`. Handle JSON error envelope on non-2xx; revoke object URLs when finished. Do not use current `apiRequest<T>()` to parse a successful PDF as JSON. No CSRF header needed for GET.
- Missing application/file: 404. Authenticated out-of-scope: 403; missing/expired session: 401. No PDF bytes on denial.

## 7. Official status update — deferred contract

`PATCH /api/applications/{applicationId}/status`

Proposed body: `{ "expectedStatus": "Applied", "status": "Under Review", "confirmed": true }`.

Frontend submits only after explicit user confirmation; cancel does not send a mutation. Backend requires Recruiter, staff cookie and CSRF. Proposed `expectedStatus` protects against stale updates (409). Record the update and its history together in one DB transaction, with old/new status, authenticated actor and timestamp. Proposed response: `{ "id": "app_demo_001", "status": "Under Review" }`. Reload list/detail after success. No note/scorecard creation as a side effect under the TC-20 working design. Q-A1 transition policy, Q-A4 Closed-job mutations and CL-01 status/scorecard independence remain pending; agree rules and history schema before implementing. Do not ship status mutation as final on this draft alone.

## 8. Error mapping

| HTTP | Code | Condition |
|---|---|---|
| 401 | UNAUTHORIZED / SESSION_EXPIRED | Missing or invalid staff session |
| 403 | FORBIDDEN | Role or application scope denied |
| 403 | CSRF_INVALID | Missing/incorrect mutation CSRF |
| 404 | APPLICATION_NOT_FOUND | Unknown application ID |
| 404 | CV_NOT_FOUND | Authorized application but CV file missing |
| 422 | VALIDATION_ERROR | Invalid input/query |
| 409 | CONFLICT | Proposed stale/invalid status mutation |

Resource-specific codes are proposed additions to the existing error convention. Denied requests must not return protected business data. Log denied access as required by TC-04/05, without CV content or tokens.

## 9. Acceptance and dependencies

- TC-01/02: staff sessions and direct anonymous/Candidate denial; existing auth tests plus protected endpoints.
- TC-03/04/05: permitted/denied detail and CV, current assignment, Shortlisted restriction, reassignment without login, no note/status privilege for HM. Scorecard and note owners cover their separate APIs.
- TC-13: existing Closed-job applications remain readable.
- TC-16/17: matching states/evidence, original CV still available, no automated status changes; coordinate matching owner.
- TC-18: Recruiter list, name/email, combined filters, newest/oldest/score sort, empty state, no business writes.
- TC-20: explicit confirm/cancel, atomic history, invalid transitions under draft policy; dependent on decisions above.
- Current jobs assignment endpoint only accepts Draft and replaces assignments without recording history in the shown function. Coordinate with jobs owner to support confirmed Published/Closed reassignment and assignment history before claiming full TC-04/11 coverage.
- No matching-result or status-history model was shown in the supplied source. Coordinate ownership/migration order before adding schemas. Verify branch name and current source before implementing; no test has been run for this new contract.
