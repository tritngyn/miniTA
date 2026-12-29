**Introduction to Software Engineering**

**Table of Contents**  
**Right-click here and choose “Update Field” to build the table of contents.**
s
**Weekly Status Report**

# **Objectives**

This document focus on the following topics:

* Reporting weekly progress against the project plan  
* Recording issues and risks  
* Recording the weekly status meeting

1. # **Submission**

* One report per week, from week 2 to week 10 (9 reports). The team lead (or backup) is responsible.  
* The team chooses its own weekly deadline (e.g., the day after the status meeting) and states it in PA1.  
* Commit the report to the repository: /docs/management/weekly/W\<week\>-status.docx (or .md), e.g., W03-status.docx. Do not overwrite or rewrite earlier reports; the commit history is the evidence of timeliness.  
* Reports are not submitted on Moodle. They are graded at the end of the course as part of the Teamwork & tool usage component (working process).

2. # **Report Information**

| *Item* | Value |
| :---- | :---- |
| *Team* | miniTA |
| *Week* | 10 |
| *Date of meeting* | Not recorded. Reporting cutoff 09/12/2026 (Asia/Saigon). |
| *Current phase / PA* | PA4 final review and PA5 implementation handoff |
| *Prepared by* | Nguyễn Cao Triết |
| *Overall status* | Amber |

   1. ## **Task Status**

| WBS / task | Owner | Planned finish | Status | % done | Notes |
| :---- | :---- | :---- | :---- | :---- | :---- |
| SCRUM-57 — Authentication, authorization and RTM | Phùng Gia Mẫn | 08/12/2026 (integration) | Draft integrated | Unverified | The 09/12 PA4 Word draft contains TC-01–05 and all 34 FR and 16 NFR traceability rows. TC-02 still needs the session-warning and sign-out checks reflected in the RTM. [PA4 assignment](PA4-team-guides/Flow-phu-thuoc-PA4.md) |
| SCRUM-58 — Submission, CV validation and tracking | Nguyễn Thục Nghi | 08/12/2026 (integration) | Draft integrated | Unverified | TC-06–10 are in the Word draft. TC-09 covers verification and link replacement. Its challenge-boundary steps still need the approved numeric limits. [PA4 assignment](PA4-team-guides/Flow-phu-thuoc-PA4.md) |
| SCRUM-59 — Job and rubric tests, environment and UI | Tống Vân Anh | 08/12/2026 (integration) | Draft integrated | Unverified | TC-11–15, manual rubric fallback and the browser checklist are present in the PA4 draft. Staging URL and smoke evidence still need to be recorded. [PA4 assignment](PA4-team-guides/Flow-phu-thuoc-PA4.md) |
| SCRUM-60 — Matching, review and PA4 integration | Nguyễn Cao Triết | 09/12/2026 | Integrated draft reviewed | Unverified | The Word draft contains TC-01–25 and the full RTM. Final review identified CL-01 wording to reconcile in PA2/PA3 and the need to keep 20 detailed specifications in §4.2. PA4 submission remains unverified. [PA4 integration plan](PA4-team-guides/Flow-phu-thuoc-PA4.md) |
| PA5 end-to-end staging smoke | Tống Vân Anh and Nguyễn Cao Triết, with Nguyễn Thục Nghi and Phùng Gia Mẫn | 09/12/2026 | Result unverified | Unverified | The planned HTTPS smoke covers publishing a job, submitting a CV, receiving a tracking link, updating status and reading the new status as Candidate. Record the build and result to confirm the milestone. [PA5 handoff](PA5-team-guides/Flow-phu-thuoc-PA5.md) |

2. ## **Plan for Next Week**

| WBS / task | Owner | Planned finish |
| :---- | :---- | :---- |
| Confirm the staging URL and record or rerun the end-to-end smoke against a known build. | Tống Vân Anh and Nguyễn Cao Triết, with Nguyễn Thục Nghi and Phùng Gia Mẫn | Before the 16/12/2026 feature freeze |
| Hand off remaining backend APIs for close, AI fallback, matching, scoped review, replacement/resend and dashboard. | Nguyễn Cao Triết, Nguyễn Thục Nghi and Phùng Gia Mẫn | 14/12/2026 (backend handoff) |
| Integrate remaining F01–F08 UI flows, reconcile the RTM and identify test cases ready for regression or blocked by implementation. | Tống Vân Anh and Phùng Gia Mẫn, with Nguyễn Cao Triết | 16/12/2026 (feature freeze) |

   3. ## **Issues and Risks**

| ID | Description | Impact | Action | Owner | Due |
| :---- | :---- | :---- | :---- | :---- | :---- |
| R1 | PA4 TC-02 and TC-09 still lag the approved session and link-recovery rules. CL-01 wording differs between PA2 and PA4. | The PA5 tester could apply the wrong acceptance criteria or block a case whose limits are already agreed. | Align the cases and RTM, and record the approved CL-01 wording in PA2 and PA3. | Phùng Gia Mẫn, Nguyễn Thục Nghi and Nguyễn Cao Triết | Before PA5 acceptance execution |
| R2 | The 09/12 staging smoke result and deployed build are unverified. | The PA5 integration gate and readiness for formal testing cannot be assessed. | Confirm checkout and staging access, record the HTTPS URL and build, and run the complete flow with an isolated mailbox if results are unavailable. | Tống Vân Anh and Nguyễn Cao Triết | Before the 16/12/2026 feature freeze |
| R3 | The Word draft gives full specifications for TC-01–25, while the PA4 template calls for 15–20 detailed cases. | The report may exceed the required specification scope. | Keep all 25 IDs in the catalogue and 20 detailed specifications. Put TC-21–25 in the execution checklist and refresh the Word table of contents. | Nguyễn Cao Triết | Before PA4 handoff |

   4. ## **Meeting Minutes**

| Member | Present | Done since last meeting | Next | Blockers |
| :---- | :---- | :---- | :---- | :---- |
| Nguyễn Cao Triết | Unverified | Integrated PA4 draft and reviewed matching, review cases and the RTM. | Reconcile CL-01 and coordinate staging smoke and backend handoff. | Staging result and final PA4 submission evidence. |
| Phùng Gia Mẫn | Unverified | TC-01–05 and FR/NFR traceability are represented in the integrated draft. | Align TC-02 with the session rules and verify permission coverage for PA5. | Integrated build required for permission regression. |
| Tống Vân Anh | Unverified | Job/rubric cases, fallback and browser checks are in the integrated draft. | Confirm staging URL and smoke evidence, then integrate remaining UI routes. | Remaining API handoffs and staging readiness. |
| Nguyễn Thục Nghi | Unverified | Candidate submission, CV and tracking cases are in the integrated draft, including link-replacement coverage. | Add confirmed challenge boundaries and hand off tracking and recovery APIs. | Integrated mail and recovery evidence. |

   5. ## **Metrics**

| Metric | This week | Total |
| :---- | :---- | :---- |
| Tasks completed | Unverified | Unverified |
| Commits | Unverified | Unverified |
| Pull requests merged / reviewed | Unverified | Unverified |
| Open defects (PA5) | Unverified | Unverified |
