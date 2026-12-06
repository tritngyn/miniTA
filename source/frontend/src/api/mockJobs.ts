import { ApiError } from './client';
import { jobs as fixtureJobs, rubrics as fixtureRubrics, users } from '../data/fixtures';
import type {
  AssignedManagerResponse,
  JobAssignmentsRequest,
  JobAssignmentHistoryEntry,
  JobCreateRequest,
  JobResponse,
  JobUpdateRequest,
  RubricResponse,
} from './types';

declare global {
  interface Window {
    __MINITA_MOCK_DELAY_MS__?: number;
    __MINITA_MOCK_CALLS__?: Record<string, number>;
    __MINITA_MOCK_FAILURES__?: Record<string, string>;
  }
}

async function waitForMockResponse(operation: string) {
  if (typeof window === 'undefined') return;
  const calls = window.__MINITA_MOCK_CALLS__;
  if (calls) calls[operation] = (calls[operation] ?? 0) + 1;
  const delayMs = Math.max(0, window.__MINITA_MOCK_DELAY_MS__ ?? 0);
  if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
  const failure = window.__MINITA_MOCK_FAILURES__?.[operation];
  if (failure) {
    delete window.__MINITA_MOCK_FAILURES__?.[operation];
    throw new ApiError(503, { code: 'MOCK_REQUEST_FAILED', message: failure });
  }
}

const hiringManagers: AssignedManagerResponse[] = users
  .filter((user) => user.role === 'Hiring Manager')
  .map((user, index) => ({
    id: `mock-hiring-manager-0${index + 1}`,
    name: user.name,
    email: user.email,
  }));

function rubricForJob(jobId: string): RubricResponse | null {
  const rubric = fixtureRubrics.find((item) => item.jobId === jobId);
  if (!rubric) return null;
  const groups = [
    ['Required skills', 'required_skill'],
    ['Preferred skills', 'preferred_skill'],
    ['Experience', 'experience'],
    ['Screening responses', 'required_skill'],
  ] as const;
  return {
    id: rubric.id,
    status: rubric.approvalState,
    approvedAt: rubric.approvedAt,
    criteria: groups.map(([name, criterionType], index) => ({
      id: `${rubric.id}-${index + 1}`,
      name,
      criterionType,
      weight: String(rubric.weights[name]),
      minMonths: criterionType === 'experience' ? Number(rubric.minYears) * 12 : null,
      displayOrder: index + 1,
    })),
  };
}

function fixtureJob(jobId: string): JobResponse {
  const fixture = fixtureJobs.find((item) => item.id === jobId);
  if (!fixture) {
    throw new ApiError(404, { code: 'JOB_NOT_FOUND', message: 'Job was not found.' });
  }
  return {
    id: fixture.id,
    slug: fixture.publicPath.split('/').filter(Boolean).at(-1) ?? fixture.id.toLowerCase(),
    title: fixture.title,
    department: fixture.department,
    location: fixture.location,
    employmentType: fixture.employmentType,
    description: fixture.description,
    status: fixture.status,
    publishedAt: fixture.status === 'Published' ? `${fixture.updatedAt}T00:00:00.000Z` : null,
    assignedManagers: fixture.hiringManagers.flatMap((name) => {
      const manager = hiringManagers.find((item) => item.name === name);
      return manager ? [structuredClone(manager)] : [];
    }),
    screeningQuestions: [],
    rubric: rubricForJob(fixture.id),
    updatedAt: `${fixture.updatedAt}T00:00:00.000Z`,
  };
}

let records = fixtureJobs.map((job) => fixtureJob(job.id));
let assignmentHistory = new Map<string, JobAssignmentHistoryEntry[]>();
let nextId = 1;

function getRecord(jobId: string) {
  const job = records.find((item) => item.id === jobId);
  if (!job) throw new ApiError(404, { code: 'JOB_NOT_FOUND', message: 'Job was not found.' });
  return job;
}

function updatedCopy(job: JobResponse): JobResponse {
  return structuredClone({ ...job, updatedAt: new Date().toISOString() });
}

function validatedLocation(value: string | undefined) {
  // The API defaults only an omitted field; an explicitly empty value is a validation error.
  const location = value === undefined ? 'Ho Chi Minh City' : value.trim();
  if (!location) {
    throw new ApiError(422, {
      code: 'VALIDATION_ERROR', message: 'Check the highlighted fields and try again.',
      fieldErrors: { location: 'Enter a job location.' },
    });
  }
  if (location.length > 160) {
    throw new ApiError(422, {
      code: 'VALIDATION_ERROR', message: 'Check the highlighted fields and try again.',
      fieldErrors: { location: 'Location must be 160 characters or fewer.' },
    });
  }
  return location;
}

export const mockJobsApi = {
  async list(): Promise<JobResponse[]> {
    return structuredClone(records);
  },

  async get(jobId: string): Promise<JobResponse> {
    return structuredClone(getRecord(jobId));
  },

  async create(input: JobCreateRequest): Promise<JobResponse> {
    await waitForMockResponse('create');
    const location = validatedLocation(input.location);
    const id = `mock-job-${nextId++}`;
    const slug = (input.slug ?? input.title).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const job: JobResponse = {
      id,
      slug: slug || id,
      title: input.title.trim(),
      department: input.department?.trim() || 'Engineering',
      location,
      employmentType: input.employmentType?.trim() || 'Full-time',
      description: input.description.trim(),
      status: 'Draft',
      publishedAt: null,
      assignedManagers: [],
      screeningQuestions: (input.screeningQuestions ?? []).map((question, index) => ({
        id: question.id ?? `mock-question-${index + 1}`,
        prompt: question.prompt,
        isRequired: question.isRequired ?? true,
        displayOrder: question.displayOrder ?? index + 1,
      })),
      rubric: { id: `mock-rubric-${id}`, status: 'Draft', approvedAt: null, criteria: [] },
      updatedAt: new Date().toISOString(),
    };
    records = [job, ...records];
    return structuredClone(job);
  },

  async update(jobId: string, input: JobUpdateRequest): Promise<JobResponse> {
    await waitForMockResponse('update');
    const current = getRecord(jobId);
    const location = input.location === undefined || input.location === null ? undefined : validatedLocation(input.location);
    const updated = updatedCopy({
      ...current,
      ...(input.title !== undefined && input.title !== null ? { title: input.title.trim() } : {}),
      ...(input.department !== undefined && input.department !== null ? { department: input.department.trim() } : {}),
      ...(location !== undefined ? { location } : {}),
      ...(input.employmentType !== undefined && input.employmentType !== null ? { employmentType: input.employmentType.trim() } : {}),
      ...(input.description !== undefined && input.description !== null ? { description: input.description.trim() } : {}),
      ...(input.screeningQuestions !== undefined && input.screeningQuestions !== null
        ? { screeningQuestions: input.screeningQuestions.map((question, index) => ({
          id: question.id ?? `mock-question-${index + 1}`,
          prompt: question.prompt,
          isRequired: question.isRequired ?? true,
          displayOrder: question.displayOrder ?? index + 1,
        })) }
        : {}),
    });
    records = records.map((job) => job.id === jobId ? updated : job);
    return structuredClone(updated);
  },

  async setAssignments(jobId: string, input: JobAssignmentsRequest): Promise<JobResponse> {
    await waitForMockResponse('setAssignments');
    const current = getRecord(jobId);
    const ids = [...new Set(input.hiringManagerIds)];
    const assignedManagers = ids.map((id) => hiringManagers.find((manager) => manager.id === id));
    if (assignedManagers.some((manager) => !manager)) {
      throw new ApiError(422, {
        code: 'INVALID_HIRING_MANAGER',
        message: 'One or more Hiring Manager selections are invalid.',
        fieldErrors: { hiringManagerIds: 'Choose active Hiring Manager accounts.' },
      });
    }
    const nextManagers = assignedManagers as AssignedManagerResponse[];
    const currentIds = current.assignedManagers.map((manager) => manager.id).sort().join('|');
    const nextIds = nextManagers.map((manager) => manager.id).sort().join('|');
    if (currentIds !== nextIds) {
      const historyEntry: JobAssignmentHistoryEntry = {
        changedAt: new Date().toISOString(),
        previousManagers: structuredClone(current.assignedManagers),
        assignedManagers: structuredClone(nextManagers),
      };
      assignmentHistory = new Map(assignmentHistory);
      assignmentHistory.set(jobId, [...(assignmentHistory.get(jobId) ?? []), historyEntry]);
    }
    const updated = updatedCopy({ ...current, assignedManagers: nextManagers });
    records = records.map((job) => job.id === jobId ? updated : job);
    return structuredClone(updated);
  },

  async listAssignmentHistory(jobId: string): Promise<JobAssignmentHistoryEntry[]> {
    getRecord(jobId);
    return structuredClone(assignmentHistory.get(jobId) ?? []);
  },

  async listHiringManagers(): Promise<AssignedManagerResponse[]> {
    return structuredClone(hiringManagers);
  },

  reset(): void {
    records = fixtureJobs.map((job) => fixtureJob(job.id));
    assignmentHistory = new Map();
    nextId = 1;
  },
};
