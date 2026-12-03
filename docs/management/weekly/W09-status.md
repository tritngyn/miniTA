**Introduction to Software Engineering**

**Table of Contents**  
**Right-click here and choose “Update Field” to build the table of contents.**

**Weekly Status Report**

# **Objectives**

This report covers progress against the project plan, issues and risks, and the weekly team record.

1. # **Submission**

- One report per week, from week 2 to week 10 (9 reports). The team lead (or backup) is responsible.
- The team chooses its own weekly deadline (e.g., the day after the status meeting) and states it in PA1.
- Commit the report to the repository: /docs/management/weekly/W\<week\>-status.docx (or .md), e.g., W03-status.docx. Do not overwrite or rewrite earlier reports. The commit history is the evidence of timeliness.
- Reports are not submitted on Moodle. They are graded at the end of the course as part of the Teamwork & tool usage component (working process).

2. # **Report Information**

| _Item_               | Value                                    |
| :------------------- | :--------------------------------------- |
| _Team_               | miniTA                                   |
| _Week_               | 9                                        |
| _Date of meeting_    | 1/12/2026                                |
| _Current phase / PA_ | PA4 — Test planning and test-case design |
| _Prepared by_        | Nguyễn Cao Triết                         |
| _Overall status_     | Green                                    |

1.  ## **Task Status**

| WBS / task                                                   | Owner                              | Planned finish         | Status              | % done     | Notes                                                                                                                                                                                                                                      |
| :----------------------------------------------------------- | :--------------------------------- | :--------------------- | :------------------ | :--------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PA3 integration and handoff to PA4                           | Nguyễn Cao Triết, with all members | Before PA4 integration | Handoff in progress | Unverified | [Week 8 follow-up](W08-status.md) recorded integration and design review as pending. The [integrated PA3 snapshot](realPA/PA3-miniTA.docx.md) is available as of 1 December. Baseline sign-off by the Week 9 cutoff is 5 minutes.          |
| PA4 scope, assignments and handoff plan                      | Nguyễn Cao Triết                   | 29/11/2026             | Plan recorded       | —          | [29 November plan](PA4-team-guides/Flow-phu-thuoc-PA4.md) assigns five detailed cases to each of four members, sets the handoff order and reserves time for cross-review and integration.                                                  |
| SCRUM-57 — Authentication, authorization and RTM             | Phùng Gia Mẫn                      | 05/12/2026 (draft)     | Assigned            | Unverified | Follow-up, 2 December. RTM and decision drafts were available for [review](PA4-team-guides/PA4-Review-PhungGiaMan.md). The authorization decision table and final TC-01–05 still need to be integrated.                                    |
| SCRUM-58 — Submission, CV validation, tracking and test data | Nguyễn Thục Nghi                   | 05/12/2026 (draft)     | Assigned            | Unverified | Follow-up, 2 December. The [PA4 demo](realPA/PA4-miniTA.docx.md) includes TC-06–10. The shared PDF and application fixtures still need to be mapped into Triết’s cases.                                                                    |
| SCRUM-59 — Job and rubric tests, environment and tools       | Tống Vân Anh                       | 05/12/2026 (draft)     | Assigned            | Unverified | Follow-up, 2 December. TC-11–15 and job/rubric fixture data were available for [review](PA4-team-guides/PA4-Review-TongVanAnh.md). Job-specific rubric IDs, reassignment behavior and staging-only checks need alignment.                  |
| SCRUM-60 — Matching, review tests and PA4 integration        | Nguyễn Cao Triết                   | 05/12/2026 (draft)     | Assigned            | Unverified | Follow-up, 1–2 December. The [individual draft](PA4-team-guides/PA4-NguyenCaoTriet-Deliverable.md) includes TC-16–20, §2.7–2.9 and RTM entries for those cases. Shared fixtures and parts of the TC-20 acceptance criteria remain pending. |

2. ## **Plan for Next Week**

| WBS / task                                                                                                                                                 | Owner                                                                     | Planned finish             |
| :--------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------ | :------------------------- |
| Finalize shared job/rubric, PDF and application fixture IDs. Apply the agreed inputs to the case drafts and expected results.                              | Vân Anh and Nghi supply fixtures. Triết aligns matching and review cases. | 05/12/2026                 |
| Complete TC-01–05 and the authorization decision table. Consolidate FR/NFR mappings in the shared RTM and finish the missing verification methods in §2.3. | Mẫn coordinates. Each member supplies their rows.                         | 05/12/2026                 |
| Start paired review of the 20 detailed cases, record findings and prepare the integrated draft for the 8 December merge.                                   | Mẫn ↔ Triết, Nghi ↔ Vân Anh                                               | 06/12/2026 (review starts) |

3.  ## **Issues and Risks**

| ID  | Description                                                                                                          | Impact                                                                                    | Action                                                                                                                                               | Owner                                  | Due                            |
| :-- | :------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------- | :----------------------------- |
| R1  | Job/rubric, PDF and application fixtures still need a common set of IDs.                                             | Matching scores, CV evidence and authorization cases can refer to different data.         | Confirm each job’s own rubric and list the PDF and application IDs for each case. Recalculate TC-16’s expected score from the agreed weights.        | Vân Anh, Nghi, Triết                   | 05/12/2026                     |
| R2  | CL-01 acceptance wording and O-6 transition decisions are pending for parts of TC-20.                                | Reviewers may use different expected results for scorecard submission and status updates. | Record the decision and affected acceptance criteria in the RTM. Keep the affected TC-20 variants marked as pending until the decision is confirmed. | Mẫn, Triết                             | Before final acceptance review |
| R3  | The first PA4 demo has incomplete consolidation of authorization cases, NFR verification and the traceability table. | The final report could omit Must-have mappings or lose time during integration.           | Merge TC-01–05 and their rule mappings, complete §2.3, and verify that §5 covers all Must-have requirements after peer review.                       | Mẫn coordinates RTM. Triết integrates. | 08/12/2026 (integration)       |

4.  ## **Meeting Minutes**

| Member           | Present   | Done since last meeting                                                                                            | Next                                                                                                        | Blockers                                        |
| :--------------- | :-------- | :----------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------- | :---------------------------------------------- |
| Nguyễn Cao Triết | 5 minutes | Recorded the PA4 assignments and handoff plan on 29 November.                                                      | Incorporate shared fixtures into TC-16–20 and coordinate review and integration.                            | Shared fixtures and TC-20 decisions.            |
| Phùng Gia Mẫn    | 5 minutes | The 29 November plan records ownership of scope, RTM and TC-01–05. Draft RTM and decisions observed on 2 December. | Complete the authorization decision table and consolidate coverage in §5.                                   | Case and variant evidence from the test owners. |
| Tống Vân Anh     | 5 minutes | The 29 November plan records ownership of job/rubric fixtures and TC-11–15. Draft material observed on 2 December. | Supply job-specific rubric and fixture IDs, and align publish and reassignment cases.                       | Fixture alignment and staging confirmation.     |
| Nguyễn Thục Nghi | 5 minutes | The 29 November plan records ownership of candidate test data and TC-06–10. Draft cases observed on 2 December.    | Supply the common PDFs, application IDs and initial states. Complete the replacement-email failure variant. | Final shared job/rubric IDs.                    |

5.  ## **Metrics**

| Metric                          | This week               | Total                               |
| :------------------------------ | :---------------------- | :---------------------------------- |
| Tasks completed                 | 4                       | 20                                  |
| Commits                         | 8                       | 25                                  |
| Pull requests merged / reviewed | 2                       | 6                                   |
| Open defects (PA5)              | N/A — PA4 test planning | N/A — PA5 execution results pending |
