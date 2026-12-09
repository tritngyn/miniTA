import { API_MODE } from './config';
import { apiRequest } from './client';
import type {
  ApplicationSubmissionRequest,
  ApplicationSubmissionResponse,
  PublicJobResponse,
} from './types';

async function getMockApplicationsApi() {
  return (await import('./mockApplications')).mockApplicationsApi;
}

export const applicationsApi = {
  async getPublicJob(slug: string): Promise<PublicJobResponse> {
    if (API_MODE === 'mock') return (await getMockApplicationsApi()).getPublicJob(slug);
    return apiRequest<PublicJobResponse>(`/public/jobs/${encodeURIComponent(slug)}`);
  },

  async submit(slug: string, input: ApplicationSubmissionRequest): Promise<ApplicationSubmissionResponse> {
    if (API_MODE === 'mock') return (await getMockApplicationsApi()).submit(slug, input);

    const body = new FormData();
    body.set('fullName', input.fullName);
    body.set('email', input.email);
    body.set('phone', input.phone);
    body.set('consent', String(input.consent));
    body.set('answers', JSON.stringify(input.answers));
    body.append('cv', input.cv, input.cv.name);

    // apiRequest leaves Content-Type unset for FormData so the browser supplies its boundary.
    return apiRequest<ApplicationSubmissionResponse>(
      `/public/jobs/${encodeURIComponent(slug)}/applications`,
      { method: 'POST', body, expectedStatus: 201 },
    );
  },
};
