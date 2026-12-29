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
| *Week* | 11 |
| *Date of meeting* | Not recorded. Reporting cutoff 16/12/2026 (Asia/Saigon). |
| *Current phase / PA* | PA5 implementation and integration |
| *Prepared by* | Nguyễn Cao Triết |
| *Overall status* | Amber |

   1. ## **Task Status**

| WBS / task | Owner | Planned finish | Status | % done | Notes |
| :---- | :---- | :---- | :---- | :---- | :---- |
| SCRUM-62 — PA5 backend integration and release | Nguyễn Cao Triết | 14/12/2026 (backend handoff) | Integrated on main | Unverified | Matching, job closure and staff review were integrated. Published rubric versioning also merged before the cutoff. Release smoke evidence remains pending. [#28](https://github.com/tritngyn/miniTA/pull/28), [#30](https://github.com/tritngyn/miniTA/pull/30), [#34](https://github.com/tritngyn/miniTA/pull/34) |
| SCRUM-63 — PA5 frontend integration | Tống Vân Anh | 16/12/2026 (feature freeze) | Partially verified | Unverified | Candidate submission and tracking, matching evidence and the Recruiter dashboard were integrated. The AI rubric review fix was still outside main at the cutoff. [#16](https://github.com/tritngyn/miniTA/pull/16), [#22](https://github.com/tritngyn/miniTA/pull/22), [#25](https://github.com/tritngyn/miniTA/pull/25), [#29](https://github.com/tritngyn/miniTA/pull/29), [#39](https://github.com/tritngyn/miniTA/pull/39) |
| SCRUM-64 — Submission, tracking and persistence checks | Nguyễn Thục Nghi | 14/12/2026 (backend handoff) | Integrated after handoff target | Unverified | CV persistence coverage merged on 15/12 and Recruiter resend on 16/12. Real email delivery on staging still needs evidence. [#32](https://github.com/tritngyn/miniTA/pull/32), [#31](https://github.com/tritngyn/miniTA/pull/31) |
| SCRUM-65 — PA5 test execution and traceability | Phùng Gia Mẫn | 16/12/2026 (identify cases ready for regression) | In progress | Unverified | Test evidence references were updated. Record outcomes against the integrated build and use the PA4 exit criteria to assess release readiness. [cited commit](https://github.com/tritngyn/miniTA/commit/784fea5) |
| PA5 end-to-end staging smoke | Nguyễn Cao Triết and Tống Vân Anh, with Nguyễn Thục Nghi and Phùng Gia Mẫn | 16/12/2026 | Result unverified | Unverified | Record the deployed revision, public job link, actual mail receipt and Candidate status after a Recruiter update. |

2. ## **Plan for Next Week**

| WBS / task | Owner | Planned finish |
| :---- | :---- | :---- |
| Confirm the staging URL and revision, then run the full flow with real email and an isolated demo mailbox. | Nguyễn Cao Triết and Nguyễn Thục Nghi, with Tống Vân Anh | 21/12/2026 |
| Run PA4 regression on the release candidate, retest defects and report the exit criteria with links to evidence. | Phùng Gia Mẫn, with the feature owners | 21/12/2026 |
| Finalize the release and PA5 submission. Record the working software video after the release smoke. | Nguyễn Cao Triết, with the team | 24/12/2026 |

   3. ## **Issues and Risks**

| ID | Description | Impact | Action | Owner | Due |
| :---- | :---- | :---- | :---- | :---- | :---- |
| R1 | HTTPS smoke and real email delivery lack confirmed results for the cutoff build. | The Candidate workflow remains unverified end to end. | Run publish, apply, receive mail, track and update status on staging. Save the build and outcome. | Nguyễn Cao Triết and Nguyễn Thục Nghi | 21/12/2026 |
| R2 | The AI rubric review fix was outside main at the cutoff. | A Must-have flow still needs integration and regression evidence. | Integrate the fix and verify draft generation, approval and manual fallback. | Tống Vân Anh and Nguyễn Cao Triết | 21/12/2026 |
| R3 | PA4 regression results and open-defect counts have not been verified for the cutoff build. | Release readiness remains uncertain. | Log case outcomes and link each failure to a defect and any retest. | Phùng Gia Mẫn | 21/12/2026 |

   4. ## **Meeting Minutes**

| Member | Present | Done since last meeting | Next | Blockers |
| :---- | :---- | :---- | :---- | :---- |
| Nguyễn Cao Triết | Unverified | Integrated matching, staff review and rubric versioning work. | Verify staging and prepare the release and video. | Staging smoke and regression evidence. |
| Phùng Gia Mẫn | Unverified | Updated integrated QA evidence references. | Execute PA4 regression and report remaining defects. | A confirmed staging revision and reproducible fixtures. |
| Tống Vân Anh | Unverified | Integrated Candidate form and tracking, matching evidence and dashboard UI. | Verify AI rubric review and browser flows on staging. | AI rubric review integration and smoke evidence. |
| Nguyễn Thục Nghi | Unverified | Integrated Recruiter resend and CV persistence checks. | Verify real mail delivery and provide CI evidence for the release candidate. | Staging mail evidence. |

   5. ## **Metrics**

| Metric | This week | Total |
| :---- | :---- | :---- |
| Tasks completed | Unverified | Unverified |
| Commits | 105 on main | 185 on main through 16/12 |
| Pull requests merged / reviewed | 20 merged / reviewed unverified | 35 merged / reviewed unverified |
| Open defects (PA5) | Unverified | Unverified |
