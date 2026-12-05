import { API_MODE } from './config';
import { ApiError, apiRequest } from './client';
import type {
  AssignedManagerResponse,
  JobAssignmentsRequest,
  JobAssignmentHistoryEntry,
  JobCreateRequest,
  JobResponse,
  JobPublishResponse,
  JobUpdateRequest,
  PublicJobResponse,
  RubricUpdateRequest,
} from './types';

async function getMockJobsApi() {
  return (await import('./mockJobs')).mockJobsApi;
}

export const jobsApi = {
  async list(): Promise<JobResponse[]> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).list();
    return apiRequest<JobResponse[]>('/jobs');
  },

  async get(jobId: string): Promise<JobResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).get(jobId);
    return apiRequest<JobResponse>(`/jobs/${encodeURIComponent(jobId)}`);
  },

  async publish(jobId: string, csrfToken: string): Promise<JobPublishResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).publish(jobId);
    return apiRequest<JobPublishResponse>(`/jobs/${encodeURIComponent(jobId)}/publish`, { method: 'POST', csrfToken });
  },

  async getPublicJob(slug: string): Promise<PublicJobResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).getPublicJob(slug);
    return apiRequest<PublicJobResponse>(`/public/jobs/${encodeURIComponent(slug)}`);
  },

  async create(input: JobCreateRequest, csrfToken: string): Promise<JobResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).create(input);
    return apiRequest<JobResponse>('/jobs', { method: 'POST', body: input, csrfToken });
  },

  async update(jobId: string, input: JobUpdateRequest, csrfToken: string): Promise<JobResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).update(jobId, input);
    return apiRequest<JobResponse>(`/jobs/${encodeURIComponent(jobId)}`, { method: 'PATCH', body: input, csrfToken });
  },

  async updateRubric(jobId: string, input: RubricUpdateRequest, csrfToken: string): Promise<JobResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).updateRubric(jobId, input);
    return apiRequest<JobResponse>(`/jobs/${encodeURIComponent(jobId)}/rubric`, { method: 'PUT', body: input, csrfToken });
  },

  async approveRubric(jobId: string, csrfToken: string): Promise<JobResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).approveRubric(jobId);
    return apiRequest<JobResponse>(`/jobs/${encodeURIComponent(jobId)}/rubric/approve`, { method: 'POST', csrfToken });
  },

  async setAssignments(jobId: string, input: JobAssignmentsRequest, csrfToken: string): Promise<JobResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).setAssignments(jobId, input);
    return apiRequest<JobResponse>(`/jobs/${encodeURIComponent(jobId)}/assignments`, { method: 'PUT', body: input, csrfToken });
  },

  async listHiringManagers(): Promise<AssignedManagerResponse[]> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).listHiringManagers();
    throw new ApiError(501, {
      code: 'API_CONTRACT_UNAVAILABLE',
      message: 'The backend does not currently provide a Hiring Manager directory endpoint.',
    });
  },

  async listAssignmentHistory(jobId: string): Promise<JobAssignmentHistoryEntry[]> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).listAssignmentHistory(jobId);
    throw new ApiError(501, {
      code: 'API_CONTRACT_UNAVAILABLE',
      message: 'The backend does not currently provide assignment history.',
    });
  },
};
