export type StaffRole = 'Recruiter' | 'HiringManager';

export interface StaffUser {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
}

export interface SessionResponse {
  user: StaffUser;
  csrfToken: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LogoutResponse {
  ok: boolean;
}

export interface ApiErrorResponse {
  code: string;
  message: string;
  fieldErrors?: Record<string, string>;
}

export type JobStatus = 'Draft' | 'Published' | 'Closed';
export type CriterionType = 'required_skill' | 'preferred_skill' | 'experience';

export type ApplicationStatus = 'Applied' | 'Under Review' | 'Shortlisted' | 'Hired' | 'Rejected';
export type MatchingStatus = 'Pending' | 'Completed' | 'Failed' | null;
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
  matchingStatus: MatchingStatus;
  matchingScore: number | null;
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
}

export interface MatchingEvidence {
  criterionId: string;
  criterionName: string;
  weight: string;
  outcome: 'Matched' | 'Missing';
  evidence: string | null;
}

export interface ApplicantDetail extends ApplicantSummary {
  phone: string;
  jobStatus: JobStatus;
  answers: ApplicantAnswer[];
  cv: ApplicantCvMetadata;
  matchingEvidence: MatchingEvidence[];
  permissions: ApplicantPermissions;
}

export interface ScreeningQuestionInput {
  id?: string;
  prompt: string;
  isRequired?: boolean;
  displayOrder?: number;
}

export interface ScreeningQuestionResponse {
  id: string;
  prompt: string;
  isRequired: boolean;
  displayOrder: number;
}

export interface RubricCriterionInput {
  id?: string;
  name: string;
  criterionType: CriterionType;
  /** The backend accepts Decimal JSON numbers or strings and serializes weights as strings. */
  weight: number | string;
  minMonths?: number | null;
  displayOrder?: number;
}

export interface RubricCriterionResponse {
  id: string;
  name: string;
  criterionType: CriterionType;
  weight: string;
  minMonths: number | null;
  displayOrder: number;
}

export interface RubricResponse {
  id: string;
  status: string;
  approvedAt: string | null;
  criteria: RubricCriterionResponse[];
}

export interface RubricUpdateRequest {
  criteria: RubricCriterionInput[];
}

export interface JobCreateRequest {
  title: string;
  department?: string;
  location?: string;
  employmentType?: string;
  description: string;
  slug?: string | null;
  screeningQuestions?: ScreeningQuestionInput[];
}

export interface JobUpdateRequest {
  title?: string | null;
  department?: string | null;
  location?: string | null;
  employmentType?: string | null;
  description?: string | null;
  screeningQuestions?: ScreeningQuestionInput[] | null;
}

export interface JobAssignmentsRequest {
  hiringManagerIds: string[];
}

export interface AssignedManagerResponse {
  id: string;
  name: string;
  email: string;
}

/** In-memory history entry exposed only by the explicit job mock. */
export interface JobAssignmentHistoryEntry {
  changedAt: string;
  previousManagers: AssignedManagerResponse[];
  assignedManagers: AssignedManagerResponse[];
}

export interface JobResponse {
  id: string;
  slug: string;
  title: string;
  department: string;
  location: string;
  employmentType: string;
  description: string;
  status: JobStatus;
  publishedAt: string | null;
  assignedManagers: AssignedManagerResponse[];
  screeningQuestions: ScreeningQuestionResponse[];
  rubric: RubricResponse | null;
  /** Available in explicit development mocks; the current backend response omits it. */
  updatedAt?: string;
}

export interface JobPublishResponse {
  id: string;
  slug: string;
  status: JobStatus;
  publicUrl: string;
  publishedAt: string;
}

export interface PublicJobResponse {
  id: string;
  slug: string;
  title: string;
  department: string;
  location: string;
  employmentType: string;
  status: Extract<JobStatus, 'Published' | 'Closed'>;
  description: string;
  screeningQuestions: ScreeningQuestionResponse[];
}

export interface ScreeningAnswerInput {
  questionId: string;
  answer: string;
}

/** Multipart fields accepted by POST /api/public/jobs/{slug}/applications. */
export interface ApplicationSubmissionFields {
  fullName: string;
  email: string;
  phone: string;
  consent: boolean;
  /** JSON-encoded ScreeningAnswerInput[] sent as the multipart `answers` field. */
  answers: string;
  cv: File[];
}

export interface ApplicationSubmissionResponse {
  applicationId: string;
  referenceCode: string;
  emailDeliveryStatus: 'Queued';
}

export interface TrackingRequest {
  token: string;
}

export interface TrackingResponse {
  referenceCode: string;
  fullName: string;
  email: string;
  phone: string;
  officialStatus: string;
}

export interface EmailDeliveryResponse {
  emailDeliveryStatus: string;
}

export type ApiMode = 'real' | 'mock';
