import type { ApplicationStatus } from './applicantReviewTypes';
import { apiRequest } from './client';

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

export function getDashboard(jobId: string | null, signal: AbortSignal) {
  const query = jobId === null ? '' : '?' + new URLSearchParams({ jobId }).toString();
  return apiRequest<DashboardResponse>('/dashboard' + query, { signal });
}
