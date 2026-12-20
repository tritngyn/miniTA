import { API_MODE } from './config';
import { apiRequest } from './client';
import type {
  AiRubricContextResponse,
  AiRubricDraftRequest,
  AiRubricDraftResponse,
  AssignedManagerResponse,
  JobAssignmentsRequest,
  JobAssignmentHistoryEntry,
  JobCreateRequest,
  JobResponse,
  JobPublishResponse,
  JobUpdateRequest,
  PublicJobResponse,
  RubricDraftApproveRequest,
  RubricDraftUpdateRequest,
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

  async close(jobId: string, csrfToken: string): Promise<JobResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).close(jobId);
    return apiRequest<JobResponse>('/jobs/' + encodeURIComponent(jobId) + '/close', { method: 'POST', csrfToken });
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

  getAiRubricContext(jobId: string, signal?: AbortSignal): Promise<AiRubricContextResponse> {
    return apiRequest<AiRubricContextResponse>(
      `/jobs/${encodeURIComponent(jobId)}/rubric/ai-context`,
      { signal },
    );
  },

  generateRubricDraft(
    jobId: string,
    csrfToken: string,
    signal: AbortSignal,
    input?: AiRubricDraftRequest,
  ): Promise<AiRubricDraftResponse> {
    return apiRequest<AiRubricDraftResponse>(
      `/jobs/${encodeURIComponent(jobId)}/rubric/ai-draft`,
      {
        method: 'POST',
        ...(input ? { body: input } : {}),
        csrfToken,
        signal,
      },
    );
  },

  async updateRubric(jobId: string, input: RubricUpdateRequest, csrfToken: string): Promise<JobResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).updateRubric(jobId, input);
    return apiRequest<JobResponse>(`/jobs/${encodeURIComponent(jobId)}/rubric`, { method: 'PUT', body: input, csrfToken });
  },

  async approveRubric(jobId: string, input: RubricDraftApproveRequest, csrfToken: string): Promise<JobResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).approveRubric(jobId, input);
    return apiRequest<JobResponse>(`/jobs/${encodeURIComponent(jobId)}/rubric/approve`, { method: 'POST', body: input, csrfToken });
  },

  async startRubricDraft(jobId: string, csrfToken: string): Promise<JobResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).startRubricDraft(jobId);
    return apiRequest<JobResponse>(`/jobs/${encodeURIComponent(jobId)}/rubric/draft`, { method: 'POST', csrfToken });
  },

  async updateRubricDraft(jobId: string, input: RubricDraftUpdateRequest, csrfToken: string): Promise<JobResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).updateRubricDraft(jobId, input);
    return apiRequest<JobResponse>(`/jobs/${encodeURIComponent(jobId)}/rubric/draft`, { method: 'PUT', body: input, csrfToken });
  },

  async discardRubricDraft(jobId: string, input: RubricDraftApproveRequest, csrfToken: string): Promise<JobResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).discardRubricDraft(jobId, input);
    const query = new URLSearchParams({ expectedRevision: String(input.expectedRevision) });
    if (input.expectedRubricId) query.set('expectedRubricId', input.expectedRubricId);
    return apiRequest<JobResponse>(`/jobs/${encodeURIComponent(jobId)}/rubric/draft?${query}`, { method: 'DELETE', csrfToken });
  },

  async approveRubricDraft(jobId: string, input: RubricDraftApproveRequest, csrfToken: string): Promise<JobResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).approveRubricDraft(jobId, input);
    return apiRequest<JobResponse>(`/jobs/${encodeURIComponent(jobId)}/rubric/draft/approve`, { method: 'POST', body: input, csrfToken });
  },

  async setAssignments(jobId: string, input: JobAssignmentsRequest, csrfToken: string): Promise<JobResponse> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).setAssignments(jobId, input);
    return apiRequest<JobResponse>(`/jobs/${encodeURIComponent(jobId)}/assignments`, { method: 'PUT', body: input, csrfToken });
  },

  async listHiringManagers(): Promise<AssignedManagerResponse[]> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).listHiringManagers();
    return apiRequest<AssignedManagerResponse[]>('/jobs/hiring-managers');
  },

  async listAssignmentHistory(jobId: string): Promise<JobAssignmentHistoryEntry[]> {
    if (API_MODE === 'mock') return (await getMockJobsApi()).listAssignmentHistory(jobId);
    return apiRequest<JobAssignmentHistoryEntry[]>(`/jobs/${encodeURIComponent(jobId)}/assignment-history`);
  },
};
