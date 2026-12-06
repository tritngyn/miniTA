import { ApiError } from './client';
import { jobs, rubrics } from '../data/fixtures';
import type {
  ApplicationSubmissionRequest,
  ApplicationSubmissionResponse,
  ApiErrorResponse,
  PublicJobResponse,
} from './types';

const MAX_CV_BYTES = 5_000_000;

declare global {
  interface Window {
    __MINITA_APPLICATION_MOCK_DELAY_MS__?: number;
    __MINITA_APPLICATION_MOCK_CALLS__?: Record<string, number>;
    __MINITA_APPLICATION_MOCK_ERRORS__?: Record<string, { status: number; body: ApiErrorResponse }>;
  }
}

async function waitForMockResponse(operation: string) {
  if (typeof window === 'undefined') return;
  const calls = window.__MINITA_APPLICATION_MOCK_CALLS__;
  if (calls) calls[operation] = (calls[operation] ?? 0) + 1;
  const delay = Math.max(0, window.__MINITA_APPLICATION_MOCK_DELAY_MS__ ?? 0);
  if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
  const failure = window.__MINITA_APPLICATION_MOCK_ERRORS__?.[operation];
  if (failure) {
    delete window.__MINITA_APPLICATION_MOCK_ERRORS__?.[operation];
    throw new ApiError(failure.status, failure.body);
  }
}

function findPublicJob(slug: string): PublicJobResponse {
  const job = jobs.find((item) => item.publicPath.split('/').filter(Boolean).at(-1) === slug);
  if (!job || (job.status !== 'Published' && job.status !== 'Closed')) {
    throw new ApiError(404, { code: 'JOB_NOT_FOUND', message: 'Public job was not found.' });
  }
  const rubric = rubrics.find((item) => item.jobId === job.id);
  return {
    id: job.id,
    slug,
    title: job.title,
    department: job.department,
    location: job.location,
    employmentType: job.employmentType,
    status: job.status,
    description: job.description,
    screeningQuestions: (rubric?.questions ?? []).map((question, index) => ({
      id: question.id,
      prompt: question.prompt,
      isRequired: true,
      displayOrder: index + 1,
    })),
  };
}

let nextReference = 1;
const activeApplications = new Set<string>();

export const mockApplicationsApi = {
  async getPublicJob(slug: string): Promise<PublicJobResponse> {
    await waitForMockResponse('getPublicJob');
    return structuredClone(findPublicJob(slug));
  },

  async submit(slug: string, input: ApplicationSubmissionRequest): Promise<ApplicationSubmissionResponse> {
    await waitForMockResponse('submit');
    const job = findPublicJob(slug);
    if (job.status === 'Closed') {
      throw new ApiError(409, { code: 'JOB_CLOSED', message: 'This job no longer accepts applications.' });
    }

    const fieldErrors: Record<string, string> = {};
    if (!input.fullName.trim() || input.fullName.length > 255) fieldErrors.fullName = 'Enter your full name (255 characters or fewer).';
    if (input.email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) fieldErrors.email = 'Enter a valid email address.';
    if (input.phone.length > 64 || !/^\+?[0-9][0-9 .()-]*$/.test(input.phone) || (input.phone.match(/\d/g) ?? []).length < 7) {
      fieldErrors.phone = 'Enter a valid phone number.';
    }
    if (!input.consent) fieldErrors.consent = 'Consent is required.';
    if (!input.cv || input.cv.size === 0 || input.cv.size > MAX_CV_BYTES ||
      (input.cv.type !== 'application/pdf' && !input.cv.name.toLowerCase().endsWith('.pdf'))) {
      fieldErrors.cv = 'Upload one readable PDF with selectable text (up to 5 MB).';
    } else {
      const signature = new TextDecoder().decode(await input.cv.slice(0, 5).arrayBuffer());
      if (signature !== '%PDF-') fieldErrors.cv = 'Upload one readable PDF with selectable text (up to 5 MB).';
    }

    const byId = new Map(job.screeningQuestions.map((question) => [question.id, question]));
    const submittedIds = new Set<string>();
    for (const answer of input.answers) {
      if (!byId.has(answer.questionId) || submittedIds.has(answer.questionId)) {
        fieldErrors.answers = 'Use each screening question ID from this job at most once.';
      }
      submittedIds.add(answer.questionId);
      if (answer.answer.length > 10_000) fieldErrors[`answers.${answer.questionId}`] = 'Answer must be 10,000 characters or fewer.';
    }
    for (const question of job.screeningQuestions) {
      const answer = input.answers.find((item) => item.questionId === question.id)?.answer.trim() ?? '';
      if (question.isRequired && !answer) fieldErrors[`answers.${question.id}`] = 'This question is required.';
    }
    if (Object.keys(fieldErrors).length) {
      throw new ApiError(422, { code: 'VALIDATION_ERROR', message: 'Check the application form.', fieldErrors });
    }

    const duplicateKey = `${slug}:${input.email.trim().toLocaleLowerCase()}`;
    if (activeApplications.has(duplicateKey)) {
      throw new ApiError(409, {
        code: 'DUPLICATE_ACTIVE_APPLICATION',
        message: 'An active application already exists for this email and job.',
      });
    }
    activeApplications.add(duplicateKey);
    const reference = nextReference++;
    return {
      applicationId: `mock-application-${reference}`,
      referenceCode: `MOCK-APP-${String(reference).padStart(6, '0')}`,
      emailDeliveryStatus: 'Queued',
    };
  },

  reset(): void {
    activeApplications.clear();
    nextReference = 1;
  },
};
