import type { ApplicationStatus, MatchState } from './applicantReviewTypes';
import { apiRequest } from './client';
import type { JobStatus } from './types';

type PipelineStatus = Exclude<ApplicationStatus, 'Rejected'>;

export interface DashboardResponse {
  byJob: { jobId: string; jobTitle: string; total: number; counts: Record<ApplicationStatus, number> }[];
  scoreDistribution: {
    bands: { minScore: number; maxScore: number; maxInclusive: boolean; count: number }[];
    pending: number;
    failed: number;
  };
  conversion: {
    cohortDays: number;
    stages: { status: PipelineStatus; reached: number }[];
    steps: { fromStatus: ApplicationStatus; toStatus: ApplicationStatus; percent: number | null }[];
  };
}

export interface HiringManagerJobSummary {
  jobId: string;
  jobTitle: string;
  department: string;
  location: string;
  jobStatus: JobStatus;
  shortlistedCount: number;
  pendingScorecardCount: number;
  reviewedByMeCount: number;
}

export interface HiringManagerQueueItem {
  applicationId: string;
  referenceCode: string;
  fullName: string;
  jobId: string;
  jobTitle: string;
  submittedAt: string;
  matchState: MatchState;
  matchScore: number | null;
  hasMyScorecard: boolean;
  myRecommendation: string | null;
}

export interface HiringManagerDashboardResponse {
  summary: {
    assignedJobCount: number;
    shortlistedCount: number;
    pendingScorecardCount: number;
    reviewedByMeCount: number;
  };
  assignedJobs: HiringManagerJobSummary[];
  reviewQueue: HiringManagerQueueItem[];
}

export function getDashboard(jobId: string | null, signal: AbortSignal) {
  const query = jobId === null ? '' : '?' + new URLSearchParams({ jobId }).toString();
  return apiRequest<DashboardResponse>('/dashboard' + query, { signal });
}

export function getHiringManagerDashboard(jobId: string | null, signal: AbortSignal) {
  const query = jobId === null ? '' : '?' + new URLSearchParams({ jobId }).toString();
  return apiRequest<HiringManagerDashboardResponse>('/dashboard/hiring-manager' + query, { signal });
}
