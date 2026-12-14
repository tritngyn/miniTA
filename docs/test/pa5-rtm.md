# miniTA PA5 — Requirements Traceability Matrix

## 1. Baseline and purpose

- Baseline: submitted PA4, Section 5.
- Scope: FR-01–34 and NFR-01–16.
- QA Lead: Phung Gia Man.
- Milestone: M4, 16 December 2026.
- Status: Draft for team review.
- Backend reference: d3c74e7.
- Tracking recovery reference: ca54295 (separate branch).

This matrix tracks requirement verification planning and gaps.
Formal execution results are maintained in the shared
PA5 Test Execution & Evidence spreadsheet.

Priority follows PA4:
- FR-01–31: Must.
- FR-32: Should.
- FR-33–34: Could.
- NFR-01–16: In scope.

F08 remains part of the committed release scope.

## 2. Verification status

- Partial: Some relevant local evidence exists.
- Pending: Additional verification is required.
- Dependency: Requires another module or integrated build.

These labels do not represent formal acceptance results.
All formal results must be supported by execution evidence.

Owner assignments below are provisional coordination
references based on the PA5 team plan.

## 3. Functional requirements

| ID | Requirement | PA4 test mapping | UC | Proposed owner | Method | Current gap |
|---|---|---|---|---|---|---|
| FR-01 | Staff login and session lifecycle | TC-01, TC-02 | UC-01 | Nghi | API / UI | Partial; idle boundary and UI |
| FR-02 | Protected session and role checks | TC-01, TC-02, TC-04, TC-05 | UC-01 | Nghi / Man | API / UI | Partial; integrated role regression |
| FR-03 | Role and assignment authorization | TC-03, TC-04, TC-05, TC-11 | UC-01/07 | Man / Triet | Integration | Partial; scorecard scope |
| FR-04 | Draft job creation and editing | TC-11 | UC-02 | Triet | API / UI | Partial; full lifecycle variants |
| FR-05 | Publication guards | TC-12 | UC-02 | Triet | API / UI | Partial; invalid publication variants |
| FR-06 | Job closure | TC-12, TC-13, TC-20 V5 | UC-02/04 | Triet / Man | Integration | Partial; integrated closure flow |
| FR-07 | Public application link | TC-12 | UC-02 | Triet / Van Anh | Browser | Partial; copy and open link |
| FR-08 | Rubric configuration | TC-11, TC-14, TC-15 | UC-03 | Triet | API / UI | Partial; configuration variants |
| FR-09 | Manual rubric creation | TC-15 | UC-03 | Triet | API / UI | Partial; full manual fallback |
| FR-10 | AI rubric drafting | TC-14, TC-24 | UC-03 | Triet | Integration / Inspection | Pending AI evidence |
| FR-11 | Rubric approval | TC-14, TC-15 | UC-03 | Triet | API / UI | Partial; reapproval variants |
| FR-12 | Manual fallback after AI failure | TC-15 | UC-03 | Triet | Fault injection | Pending |
| FR-13 | Public application access | TC-06, TC-13 | UC-04 | Nghi / Van Anh | API / Browser | Partial; closed-job submission |
| FR-14 | Candidate fields and consent | TC-06 | UC-04 | Nghi | API / UI | Partial; omission variants |
| FR-15 | Single PDF upload | TC-06, TC-07 | UC-04 | Nghi | Integration | Partial; file count variants |
| FR-16 | PDF validation and size limit | TC-07 | UC-04 | Nghi | Boundary testing | Partial; complete invalid-file set |
| FR-17 | Application persistence and duplicate prevention | TC-06, TC-07, TC-08 | UC-04 | Nghi | Integration | Partial; reapplication variants |
| FR-18 | Tracking email delivery and recovery | TC-06, TC-09 V7/V10, TC-10 | UC-04/05 | Nghi | Integration | Partial; recovery and resend |
| FR-19 | Candidate tracking information | TC-09 | UC-05 | Nghi / Man | API / Browser | Partial; EV-11 local smoke |
| FR-20 | Link expiry and replacement | TC-09 steps 1–4 and V7–V9, TC-10 | UC-05 | Nghi | Integration | Recovery tests on ca54295; execution pending |
| FR-21 | CV text extraction | TC-16, TC-17, TC-22 | UC-06 | Triet | Integration / Benchmark | Pending extraction worker evidence |
| FR-22 | Approved-rubric matching | TC-16 V1–V3 | UC-06 | Triet | Integration | Partial; matching algorithm verification |
| FR-23 | Criterion-level evidence | TC-16 | UC-06 | Triet / Man | Integration | Partial; persisted evidence projection |
| FR-24 | Failure and manual review | TC-17 | UC-06 | Triet / Man | Fault injection | Partial; actual worker failure |
| FR-25 | Human-controlled official status | TC-16, TC-17, TC-20 | UC-06/07 | Triet / Man | Integration | Partial; cross-module independence |
| FR-26 | Scoped applicant inbox | TC-18, TC-04 | UC-07 | Man | Integration / UI | Partial; integrated browser verification |
| FR-27 | Search, filter, sort and pagination | TC-18, TC-04 | UC-07 | Man | Integration / UI | Partial; integrated browser verification |
| FR-28 | Authorized application review | TC-03, TC-04, TC-09, TC-16, TC-17 | UC-07 | Man / Triet | Integration | Partial; scorecard and cross-role review |
| FR-29 | Private internal notes | TC-19, TC-05, TC-09 | UC-07 | Triet | Integration | Dependency; notes API |
| FR-30 | Human scorecards | TC-03, TC-04 | UC-07 | Triet / Man | Integration | Dependency; scorecard API |
| FR-31 | Official status and atomic history | TC-05, TC-20 | UC-07 | Man | Integration / UI | Partial; frontend cancel and full acceptance |
| FR-32 | Application counts (Should) | TC-25 V1/V4/V5 | UC-08 | Triet | Aggregate reconciliation | Pending dashboard verification |
| FR-33 | Score distribution (Could) | TC-25 V2/V4/V5 | UC-08 | Triet | Aggregate reconciliation | Pending dashboard verification |
| FR-34 | Stage conversion (Could) | TC-25 V3/V4/V5 | UC-08 | Triet / Man | Aggregate reconciliation | Pending 30-day cohort verification |

## 4. Non-functional requirements

| ID | Requirement | PA4 test mapping | Proposed owner | Method | Current gap |
|---|---|---|---|---|---|
| NFR-01 | Interactive P95 <= 2s | TC-21 | Triet | Load test | Pending 50 users for 5 minutes |
| NFR-02 | Extraction and matching P95 <= 30s | TC-22 | Triet | Benchmark | Pending at least 20 representative PDFs |
| NFR-03 | Invalid PDF rejection | TC-07 | Nghi | Boundary / Negative | Partial; full invalid-file set |
| NFR-04 | Authorization | TC-01, TC-02, TC-03, TC-04, TC-05, TC-09, TC-10, TC-11 | Man / Nghi / Triet | Security regression | Partial; integrated protected actions |
| NFR-05 | HTTPS and TLS | SEC-ENV-08 | Triet / Nghi | Deployment inspection | Pending HTTPS environment |
| NFR-06 | Private CV access | TC-03, TC-04, TC-09, SEC-ENV-08 | Man / Nghi | Security regression | Partial; deployment verification |
| NFR-07 | Secure tracking tokens | TC-09 steps 1–4 and V7–V9, TC-10 step 7 | Nghi | Security / Boundary | Partial; recovery execution and redaction |
| NFR-08 | Fictional or consented test data | TC-23 | Man / All | Inventory review | Pending complete fixture audit |
| NFR-09 | AI request privacy | TC-24 | Triet | Request inspection | Pending outbound request evidence |
| NFR-10 | AI failure fallback | TC-15 | Triet | Fault injection | Pending |
| NFR-11 | Email failure recovery | TC-09 V10, TC-10 | Nghi | Fault injection | Partial; recovery and resend |
| NFR-12 | Transaction integrity | TC-06, TC-07, TC-08 | Nghi / Man | Integration | Partial; integrated retry and rollback |
| NFR-13 | Accessibility and validation feedback | UI-KB-01, UI-LBL-02, UI-ERR-03, UI-CON-04, UI-A11Y-05 | Van Anh | UI inspection | Pending integrated UI |
| NFR-14 | Responsive and browser compatibility | UI-RWD-06, UI-BRW-07 | Van Anh | Browser testing | Pending Chrome and Edge evidence |
| NFR-15 | Matching transparency | TC-16 | Triet / Man | Evidence inspection | Partial; representative matching runs |
| NFR-16 | Secret protection | SEC-ENV-08 | Nghi / Triet | Security inspection | Pending configuration and secret scan |

## 5. Current local evidence

| Reference | Build | Result | Limitation |
|---|---|---|---|
| EV-06 | 562a535 | 101 backend tests passed | Local regression |
| EV-08 | d3c74e7 | 111 backend tests passed | Local regression, not code coverage |
| EV-09 | d3c74e7 | Candidate submission HTTP 201 | Synthetic development fixture |
| EV-10 | d3c74e7 | Applied to Under Review; persisted history | Backend development smoke |
| EV-11 | d3c74e7 | Same tracking token reflects Under Review to Shortlisted | Manual email worker; local API smoke |
| Recovery branch | ca54295 | Four additional recovery test functions observed | Execution evidence not yet received |

EV-07 is included in EV-08 and must not be counted twice.
EV-05 remains historical blocked evidence on its original build.

## 6. M4 integration and verification gaps

- Integrate shared application scope with scorecard and notes.
- Verify matching evidence on the integrated worker build.
- Confirm positive and negative authorization for protected actions.
- Review recovery and status migration compatibility before integration.
- Verify status update cancellation in the frontend.
- Verify candidate tracking and status history on staging.
- Prepare Playwright scenarios for UC-04 and UC-07.
- Obtain UI route-to-feature mapping from Van Anh.
- Obtain missing module tests and execution evidence from owners.
- Confirm requirement owners and acceptance-criteria references.

## 7. Acceptance status

This draft is not a formal test execution report.

Formal TC-01–25 execution remains tracked in the shared
spreadsheet. Record actual results, build, environment,
evidence and defect references during the integrated test phase.

Review and close remaining gaps before release acceptance.

## 8. Integration risk register

### IR-01 — Parallel Alembic migrations

- Status: Resolution implemented and verified on a fresh QA database on 2026-12-14.
- Status history revision: 0007_status_changes.
- Tracking recovery revision: 0007_tracking_recovery.
- Shared parent revision: 0006_match_results.
- Risk: Multiple Alembic heads after branch integration.
- Resolution: Preserve both revisions and create an Alembic
  merge migration when the branches are integrated.
- Coordination: Agreed with Nguyen Thuc Nghi.
- Verification: Confirm a single head, successful database
  upgrade and regression results on the integrated build.
- Classification: Integration risk, not a confirmed defect.
- Implementation: 0008_application_reviews merges both
  0007 revisions. The resulting head is
  0009_rubric_criterion_aliases.
- Verification build: b9d8a0a.
- Fresh database migration: Passed.
- API readiness: HTTP 200; database ready.
- Evidence: EV25, dated 2026-12-14.
- Remaining verification: Upgrade of an existing database
  and final release-build regression.

## 9. RTM completion checklist

- [x] Include all 34 functional requirements.
- [x] Include all 16 non-functional requirements.
- [x] Preserve PA4 test mappings and priorities.
- [x] Assign provisional verification owners and methods.
- [x] Identify preliminary verification gaps.
- [x] Record current local regression and smoke evidence.
- [x] Record parallel migration integration risk.
- [ ] Confirm UC and acceptance-criteria references against PA2.
- [ ] Confirm verification owners with the team.
- [ ] Complete positive and negative protected-action coverage.
- [ ] Review integrated module and browser test coverage.
- [ ] Obtain final team review for the M4 baseline.

## 10. Acceptance criteria traceability

Source: PA2, Section 5.4.

Fxx/Sx denotes a feature and scenario reference in PA2,
not an official acceptance criterion ID.

The mappings below identify related requirements and tests.
PA4 and confirmed team decisions govern expected behavior
where earlier PA2 descriptions are inconsistent.

| AC reference | Scenario | Related FR | Related TC |
|---|---|---|---|
| F01/S1 | Recruiter login | FR-01, FR-02 | TC-01 |
| F01/S2 | Session timeout | FR-01, FR-02 | TC-02 |
| F01/S3 | Hiring Manager login | FR-01, FR-02, FR-03 | TC-01, TC-03, TC-04, TC-05 |
| F01/S4 | Unauthorized access | FR-02, FR-03 | TC-01, TC-05 |
| F02/S1 | Publishing | FR-05, FR-07 | TC-12 |
| F02/S2 | Publishing without rubric | FR-05 | TC-12 |
| F02/S3 | Maximum JD length | FR-04 | TC-11 |
| F02/S4 | Closing | FR-06, FR-13 | TC-13, TC-20 |
| F03/S1 | AI draft and approval | FR-08, FR-10, FR-11 | TC-14 |
| F03/S2 | AI failure | FR-09, FR-12 | TC-15 |
| F03/S3 | Weights validation | FR-08, FR-11 | TC-14, TC-15 |
| F04/S1 | Application submission | FR-13, FR-14, FR-15, FR-17 | TC-06 |
| F04/S2 | Invalid file | FR-15, FR-16 | TC-07 |
| F04/S3 | File size limit | FR-16 | TC-07 |
| F04/S4 | Duplicate application | FR-17 | TC-08 |
| F05/S1 | Valid link access | FR-19, FR-20 | TC-09 |
| F05/S2 | Expired link | FR-18, FR-20 | TC-09 |
| F05/S3 | Link expiry edge | FR-20 | TC-09 |
| F06/S1 | Successful extraction | FR-21, FR-22, FR-23 | TC-16 |
| F06/S2 | Unreadable PDF | FR-16, FR-21, FR-24, FR-25 | TC-07, TC-17 |
| F06/S3 | Zero match | FR-22, FR-23 | TC-16 |
| F07/S1 | Status update | FR-31 | TC-20 |
| F07/S2 | Incomplete scorecard | FR-30, FR-31 | TC-03, TC-20 |
| F07/S3 | Minimum ratings validated | FR-30, FR-31 | TC-03, TC-20 |
| F08/S1 | Dashboard loading | FR-32, FR-33, FR-34 | TC-25 |
| F08/S2 | Empty state | FR-32, FR-33, FR-34 | TC-25 |
| F08/S3 | Dashboard timeout | FR-32, FR-33, FR-34 | TC-25 |

### 10.1 Reconciliation with confirmed decisions

- F01/S3: Hiring Managers may submit authorized scorecards
  for currently Shortlisted applications in assigned jobs.
  Official status changes and internal notes remain restricted.
- F02/S4: Closing blocks new applications and republication,
  but authorized review of existing applications continues.
- F04/S2 and F04/S3: Use the exact 5,000,000-byte CV limit
  and the approved PDF validation rules.
- F06/S2: Reject unsupported scanned or image-only PDFs at
  upload. Verify downstream extraction failure separately.
  Neither failure changes official status automatically.
- F07/S1-S3: Scorecard submission and official status changes
  are independent actions. An incomplete scorecard blocks
  scorecard submission, not an otherwise valid status update.
- F08: Preserve PA4 priorities: FR-32 is Should;
  FR-33 and FR-34 are Could.

### 10.2 Coverage boundaries

PA2 acceptance scenarios are not exhaustive. Requirements
without direct scenario references remain covered by the
PA4 mappings in Sections 3 and 4.

Additional PA4 variants, confirmed decisions and NFR
verification criteria remain applicable.

This cross-reference does not constitute execution evidence
or confirmation that every acceptance criterion has passed.

## 11. Protected-action verification matrix

Original reference build: d3c74e7.
Integrated reference build: b9d8a0a.
Additional authorization test commit: 887f1b0.
Test source: source/backend/tests/test_staff_applications.py.

HM scope requires both current job assignment and
Shortlisted application status.

| Action | Recruiter | In-scope HM | Out-of-scope HM | Anonymous / expired | Coverage |
|---|---|---|---|---|---|
| Inbox | Allow | Scoped results | Exclude unauthorized records | Deny | Local tests |
| Detail | Allow | Allow | Deny | Deny | Local tests |
| CV preview | Allow | Allow | Deny | Deny | Local tests |
| CV download | Allow | Allow | Deny | Deny | Local tests |
| Matching evidence | Allow | Allow | Deny | Deny via detail | Local tests |
| Status update | Allow valid transition | Deny | Deny | Deny | Local tests including out-of-scope HM denial |
| Status history | Allow | Allow | Deny | Deny | Local tests |
| Internal notes | Allow | Deny | Deny | Deny | Integrated tests passed |
| Scorecard | Allow | Read own / submit | Deny | Deny | Integrated tests passed |

### 11.1 Reviewed test coverage

| Test function | Verified assertion scope |
|---|---|
| test_anonymous_denied | Anonymous inbox, detail and CV denial |
| test_expired_session_denied | Expired session denial |
| test_hm_scope_before_count_and_pagination | Scope before count and pagination |
| test_detail_and_cv | Authorized detail, preview and download |
| test_hm_denied_wrong_job_or_status | Wrong assignment and non-Shortlisted denial |
| test_reassignment_revokes_existing_session | Access revocation and reassignment |
| test_status_update_access_denied | Role, session and CSRF denial; unchanged status and history |
| test_hm_access_revoked_after_status_update | Inbox, detail and CV access revocation |
| test_matching_detail_returns_ordered_evidence | Authorized criterion evidence projection |
| test_failed_matching_does_not_expose_evidence | Failed matching does not expose residual evidence |
| test_matching_evidence_denied_after_reassignment | Evidence access revocation |
| test_status_history_hm_scope_and_revocation | History authorization and status-based revocation |
| test_status_history_reassignment_revokes_access | History access after reassignment |
| test_status_history_anonymous_denied | Anonymous history denial |
| test_status_history_expired_session | Expired session history denial |

### 11.2 Historical authorization gaps (2026-12-11)

- Integrate shared application scope with scorecard and notes.
- Verify positive and negative access for their protected endpoints.
- Repeat out-of-scope HM status mutation tests on the integrated build.
- Repeat Candidate token isolation tests on the integrated build.
- Verify matching evidence on the integrated worker build.
- Repeat authorization regression on the integrated release build.
- Verify frontend action visibility and direct API enforcement.

Existing local regression evidence is recorded under EV-08.
This review does not represent a new test execution.


### 11.3 Additional authorization regression

Date: 2026-12-11.

- test_out_of_scope_hm_cannot_update_status:
  Two variants passed (non-Shortlisted and unassigned job).
  Both preserve application status and status history.
- test_candidate_tracking_token_cannot_authorize_staff_api:
  Passed. Valid Candidate tracking token cannot authorize
  staff endpoints or mutate official application status.
- Full backend regression: 114 passed, 9 warnings, 4.81s.
- Environment: Local Docker and PostgreSQL test database.
- Evidence reference: EV-12 (recorded).
- Integrated build and browser acceptance were pending at this baseline.


### 11.4 Integrated authorization verification

Date: 2026-12-14.

Integrated backend branch: codex/pa5-backend.
Reference production-code commit: b9d8a0a.

- Shared application scope is used by Notes and Scorecard APIs.
- Recruiter can read and create internal notes.
- Hiring Managers cannot read or create internal notes.
- Hiring Managers can read their own scorecards and submit
  scorecards only within their authorized application scope.
- Scorecard submission does not change official status/history.
- Fresh database migration and API readiness passed (EV25).
- Integrated backend regression: 141 passed, 10 warnings,
  6.96s (EV26).

Additional QA branch: feature/gman-pa5-qa-regression.
Test-only commit: 887f1b0.

| Additional verification | Result |
|---|---|
| Anonymous Notes/Scorecard access | Pass |
| Expired session Notes/Scorecard access | Pass |
| HM reads scorecards for non-Shortlisted application | Pass |
| HM reads scorecards for unassigned job | Pass |
| Missing CSRF token | Pass |
| Invalid CSRF token | Pass |
| Scorecard access revoked after reassignment | Pass |
| Scorecard access revoked after Hired transition | Pass |
| Scorecard access revoked after Rejected transition | Pass |
| Candidate tracking token cannot access reviews | Pass |

Additional authorization tests: 10 passed.
Full regression with additional tests: 151 passed,
10 warnings, 5.12s.

Environment: Isolated local Docker/PostgreSQL regression.
Evidence: Recorded in the shared evidence spreadsheet.
Production code changes: None in the additional QA commit.
Handoff: Nguyen Cao Triet notified on 2026-12-14.

### 11.5 Remaining integration and acceptance verification

- Integrate the additional QA commit into the shared build.
- Confirm the final backend/frontend integration commit.
- Verify frontend PR #24 and #25 against the shared real API.
- Obtain browser scripts and results for UC-04 and UC-07.
- Confirm verification owners and remaining FR/NFR coverage.
- Repeat regression and smoke testing on the release build.
- Verify upgrade from an existing database where applicable.
- Review PA4 exit criteria using formal TC-01-25 results.

The regression results above do not constitute formal
acceptance of all TC-01-25 cases.

The PA5 Testing report must distinguish automated backend
test counts from formal test case execution results.
