import type { ApplicationStatus, MatchState } from '../api/applicantReviewTypes';

export const DASHBOARD_STATUSES = ['Applied', 'Under Review', 'Shortlisted', 'Hired', 'Rejected'] as const;
const PIPELINE_STAGES = ['Applied', 'Under Review', 'Shortlisted', 'Hired'] as const;
const SCORE_RANGES = [
  { label: '[0, 25)', min: 0, max: 25 },
  { label: '[25, 50)', min: 25, max: 50 },
  { label: '[50, 75)', min: 50, max: 75 },
  { label: '[75, 100]', min: 75, max: 100 },
];
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export interface DashboardApplication {
  id: string;
  jobId: string;
  status: ApplicationStatus;
  matchState: MatchState;
  matchScore: number | null;
  submittedAt: string;
  history: { toStatus: ApplicationStatus; changedAt: string }[];
}

export interface DashboardDataset {
  asOf: string;
  jobs: { id: string; title: string }[];
  applications: DashboardApplication[];
}

function statusCounts(): Record<ApplicationStatus, number> {
  return { Applied: 0, 'Under Review': 0, Shortlisted: 0, Hired: 0, Rejected: 0 };
}

export function summarizeDashboard(dataset: DashboardDataset, jobFilter: string) {
  const jobs = new Map(dataset.jobs
    .filter(({ id }) => jobFilter === 'all' || id === jobFilter)
    .map((job) => [job.id, { ...job, counts: statusCounts(), total: 0 }]));
  const applications = new Map(dataset.applications.map((application) => [application.id, application]));
  const scoreBuckets = SCORE_RANGES.map((range) => ({ ...range, count: 0 }));
  const counts = statusCounts();
  const stageReach = statusCounts();
  const asOf = Date.parse(dataset.asOf);
  const cutoff = asOf - THIRTY_DAYS_MS;
  let pending = 0;
  let failed = 0;
  let total = 0;

  for (const application of applications.values()) {
    const job = jobs.get(application.jobId);
    if (!job) continue;

    job.counts[application.status]++;
    job.total++;
    counts[application.status]++;
    total++;

    if (application.matchState === 'Pending') pending++;
    if (application.matchState === 'Failed') failed++;
    if (application.matchState === 'Completed' && application.matchScore !== null) {
      const score = application.matchScore;
      const bucket = scoreBuckets.find(({ min, max }) => score >= min && (score < max || (max === 100 && score === max)));
      if (bucket) bucket.count++;
    }

    const submittedAt = Date.parse(application.submittedAt);
    if (!(submittedAt >= cutoff && submittedAt <= asOf)) continue;

    // Submission is the Applied stage. Later stages require a recorded entry.
    const reached = new Set<ApplicationStatus>(['Applied']);
    for (const { toStatus, changedAt } of application.history) {
      const changed = Date.parse(changedAt);
      if (changed >= submittedAt && changed <= asOf) reached.add(toStatus);
    }
    for (const stage of PIPELINE_STAGES) {
      if (reached.has(stage)) stageReach[stage]++;
    }
  }

  const funnel = PIPELINE_STAGES.map((stage, index) => {
    const previous = index > 0 ? stageReach[PIPELINE_STAGES[index - 1]] : 0;
    return { stage, reached: stageReach[stage], conversion: previous ? stageReach[stage] / previous : null };
  });

  return { jobs: [...jobs.values()], counts, total, scoreBuckets, pending, failed, funnel };
}
