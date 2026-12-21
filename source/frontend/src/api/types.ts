export type StaffRole = 'Recruiter' | 'HiringManager';

export interface StaffUser {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  workspaceId?: string;
  workspaceName?: string;
}

export interface SessionResponse {
  user: StaffUser;
  csrfToken: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface SignupRequest {
  fullName: string;
  email: string;
  password: string;
  workspaceName: string;
}

export interface InviteSignupRequest {
  token: string;
  fullName: string;
  password: string;
}

export type InvitationStatus = 'Pending' | 'Accepted' | 'Expired' | 'Revoked';

export interface InvitationPreviewResponse {
  email: string;
  role: StaffRole;
  workspaceName: string;
  expiresAt: string;
}

export interface InvitationCreateRequest {
  email: string;
  role: StaffRole;
  expiresInHours?: number;
  sendEmail?: boolean;
}

export interface InvitationSummaryResponse {
  id: string;
  email: string;
  role: StaffRole;
  status: InvitationStatus;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface InvitationCreatedResponse extends InvitationSummaryResponse {
  inviteToken: string;
  invitePath: string;
  emailDeliveryStatus: 'Sent' | 'Skipped' | 'Failed';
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
  aliases?: string[];
  displayOrder?: number;
}

export interface RubricCriterionResponse {
  id: string;
  name: string;
  criterionType: CriterionType;
  weight: string;
  minMonths: number | null;
  aliases?: string[];
  displayOrder: number;
}

export type AiSourceSection = 'required' | 'preferred';

export interface AiRubricCriterion extends Omit<RubricCriterionResponse, 'id'> {
  sourceQuote?: string | null;
  sourceSection?: AiSourceSection | null;
}

export interface AiManualReviewItem {
  name: string;
  reason: string;
  sourceQuote?: string | null;
  sourceSection: AiSourceSection;
}

export interface AiRubricContextResponse {
  sourceMode: 'structured' | 'extracted' | 'manual_required';
  requiredQualifications: string;
  preferredQualifications: string;
  responsibilities: string;
  excludedHeadings: string[];
  warnings: string[];
}

export interface AiRubricDraftRequest {
  requiredQualifications?: string | null;
  preferredQualifications?: string | null;
  responsibilities?: string | null;
}

export interface AiRubricDraftResponse {
  status: 'Draft';
  criteria: AiRubricCriterion[];
  manualReviewItems?: AiManualReviewItem[];
}

export interface AiRubricPreview {
  jobId: string;
  baseline: Pick<RubricResponse, 'id' | 'revision'> | null;
  criteria: AiRubricCriterion[];
  manualReviewItems?: AiManualReviewItem[];
}

export interface RubricResponse {
  id: string;
  versionNumber: number;
  revision: number;
  status: string;
  approvedAt: string | null;
  criteria: RubricCriterionResponse[];
}

export interface RubricUpdateRequest {
  criteria: RubricCriterionInput[];
  expectedRevision?: number;
}

export interface RubricDraftUpdateRequest {
  expectedRevision: number;
  expectedRubricId?: string;
  criteria: RubricCriterionInput[];
}

export interface RubricDraftApproveRequest {
  expectedRevision: number;
  expectedRubricId?: string;
}

export interface JobCreateRequest {
  title: string;
  department?: string;
  location?: string;
  employmentType?: string;
  description: string;
  requiredQualifications?: string | null;
  preferredQualifications?: string | null;
  responsibilities?: string | null;
  slug?: string | null;
  screeningQuestions?: ScreeningQuestionInput[];
}

export interface JobUpdateRequest {
  title?: string | null;
  department?: string | null;
  location?: string | null;
  employmentType?: string | null;
  description?: string | null;
  requiredQualifications?: string | null;
  preferredQualifications?: string | null;
  responsibilities?: string | null;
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

export interface JobAssignmentHistoryEntry {
  id: number;
  changedAt: string;
  changedBy: Pick<StaffUser, 'id' | 'name'>;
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
  requiredQualifications?: string | null;
  preferredQualifications?: string | null;
  responsibilities?: string | null;
  status: JobStatus;
  publishedAt: string | null;
  assignedManagers: AssignedManagerResponse[];
  screeningQuestions: ScreeningQuestionResponse[];
  rubric: RubricResponse | null;
  draftRubric?: RubricResponse | null;
  rubricHistory?: RubricResponse[];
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

/** Fields submitted anonymously to POST /api/public/jobs/{slug}/applications. */
export interface ApplicationSubmissionRequest {
  fullName: string;
  email: string;
  phone: string;
  consent: boolean;
  answers: ScreeningAnswerInput[];
  cv: File;
}

export interface ApplicationSubmissionResponse {
  applicationId: string;
  referenceCode: string;
  emailDeliveryStatus: 'Queued';
}

export interface TrackingRequest {
  token: string;
}

export interface TrackingJobSummary {
  title: string;
  department: string;
  location: string;
  employmentType: string;
  description: string;
  status: string;
}

export interface TrackingCvMetadata {
  filename: string;
  sizeBytes: number;
}

export interface TrackingAnswerItem {
  questionId: string;
  prompt: string;
  answer: string;
}

export interface TrackingResponse {
  referenceCode: string;
  fullName: string;
  email: string;
  phone: string;
  officialStatus: string;
  submittedAt: string;
  linkExpiresAt: string;
  job: TrackingJobSummary;
  cv: TrackingCvMetadata;
  answers: TrackingAnswerItem[];
}

export interface EmailDeliveryResponse {
  emailDeliveryStatus: string;
}

export type ApiMode = 'real' | 'mock';
