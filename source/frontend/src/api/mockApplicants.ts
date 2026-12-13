import { ApiError } from './client';
import { jobs } from '../data/fixtures';
import type {
  ApiErrorResponse,
  StaffUser,
} from './types';
import type {
  ApplicantDetail, ApplicantListResponse, ApplicationListQuery, ApplicationStatus,
  ApplicationStatusUpdateRequest, ApplicationStatusUpdateResponse, StatusHistoryItem, StatusHistoryResponse,
} from './applicantReviewTypes';
import { mockApplicantDetails, mockApplicantJob } from './mockApplicantFixtures';

const MOCK_USER_IDS = ['mock-recruiter-01', 'mock-hiring-manager-01', 'mock-hiring-manager-02'];

declare global {
  interface Window {
    __MINITA_APPLICANT_MOCK_DELAY_MS__?: number;
    __MINITA_APPLICANT_MOCK_QUERY_DELAYS_MS__?: Record<string, number>;
    __MINITA_APPLICANT_MOCK_CALLS__?: Record<string, number>;
    __MINITA_APPLICANT_MOCK_FAILURES__?: Record<string, { status: number; body: ApiErrorResponse }>;
    __MINITA_APPLICANT_MOCK_EMPTY__?: boolean;
  }
}

async function waitForMockResponse(operation: string, queryKey?: string) {
  if (typeof window === 'undefined') return;
  const calls = window.__MINITA_APPLICANT_MOCK_CALLS__;
  if (calls) calls[operation] = (calls[operation] ?? 0) + 1;
  const delay = Math.max(0, (queryKey ? window.__MINITA_APPLICANT_MOCK_QUERY_DELAYS_MS__?.[queryKey] : undefined) ?? window.__MINITA_APPLICANT_MOCK_DELAY_MS__ ?? 0);
  if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
  const failure = window.__MINITA_APPLICANT_MOCK_FAILURES__?.[operation];
  if (failure) {
    delete window.__MINITA_APPLICANT_MOCK_FAILURES__?.[operation];
    throw new ApiError(failure.status, failure.body);
  }
}

function requireUser(user: StaffUser | null): StaffUser {
  if (!user) throw new ApiError(401, { code: 'UNAUTHORIZED', message: 'Authentication is required.' });
  if (user.role !== 'Recruiter' && user.role !== 'HiringManager') {
    throw new ApiError(403, { code: 'FORBIDDEN', message: 'You do not have permission to access applicants.' });
  }
  return user;
}

function isAssigned(jobId: string, user: StaffUser) {
  const job = jobs.find((item) => item.id === jobId);
  return Boolean(job?.hiringManagers.includes(user.name));
}

function canReadApplicant(applicant: ApplicantDetail, user: StaffUser) {
  return user.role === 'Recruiter' ||
    (applicant.status === 'Shortlisted' && isAssigned(applicant.jobId, user));
}

function historyKey(applicationId: string) {
  return `minita-mock-status-history:${applicationId}`;
}

function readHistory(applicationId: string): StatusHistoryItem[] {
  const stored = localStorage.getItem(historyKey(applicationId));
  return stored ? JSON.parse(stored) as StatusHistoryItem[] : [];
}

function withCurrentStatus(applicant: ApplicantDetail): ApplicantDetail {
  const [latest] = readHistory(applicant.id);
  return latest ? { ...applicant, status: latest.toStatus } : applicant;
}

function readScopedApplicant(applicationId: string, user: StaffUser) {
  const fixture = mockApplicantDetails.find((item) => item.id === applicationId);
  if (!fixture) {
    throw new ApiError(404, { code: 'APPLICATION_NOT_FOUND', message: 'The applicant was not found.' });
  }
  const applicant = withCurrentStatus(fixture);
  if (!canReadApplicant(applicant, user)) {
    throw new ApiError(403, { code: 'FORBIDDEN', message: 'You do not have permission to access this application.' });
  }
  return applicant;
}

function validateListQuery(query: ApplicationListQuery) {
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? 20;
  const allowedStatuses: ApplicationStatus[] = ['Applied', 'Under Review', 'Shortlisted', 'Hired', 'Rejected'];
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100 ||
    (query.status !== undefined && !allowedStatuses.includes(query.status)) ||
    (query.sort !== undefined && !['newest', 'oldest', 'match_score'].includes(query.sort))) {
    throw new ApiError(422, { code: 'VALIDATION_ERROR', message: 'Check the applicant list filters.' });
  }
  return { page, pageSize };
}

function applyPermissions(applicant: ApplicantDetail, user: StaffUser): ApplicantDetail {
  const transitions: Record<ApplicationStatus, ApplicationStatus[]> = {
    Applied: ['Under Review', 'Rejected'],
    'Under Review': ['Shortlisted', 'Rejected'],
    Shortlisted: ['Hired', 'Rejected'],
    Hired: [],
    Rejected: [],
  };
  const job = mockApplicantJob(applicant.jobId);
  const allowedTransitions = user.role === 'Recruiter' && job && ['Published', 'Closed'].includes(job.status)
    ? transitions[applicant.status]
    : [];
  return structuredClone({
    ...applicant,
    permissions: {
      canViewCv: true,
      canReadNotes: user.role === 'Recruiter',
      canAddNote: user.role === 'Recruiter',
      canSubmitScorecard: true,
      canUpdateStatus: allowedTransitions.length > 0,
      allowedTransitions,
    },
  });
}

function compareId(left: ApplicantDetail, right: ApplicantDetail) {
  return left.id.localeCompare(right.id);
}

function compareDateNewest(left: ApplicantDetail, right: ApplicantDetail) {
  return right.submittedAt.localeCompare(left.submittedAt) || compareId(left, right);
}

function mockPdf(applicationId: string) {
  const text = `Synthetic CV fixture ${applicationId}`.replace(/[()\\]/g, '\\$&');
  const stream = `BT /F1 14 Tf 72 720 Td (${text}) Tj ET\n`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${new TextEncoder().encode(stream).length} >>\nstream\n${stream}endstream`,
  ];
  let content = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(new TextEncoder().encode(content).length);
    content += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = new TextEncoder().encode(content).length;
  content += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  content += offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  content += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new Blob([content], { type: 'application/pdf' });
}

export const mockApplicantsApi = {
  async list(query: ApplicationListQuery, requester: StaffUser | null): Promise<ApplicantListResponse> {
    await waitForMockResponse('list', query.q?.trim());
    const user = requireUser(requester);
    const { page, pageSize } = validateListQuery(query);

    // Authorization scope is applied before search, filters, sorting, and totals.
    const scoped = window.__MINITA_APPLICANT_MOCK_EMPTY__
      ? []
      : mockApplicantDetails.map(withCurrentStatus).filter((applicant) => canReadApplicant(applicant, user));
    const search = query.q?.trim().toLocaleLowerCase() ?? '';
    const filtered = scoped.filter((applicant) =>
      (!search || applicant.fullName.toLocaleLowerCase().includes(search) || applicant.email.toLocaleLowerCase().includes(search)) &&
      (!query.jobId || applicant.jobId === query.jobId) &&
      (!query.status || applicant.status === query.status),
    );
    const sort = query.sort ?? 'newest';
    const sorted = [...filtered].sort((left, right) => {
      if (sort === 'oldest') return left.submittedAt.localeCompare(right.submittedAt) || compareId(left, right);
      if (sort === 'match_score') {
        const leftScore = left.matchState === 'Completed' ? left.matchScore : null;
        const rightScore = right.matchState === 'Completed' ? right.matchScore : null;
        if (leftScore === null && rightScore !== null) return 1;
        if (rightScore === null && leftScore !== null) return -1;
        if (leftScore !== null && rightScore !== null && leftScore !== rightScore) return rightScore - leftScore;
        return compareDateNewest(left, right);
      }
      return compareDateNewest(left, right);
    });
    const start = (page - 1) * pageSize;
    return {
      items: sorted.slice(start, start + pageSize).map((applicant) => ({
        id: applicant.id,
        referenceCode: applicant.referenceCode,
        fullName: applicant.fullName,
        email: applicant.email,
        jobId: applicant.jobId,
        jobTitle: mockApplicantJob(applicant.jobId)?.title ?? applicant.jobId,
        status: applicant.status,
        submittedAt: applicant.submittedAt,
        matchState: applicant.matchState,
        matchScore: applicant.matchScore,
      })),
      total: sorted.length,
      page,
      pageSize,
    };
  },

  async get(applicationId: string, requester: StaffUser | null): Promise<ApplicantDetail> {
    await waitForMockResponse('detail');
    const user = requireUser(requester);
    return applyPermissions(readScopedApplicant(applicationId, user), user);
  },

  async updateStatus(
    applicationId: string, input: ApplicationStatusUpdateRequest, requester: StaffUser | null,
  ): Promise<ApplicationStatusUpdateResponse> {
    await waitForMockResponse('updateStatus');
    const user = requireUser(requester);
    if (user.role !== 'Recruiter') {
      throw new ApiError(403, { code: 'FORBIDDEN', message: 'Only Recruiters can update application status.' });
    }
    const applicant = applyPermissions(readScopedApplicant(applicationId, user), user);
    if (input.confirmed !== true) {
      throw new ApiError(422, { code: 'CONFIRMATION_REQUIRED', message: 'Confirm the status change first.' });
    }
    if (input.expectedStatus !== applicant.status || !applicant.permissions.allowedTransitions.includes(input.status)) {
      throw new ApiError(409, { code: 'CONFLICT', message: 'The status change conflicts with the current application.' });
    }
    const event: StatusHistoryItem = {
      id: crypto.randomUUID(),
      fromStatus: applicant.status,
      toStatus: input.status,
      changedBy: user.id,
      changedByName: user.name,
      changedAt: new Date().toISOString(),
    };
    localStorage.setItem(historyKey(applicationId), JSON.stringify([event, ...readHistory(applicationId)]));
    return { id: applicationId, status: event.toStatus };
  },

  async getStatusHistory(applicationId: string, requester: StaffUser | null): Promise<StatusHistoryResponse> {
    await waitForMockResponse('history');
    readScopedApplicant(applicationId, requireUser(requester));
    return { items: readHistory(applicationId) };
  },

  async getCv(applicationId: string, _download: boolean, requester: StaffUser | null): Promise<{ blob: Blob; filename: string }> {
    await waitForMockResponse('cv');
    const user = requireUser(requester);
    const applicant = readScopedApplicant(applicationId, user);
    if (!applicant.permissions.canViewCv) {
      throw new ApiError(403, { code: 'FORBIDDEN', message: 'You do not have permission to view this CV.' });
    }
    if (!applicant.cv) {
      throw new ApiError(404, { code: 'CV_NOT_FOUND', message: 'The CV file was not found.' });
    }
    return { blob: mockPdf(applicationId), filename: applicant.cv.filename };
  },
};
