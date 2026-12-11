# PA5 Browser Integration Test Scenarios

Status: Draft for frontend coordination.
Scope: UC-04 and UC-07.
QA coordination: Phung Gia Man.
Baseline: Submitted PA4 and confirmed team decisions.

## Execution prerequisites

- Integrated frontend and backend build.
- PostgreSQL database with synthetic test fixtures.
- Published job with an approved rubric.
- Recruiter and two Hiring Manager test accounts.
- Real API mode; no prototype mock data.
- Valid selectable-text PDF fixture.
- Record build, browser, environment and execution date.

## E2E-01 — Successful candidate application

- Use case: UC-04.
- Related test: TC-06.
- Preconditions: Published job accepting applications.

Steps:
1. Open the public application page.
2. Enter valid synthetic candidate information.
3. Complete required screening questions.
4. Upload one valid selectable-text PDF.
5. Accept privacy consent and submit.
6. Verify the application confirmation.
7. Verify the application through the staff inbox.

Expected:
- Submission returns HTTP 201.
- Confirmation contains the application reference.
- Exactly one application is persisted.
- Official status is Applied.
- Recruiter can locate the submitted application.

## E2E-02 — Invalid CV rejection

- Use case: UC-04.
- Related test: TC-07.

Steps:
1. Open a published application page.
2. Enter valid candidate information.
3. Attempt to upload a non-PDF file.
4. Verify corrective validation feedback.
5. Attempt to upload a PDF exceeding 5,000,000 bytes.
6. Verify rejection.
7. Replace the invalid file with a valid PDF.

Expected:
- Invalid files cannot create an application.
- Specific corrective feedback is displayed.
- Valid form data remains available for correction.
- The valid replacement file can be selected.

## E2E-03 — Recruiter status and history

- Use case: UC-07.
- Related tests: TC-20 and TC-09.
- Preconditions: Existing Applied application.

Steps:
1. Sign in as Recruiter.
2. Open the application from the inbox.
3. Select Under Review.
4. Cancel the confirmation dialog.
5. Verify no status mutation or history event.
6. Select Under Review again and confirm.
7. Reload the application detail page.
8. Inspect status history.
9. Verify the existing Candidate tracking link if available.

Expected:
- Cancellation sends no status mutation request.
- Confirmed transition succeeds.
- Official status persists after reload.
- Exactly one new history event exists.
- History contains previous status, new status,
  actor and timestamp.
- Existing valid tracking link shows Under Review.
- Scorecard submission is not required.

## E2E-04 — Hiring Manager authorization

- Use case: UC-07.
- Related tests: TC-03, TC-04, TC-05 and TC-18.
- Preconditions: Two assigned jobs and two HM accounts.
- Include Shortlisted and non-Shortlisted applications.

Steps:
1. Sign in as the first Hiring Manager.
2. Open the applicant inbox.
3. Verify only assigned Shortlisted applications appear.
4. Open an authorized application and its CV.
5. Attempt direct access to an unassigned application.
6. Attempt direct access to a non-Shortlisted application.
7. Verify restricted notes and status actions.
8. In a separate Recruiter session, move the authorized
   application from Shortlisted to Hired.
9. Reload the Hiring Manager inbox and detail.

Expected:
- Inbox results and totals respect authorization scope.
- Authorized detail and CV access succeeds.
- Out-of-scope staff API requests return HTTP 403.
- Internal notes and status mutation are unavailable.
- Existing HM session loses access after status changes.
- Recruiter retains authorized access.

## Evidence requirements

- Browser execution result and screenshots.
- Sanitized API response or execution logs.
- Commit or release identifier.
- Fixture identifiers and expected versus actual results.
- Defect reference if a confirmed failure occurs.

Do not expose passwords, raw tracking tokens or real CV data.
Prototype flow checks are not integrated acceptance evidence.
