# PA5 backend handoff

These endpoints use the existing staff session cookie and standard error body
`{ code, message, fieldErrors }`. Send `X-CSRF-Token` with staff mutations.
OpenAPI is available at `/openapi.json`.

## F02 · Close a job

`POST /api/jobs/{jobId}/close` requires a Recruiter session and has an empty body.
It returns the job detail with `status: "Closed"`. A repeated request returns
`409 JOB_ALREADY_CLOSED`. A Draft returns `409 JOB_NOT_CLOSABLE`.

The existing public slug still resolves and reports `Closed`. The application form
should hide Apply. The submission API returns `409 JOB_CLOSED` for valid requests
against the closed posting. Staff can continue authorized review and status updates
for existing applications.

## F03 · Generate a rubric preview

`POST /api/jobs/{jobId}/rubric/ai-draft` requires a Recruiter and a Draft job.
The server reads the saved job description, up to 15,000 characters after trimming. Send an empty body.
The response uses the manual rubric criterion shape and includes suggested matching aliases for each criterion.

```json
{
  "status": "Draft",
  "criteria": [
    {
      "name": "React",
      "criterionType": "required_skill",
      "weight": "70.00",
      "minMonths": null,
      "aliases": ["ReactJS", "React.js"],
      "displayOrder": 1
    },
    {
      "name": "React",
      "criterionType": "experience",
      "weight": "30.00",
      "minMonths": 24,
      "aliases": ["ReactJS", "React.js"],
      "displayOrder": 2
    }
  ]
}
```

Review and edit the criteria and matching aliases in the rubric editor. Use `PUT /api/jobs/{jobId}/rubric` to
save and `POST /api/jobs/{jobId}/rubric/approve` to explicitly approve it.
Offer **Create manually** on `503 AI_RUBRIC_UNAVAILABLE`,
`504 AI_RUBRIC_TIMEOUT` or `502 AI_RUBRIC_INVALID_RESPONSE`.
The provider receives the saved JD and rubric instructions only.

## F06 · Process matching

After migrate and seed, start the Compose service.

```sh
docker compose up -d matching
docker compose logs matching
```

For an on-demand run, `docker compose exec api python -m app.applications.matching_worker`
drains pending items. Add `--retry <applicationId>` to retry a specific failure.
The worker reads the private CV and the application’s saved approved rubric ID.
The inbox and detail use the existing [applicant API contract](applicant-api-contract.md).
`Completed` contains a numeric `matchScore`, including zero, and a breakdown. Pending
and Failed use `null` for the score and an empty breakdown. The UI displays Failed as
**N/A** with the option to continue manual review. The worker never writes official
status or status history.

## F07 · Notes and scorecard history

| Endpoint | Recruiter | Hiring Manager |
| --- | --- | --- |
| `GET /api/applications/{applicationId}/notes` | Read notes | Forbidden |
| `POST /api/applications/{applicationId}/notes` | Add an internal note | Forbidden |
| `GET /api/applications/{applicationId}/scorecards` | Read all scorecards on the application | Read own scorecards while the application is Shortlisted and the job is currently assigned |
| `POST /api/applications/{applicationId}/scorecards` | Submit four ratings | Submit four ratings, comments and one recommendation within the same scope |

For a note, send `{ "body": "Review follow-up" }`. Notes and scorecards return
`id`, `applicationId`, `authorId` and `createdAt`, plus the stored fields.
Lists are newest first.

```json
{
  "ratings": [
    { "criterion": "communication", "rating": 3 },
    { "criterion": "craft", "rating": 4 },
    { "criterion": "collaboration", "rating": 5 },
    { "criterion": "ownership", "rating": 3 }
  ],
  "comments": "Discussed the trade-offs during the interview.",
  "recommendation": "Need Discussion"
}
```

Each criterion appears once and uses an integer from 1 to 5. The Recruiter may omit
comments and recommendation. Valid recommendations are `Recommend Hire`,
`Do Not Hire` and `Need Discussion`. New submissions return `201`.
For a scorecard, generate an `Idempotency-Key` once per submit action. A retry
with the same author, application, key and payload returns the saved row with
`200`. Reusing the key with a changed payload returns `409 SCORECARD_RETRY_CONFLICT`.
Scorecards and notes are independent of official status and status history.

## F08 · Dashboard

`GET /api/dashboard` requires a Recruiter session. Use `?jobId=<id>` to scope
all sections to one job. An existing job with zero applications returns zeros
and no conversion percentages. Unknown IDs return `404 JOB_NOT_FOUND`.

| Field | Shape and interpretation |
| --- | --- |
| `byJob` | `[{ jobId, jobTitle, total, counts }]` with all five current status counts per job |
| `scoreDistribution` | `{ bands, pending, failed }` for all applications in scope |
| `scoreDistribution.bands` | Each band uses `{ minScore, maxScore, maxInclusive, count }`. Completed-score bands are `[0,25)`, `[25,50)`, `[50,75)` and `[75,100]`. |
| `conversion` | `{ cohortDays: 30, stages, steps }`. Stages use `{ status, reached }`. Steps use `{ fromStatus, toStatus, percent }`. |

The rolling cohort uses the application submission timestamp. Count distinct
applications that reached each stage using the current status and status-change
history, with every cohort member starting at Applied. Each step divides the
number that reached the next stage by the number that reached the previous stage.
A zero denominator returns `null` for the UI to show as **N/A**.
