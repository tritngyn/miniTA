import type { ApplicantDetail, ApplicationStatus, MatchState } from './applicantReviewTypes';
import { jobs, rubrics } from '../data/fixtures';

interface MockApplicantSeed {
  id: string;
  referenceCode: string;
  fullName: string;
  email: string;
  phone: string;
  jobId: string;
  status: ApplicationStatus;
  submittedAt: string;
  matchState: MatchState;
  matchScore: number | null;
  evidence: ApplicantDetail['evidence'];
  answers: ApplicantDetail['answers'];
  cv: ApplicantDetail['cv'];
}

function answersFor(jobId: string, answer: string): ApplicantDetail['answers'] {
  const rubric = rubrics.find((item) => item.jobId === jobId);
  return (rubric?.questions ?? []).map((question) => ({
    questionId: question.id,
    prompt: question.prompt,
    answer,
  }));
}

function seed(
  id: string,
  jobId: string,
  status: ApplicationStatus,
  matchState: MatchState,
  matchScore: number | null,
  submittedAt: string,
  answer: string,
  name: string,
  email: string,
  phone: string,
): MockApplicantSeed {
  const hasRelevantExperience = matchScore !== null && matchScore > 0;
  return {
    id,
    referenceCode: `APP-DEMO-${id.slice(-3)}`,
    fullName: name,
    email,
    phone,
    jobId,
    status,
    submittedAt,
    matchState,
    matchScore,
    evidence: matchState === 'Completed' ? [
      {
        criterionId: `criterion-${id}-01`,
        criterionLabel: 'Example relevant experience',
        criterionType: 'experience',
        weightPercent: 25,
        outcome: hasRelevantExperience ? 'Matched' : 'Missing',
        evidenceExcerpt: hasRelevantExperience ? 'Synthetic evidence from this mock applicant fixture.' : null,
        evidenceNotFound: !hasRelevantExperience,
      },
      {
        criterionId: `criterion-${id}-02`,
        criterionLabel: 'Example preferred skill',
        criterionType: 'preferred_skill',
        weightPercent: 15,
        outcome: 'Missing',
        evidenceExcerpt: null,
        evidenceNotFound: true,
      },
    ] : [],
    answers: answersFor(jobId, answer),
    cv: {
      filename: `synthetic-cv-${id.toLowerCase()}.pdf`,
      sizeBytes: 824,
      url: `/api/applications/${encodeURIComponent(id)}/cv`,
    },
  };
}

/** Candidate data and evidence are fictional, isolated from the legacy gallery fixture. */
const mockApplicantSeeds: MockApplicantSeed[] = [
  seed('APP-DEMO-001', 'JOB-FE', 'Shortlisted', 'Completed', 0, '2025-11-19T08:30:00Z', 'Synthetic answer about frontend experience.', 'Taylor Example', 'taylor@example.test', '+1 202 555 0101'),
  seed('APP-DEMO-002', 'JOB-FE', 'Applied', 'Pending', null, '2025-11-18T11:00:00Z', 'Synthetic answer about building accessible interfaces.', 'Morgan Sample', 'morgan@example.test', '+1 202 555 0102'),
  seed('APP-DEMO-003', 'JOB-BE', 'Shortlisted', 'Completed', 78, '2025-11-17T15:20:00Z', 'Synthetic answer about reliable backend services.', 'Casey Demo', 'casey@example.test', '+1 202 555 0103'),
  seed('APP-DEMO-004', 'JOB-UIX', 'Shortlisted', 'Failed', null, '2025-11-16T09:45:00Z', 'Synthetic answer about user research.', 'Riley Mock', 'riley@example.test', '+1 202 555 0104'),
  seed('APP-DEMO-005', 'JOB-PMM', 'Hired', 'Pending', null, '2025-11-15T13:10:00Z', 'Synthetic answer about product positioning.', 'Jamie Fiction', 'jamie@example.test', '+1 202 555 0105'),
  seed('APP-DEMO-006', 'JOB-BE', 'Under Review', 'Pending', null, '2025-11-14T07:25:00Z', 'Synthetic answer about database changes.', 'Avery Placeholder', 'avery@example.test', '+1 202 555 0106'),
  seed('APP-DEMO-007', 'JOB-FE', 'Rejected', 'Failed', null, '2025-11-13T17:05:00Z', 'Synthetic answer about TypeScript.', 'Quinn Example', 'quinn@example.test', '+1 202 555 0107'),
  seed('APP-DEMO-008', 'JOB-UIX', 'Applied', 'Completed', 64, '2025-11-12T10:15:00Z', 'Synthetic answer about interaction design.', 'Robin Sample', 'robin@example.test', '+1 202 555 0108'),
];

export const mockApplicantDetails: ApplicantDetail[] = mockApplicantSeeds.flatMap((applicant) => {
  const job = mockApplicantJob(applicant.jobId);
  if (!job) return [];
  return [{
    ...applicant,
    jobTitle: job.title,
    jobStatus: job.status,
    rubricId: `synthetic-rubric-${applicant.jobId}`,
    calculatedAt: applicant.matchState === 'Pending' ? null : applicant.submittedAt,
    permissions: {
      canViewCv: true,
      canReadNotes: false,
      canAddNote: false,
      canSubmitScorecard: false,
      canUpdateStatus: false,
      allowedTransitions: [],
    },
  }];
});

export function mockApplicantJob(jobId: string) {
  return jobs.find((job) => job.id === jobId);
}
