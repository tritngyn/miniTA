import type { CriterionType, JobStatus } from './types';

export type ApplicationStatus = 'Applied' | 'Under Review' | 'Shortlisted' | 'Hired' | 'Rejected';
export type MatchState = 'Pending' | 'Completed' | 'Failed';
export type ApplicationSort = 'newest' | 'oldest' | 'match_score';

export interface ApplicationListQuery {
  q?: string;
  jobId?: string;
  status?: ApplicationStatus;
  sort?: ApplicationSort;
  page?: number;
  pageSize?: number;
}

export interface ApplicantSummary {
  id: string;
  referenceCode: string;
  fullName: string;
  email: string;
  jobId: string;
  jobTitle: string;
  status: ApplicationStatus;
  submittedAt: string;
  matchState: MatchState;
  matchScore: number | null;
  rubricVersion?: number;
}

export interface ApplicantListResponse {
  items: ApplicantSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ApplicantAnswer {
  questionId: string;
  prompt: string;
  answer: string;
}

export interface ApplicantCvMetadata {
  filename: string;
  sizeBytes: number;
  url: string;
}

export interface ApplicantPermissions {
  canViewCv: boolean;
  canReadNotes: boolean;
  canAddNote: boolean;
  canSubmitScorecard: boolean;
  canUpdateStatus: boolean;
  allowedTransitions: ApplicationStatus[];
}

export interface MatchingEvidence {
  criterionId: string;
  criterionLabel: string;
  criterionType: CriterionType;
  weightPercent: number;
  outcome: 'Matched' | 'Missing';
  evidenceExcerpt: string | null;
  evidenceNotFound: boolean;
}

export interface ApplicantDetail extends ApplicantSummary {
  phone: string;
  jobStatus: JobStatus;
  answers: ApplicantAnswer[];
  cv: ApplicantCvMetadata;
  rubricId: string;
  calculatedAt: string | null;
  evidence: MatchingEvidence[];
  matchingReview?: {
    resultId: string | null;
    queued: boolean;
    state: 'Keyword' | 'Ready' | 'Unavailable';
    suggestions: Record<string, { quote: string; reason: string; decision?: 'Accepted' | 'Rejected' }>;
    history: Array<{ criterionId: string; label: string; accepted: boolean; reviewer: string; at: string; quote: string; reason: string }>;
  } | null;
  permissions: ApplicantPermissions;
}

export interface ApplicationStatusUpdateRequest {
  expectedStatus: ApplicationStatus;
  status: ApplicationStatus;
  confirmed: true;
}

export interface ApplicationStatusUpdateResponse {
  id: string;
  status: ApplicationStatus;
}

export interface StatusHistoryItem {
  id: string;
  fromStatus: ApplicationStatus;
  toStatus: ApplicationStatus;
  changedBy: string;
  changedByName: string;
  changedAt: string;
}

export interface StatusHistoryResponse {
  items: StatusHistoryItem[];
}
