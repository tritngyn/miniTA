import { API_BASE_PATH, API_MODE } from './config';
import { ApiError, apiRequest } from './client';
import type {
  ApiErrorResponse,
  StaffUser,
} from './types';
import type {
  ApplicantDetail,
  ApplicantListResponse,
  ApplicationListQuery,
  ApplicationStatusUpdateRequest,
  ApplicationStatusUpdateResponse,
  StatusHistoryResponse,
} from './applicantReviewTypes';

export const APPLICANT_STATUS_CHANGED_EVENT = 'minita:applicant-status-changed';

export interface ApplicantApiOptions {
  /** Used only by the explicit mock service; real authorization comes from the session cookie. */
  mockUser?: StaffUser | null;
  signal?: AbortSignal;
}

export interface PrivateCvResponse {
  blob: Blob;
  filename: string;
}

async function getMockApplicantsApi() {
  return (await import('./mockApplicants')).mockApplicantsApi;
}

function queryString(query: ApplicationListQuery) {
  const params = new URLSearchParams();
  const q = query.q?.trim();
  if (q) params.set('q', q);
  if (query.jobId) params.set('jobId', query.jobId);
  if (query.status) params.set('status', query.status);
  if (query.sort) params.set('sort', query.sort);
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
  return params.toString();
}

function safeFilename(value: string | null) {
  if (!value) return 'cv.pdf';
  let filename = value.trim();
  const encoded = filename.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try { filename = decodeURIComponent(encoded); } catch { filename = encoded; }
  } else {
    filename = filename.match(/filename="?([^";]+)"?/i)?.[1] ?? filename;
  }
  filename = filename.replace(/\\/g, '/').split('/').at(-1) ?? 'cv.pdf';
  filename = filename.replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/^\.+/, '');
  return filename || 'cv.pdf';
}

async function responseError(response: Response): Promise<ApiError> {
  const fallback: ApiErrorResponse = {
    code: response.status === 401 ? 'UNAUTHORIZED'
      : response.status === 403 ? 'FORBIDDEN'
        : response.status === 404 ? 'NOT_FOUND'
          : response.status === 422 ? 'VALIDATION_ERROR' : 'HTTP_ERROR',
    message: response.status === 401 ? 'Your session has expired. Please sign in again.'
      : response.status === 403 ? 'You do not have permission to access this applicant or CV.'
        : response.status === 404 ? 'The requested applicant or CV was not found.'
          : 'The request could not be completed. Please try again.',
  };
  let payload: unknown;
  try { payload = await response.json(); } catch { payload = undefined; }
  if (typeof payload === 'object' && payload !== null &&
    typeof (payload as Record<string, unknown>).code === 'string' &&
    typeof (payload as Record<string, unknown>).message === 'string') {
    return new ApiError(response.status, {
      ...fallback,
      ...(payload as ApiErrorResponse),
      fieldErrors: (payload as ApiErrorResponse).fieldErrors ?? {},
    });
  }
  return new ApiError(response.status, fallback);
}

export const applicantReviewApi = {
  async updateMatching(applicationId: string, csrfToken: string, decision?: {
    criterionId: string; resultId: string; accepted: boolean;
  }) {
    const action = decision ? 'decision' : 'rerun';
    return apiRequest(`/applications/${encodeURIComponent(applicationId)}/matching/${action}`, {
      method: 'POST', csrfToken, body: decision,
    });
  },

  async list(query: ApplicationListQuery = {}, options: ApplicantApiOptions = {}): Promise<ApplicantListResponse> {
    if (API_MODE === 'mock') {
      return (await getMockApplicantsApi()).list(query, options.mockUser ?? null);
    }
    const serialized = queryString(query);
    return apiRequest<ApplicantListResponse>(`/applications${serialized ? `?${serialized}` : ''}`, {
      signal: options.signal,
    });
  },

  async get(applicationId: string, options: ApplicantApiOptions = {}): Promise<ApplicantDetail> {
    if (API_MODE === 'mock') {
      return (await getMockApplicantsApi()).get(applicationId, options.mockUser ?? null);
    }
    return apiRequest<ApplicantDetail>(`/applications/${encodeURIComponent(applicationId)}`, {
      signal: options.signal,
    });
  },

  async updateStatus(
    applicationId: string,
    input: ApplicationStatusUpdateRequest,
    csrfToken: string,
    options: ApplicantApiOptions = {},
  ): Promise<ApplicationStatusUpdateResponse> {
    if (API_MODE === 'mock') {
      return (await getMockApplicantsApi()).updateStatus(applicationId, input, options.mockUser ?? null);
    }
    return apiRequest<ApplicationStatusUpdateResponse>(`/applications/${encodeURIComponent(applicationId)}/status`, {
      method: 'PATCH', body: input, csrfToken, signal: options.signal,
    });
  },

  async getStatusHistory(applicationId: string, options: ApplicantApiOptions = {}): Promise<StatusHistoryResponse> {
    if (API_MODE === 'mock') {
      return (await getMockApplicantsApi()).getStatusHistory(applicationId, options.mockUser ?? null);
    }
    return apiRequest<StatusHistoryResponse>(`/applications/${encodeURIComponent(applicationId)}/status-history`, {
      signal: options.signal,
    });
  },

  async getCv(applicationId: string, download = false, options: ApplicantApiOptions = {}): Promise<PrivateCvResponse> {
    if (API_MODE === 'mock') {
      return (await getMockApplicantsApi()).getCv(applicationId, download, options.mockUser ?? null);
    }

    const params = download ? '?download=true' : '';
    const endpoint = `${API_BASE_PATH}/applications/${encodeURIComponent(applicationId)}/cv${params}`;
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/pdf' },
        signal: options.signal,
      });
    } catch {
      throw new ApiError(0, { code: 'NETWORK_ERROR', message: 'The private CV could not be reached. Check your connection and try again.' });
    }

    // Do not read protected binary data until the response status has been checked.
    if (!response.ok) throw await responseError(response);
    if (!(response.headers.get('content-type') ?? '').toLowerCase().startsWith('application/pdf')) {
      throw new ApiError(502, { code: 'INVALID_CV_RESPONSE', message: 'The server did not return a PDF file.' });
    }
    return {
      blob: await response.blob(),
      filename: safeFilename(response.headers.get('content-disposition')),
    };
  },
};
