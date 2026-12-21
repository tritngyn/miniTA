import { ApiError } from './client';
import { mockAuthApi } from './mockAuth';
import { jobs as fixtureJobs, rubrics as fixtureRubrics, users } from '../data/fixtures';
import type {
  AssignedManagerResponse,
  JobAssignmentsRequest,
  JobAssignmentHistoryEntry,
  JobCreateRequest,
  JobPublishResponse,
  JobResponse,
  JobUpdateRequest,
  PublicJobResponse,
  RubricDraftApproveRequest,
  RubricDraftUpdateRequest,
  RubricUpdateRequest,
  RubricResponse,
} from './types';

declare global {
  interface Window {
    __MINITA_MOCK_DELAY_MS__?: number;
    __MINITA_MOCK_CALLS__?: Record<string, number>;
    __MINITA_MOCK_FAILURES__?: Record<string, string>;
    __MINITA_MOCK_PUBLISH_CONFLICT__?: Partial<Pick<JobResponse, 'status' | 'rubric'>>;
    __MINITA_MOCK_CLOSE_CONFLICT__?: boolean;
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

function fixtureJob(jobId: string): JobResponse {
  const fixture = fixtureJobs.find((item) => item.id === jobId);
  if (!fixture) {
    throw new ApiError(404, { code: 'JOB_NOT_FOUND', message: 'Job was not found.' });
  }
  const rubricFixture = fixtureRubrics.find((item) => item.jobId === jobId);
  const rubricId = `mock-rubric-${jobId}`;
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
    screeningQuestions: (rubricFixture?.questions ?? []).map((question, index) => ({
      id: question.id, prompt: question.prompt, isRequired: true, displayOrder: index + 1,
    })),
    // Create a contract-shaped, job-owned mock rubric. Legacy group weights include a
    // screening-response score group that the backend contract does not support.
    rubric: rubricFixture ? {
      id: rubricId,
      versionNumber: 1,
      revision: 1,
      status: rubricFixture.approvalState,
      approvedAt: rubricFixture.approvedAt ? `${rubricFixture.approvedAt}T00:00:00.000Z` : null,
      criteria: [
        { id: `${rubricId}-1`, name: rubricFixture.requiredSkills.join(', ') || 'Required skills', criterionType: 'required_skill', weight: '50', minMonths: null, displayOrder: 1 },
        { id: `${rubricId}-2`, name: rubricFixture.preferredSkills.join(', ') || 'Preferred skills', criterionType: 'preferred_skill', weight: '20', minMonths: null, displayOrder: 2 },
        { id: `${rubricId}-3`, name: rubricFixture.experienceNotes || 'Relevant experience', criterionType: 'experience', weight: '30', minMonths: Number(rubricFixture.minYears) * 12, displayOrder: 3 },
      ],
    } : null,
    draftRubric: null,
    updatedAt: `${fixture.updatedAt}T00:00:00.000Z`,
  };
}

const mockJobsStorageKey = 'minita:mock-jobs:v1';

interface MockJobsState {
  records: JobResponse[];
  assignmentHistory: [string, JobAssignmentHistoryEntry[]][];
  nextId: number;
}

function readMockJobsState(): MockJobsState | null {
  try {
    const stored = window.localStorage.getItem(mockJobsStorageKey);
    return stored ? JSON.parse(stored) : null;
  } catch {
    return null;
  }
}

const storedState = readMockJobsState();
let records = storedState?.records ?? fixtureJobs.map((job) => fixtureJob(job.id));
let assignmentHistory = new Map(storedState?.assignmentHistory);
let nextId = storedState?.nextId ?? 1;

function persistMockJobs() {
  try {
    const state: MockJobsState = { records, assignmentHistory: [...assignmentHistory], nextId };
    window.localStorage.setItem(mockJobsStorageKey, JSON.stringify(state));
  } catch {
    // In-memory mock data remains available when browser storage is unavailable.
  }
}

function saveJob(job: JobResponse) {
  const index = records.findIndex((record) => record.id === job.id);
  if (index === -1) records.unshift(job);
  else records[index] = job;
  persistMockJobs();
}

export function isMockJobAssignedTo(jobId: string, staffId: string) {
  const job = records.find((item) => item.id === jobId);
  return Boolean(job?.assignedManagers.some((manager) => manager.id === staffId));
}

function getRecord(jobId: string) {
  const job = records.find((item) => item.id === jobId);
  if (!job) throw new ApiError(404, { code: 'JOB_NOT_FOUND', message: 'Job was not found.' });
  return job;
}

function updatedCopy(job: JobResponse): JobResponse {
  return structuredClone({ ...job, updatedAt: new Date().toISOString() });
}

function requireDraft(job: JobResponse) {
  if (job.status !== 'Draft') {
    throw new ApiError(409, { code: 'JOB_NOT_DRAFT', message: 'Rubrics can only be changed while the job is Draft.' });
  }
}

function weightCents(value: number | string) {
  const normalized = String(value).trim();
  if (!/^(?:\d+)(?:\.\d{1,2})?$/.test(normalized)) return null;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.round(parsed * 100);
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
    await waitForMockResponse('get');
    return structuredClone(getRecord(jobId));
  },

  async publish(jobId: string): Promise<JobPublishResponse> {
    await waitForMockResponse('publish');
    let current = getRecord(jobId);
    const conflict = window.__MINITA_MOCK_PUBLISH_CONFLICT__;
    if (conflict) {
      delete window.__MINITA_MOCK_PUBLISH_CONFLICT__;
      current = updatedCopy({ ...current, ...conflict });
      saveJob(current);
      if (current.status === 'Draft') {
        throw new ApiError(409, { code: 'CONFLICT', message: 'The job changed while publishing.' });
      }
    }
    if (current.status !== 'Draft') {
      throw new ApiError(409, { code: 'JOB_NOT_DRAFT', message: 'Only Draft jobs can be published.' });
    }
    const criteria = current.rubric?.criteria ?? [];
    const weights = criteria.map((criterion) => weightCents(criterion.weight));
    const validRubric = current.rubric?.status === 'Approved' && criteria.length > 0 &&
      weights.every((weight) => weight !== null) && weights.reduce<number>((total, weight) => total + (weight ?? 0), 0) === 10000;
    if (!current.title.trim() || !current.description.trim() || !validRubric) {
      throw new ApiError(409, {
        code: 'JOB_NOT_READY_TO_PUBLISH',
        message: 'Job requires a title, description, and an Approved rubric with positive weights totaling exactly 100%.',
      });
    }
    const publishedAt = new Date().toISOString();
    const updated = updatedCopy({ ...current, status: 'Published', publishedAt });
    saveJob(updated);
    return { id: updated.id, slug: updated.slug, status: 'Published', publicUrl: `/jobs/${updated.slug}`, publishedAt };
  },

  async close(jobId: string): Promise<JobResponse> {
    await waitForMockResponse('close');
    const { user } = await mockAuthApi.getSession();
    if (user.role !== 'Recruiter') {
      throw new ApiError(403, { code: 'FORBIDDEN', message: 'Only Recruiters can close jobs.' });
    }

    const current = getRecord(jobId);
    if (current.status !== 'Published') {
      throw new ApiError(409, { code: 'CONFLICT', message: 'Only Published jobs can be closed.' });
    }

    const closed = updatedCopy({ ...current, status: 'Closed' });
    saveJob(closed);
    if (window.__MINITA_MOCK_CLOSE_CONFLICT__) {
      // Simulate another request closing this job first.
      delete window.__MINITA_MOCK_CLOSE_CONFLICT__;
      throw new ApiError(409, { code: 'CONFLICT', message: 'The job was already closed by another request.' });
    }
    return structuredClone(closed);
  },

  getPublicJob(slug: string): PublicJobResponse {
    const job = records.find((record) => record.slug === slug);
    if (!job || (job.status !== 'Published' && job.status !== 'Closed')) {
      throw new ApiError(404, { code: 'JOB_NOT_FOUND', message: 'Public job was not found.' });
    }
    return structuredClone({
      id: job.id,
      slug: job.slug,
      title: job.title,
      department: job.department,
      location: job.location,
      employmentType: job.employmentType,
      status: job.status,
      description: job.description,
      screeningQuestions: job.screeningQuestions,
    });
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
      requiredQualifications: input.requiredQualifications?.trim() || null,
      preferredQualifications: input.preferredQualifications?.trim() || null,
      responsibilities: input.responsibilities?.trim() || null,
      status: 'Draft',
      publishedAt: null,
      assignedManagers: [],
      screeningQuestions: (input.screeningQuestions ?? []).map((question, index) => ({
        id: question.id ?? `mock-question-${index + 1}`,
        prompt: question.prompt,
        isRequired: question.isRequired ?? true,
        displayOrder: question.displayOrder ?? index + 1,
      })),
      rubric: null,
      draftRubric: null,
      updatedAt: new Date().toISOString(),
    };
    saveJob(job);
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
      ...(input.requiredQualifications !== undefined ? { requiredQualifications: input.requiredQualifications?.trim() || null } : {}),
      ...(input.preferredQualifications !== undefined ? { preferredQualifications: input.preferredQualifications?.trim() || null } : {}),
      ...(input.responsibilities !== undefined ? { responsibilities: input.responsibilities?.trim() || null } : {}),
      ...(input.screeningQuestions !== undefined && input.screeningQuestions !== null
        ? { screeningQuestions: input.screeningQuestions.map((question, index) => ({
          id: question.id ?? `mock-question-${index + 1}`,
          prompt: question.prompt,
          isRequired: question.isRequired ?? true,
          displayOrder: question.displayOrder ?? index + 1,
        })) }
        : {}),
    });
    saveJob(updated);
    return structuredClone(updated);
  },

  async updateRubric(jobId: string, input: RubricUpdateRequest): Promise<JobResponse> {
    await waitForMockResponse('updateRubric');
    const current = getRecord(jobId);
    requireDraft(current);
    if (input.criteria.length === 0) {
      throw new ApiError(422, { code: 'VALIDATION_ERROR', message: 'Add at least one rubric criterion.', fieldErrors: { criteria: 'Add at least one criterion.' } });
    }
    const invalidIndex = input.criteria.findIndex((criterion) =>
      !criterion.name.trim() || weightCents(criterion.weight) === null ||
      (criterion.criterionType === 'experience' && (!Number.isInteger(criterion.minMonths) || (criterion.minMonths ?? 0) < 1)),
    );
    if (invalidIndex >= 0) {
      throw new ApiError(422, {
        code: 'VALIDATION_ERROR', message: 'Check the highlighted rubric fields.',
        fieldErrors: { [`criteria.${invalidIndex}`]: 'Enter a description, a positive weight and valid experience months.' },
      });
    }
    const rubricId = current.rubric?.id ?? `mock-rubric-${jobId}`;
    const updated = updatedCopy({
      ...current,
      rubric: {
        id: rubricId,
        versionNumber: current.rubric?.versionNumber ?? 1,
        revision: (current.rubric?.revision ?? 0) + 1,
        // Editing an approved Draft rubric resets it to Draft, as the API contract specifies.
        status: 'Draft', approvedAt: null,
        criteria: input.criteria.map((criterion, index) => ({
          id: criterion.id ?? `${rubricId}-criterion-${index + 1}-${nextId++}`,
          name: criterion.name.trim(), criterionType: criterion.criterionType,
          weight: String(criterion.weight).trim(),
          minMonths: criterion.criterionType === 'experience' ? criterion.minMonths ?? null : null,
          aliases: criterion.aliases ?? current.rubric?.criteria.find((saved) => saved.id === criterion.id && saved.name === criterion.name.trim() && saved.criterionType === criterion.criterionType)?.aliases ?? [],
          displayOrder: criterion.displayOrder ?? index + 1,
        })),
      },
    });
    saveJob(updated);
    return structuredClone(updated);
  },

  async approveRubric(jobId: string, input: RubricDraftApproveRequest): Promise<JobResponse> {
    await waitForMockResponse('approveRubric');
    const current = getRecord(jobId);
    requireDraft(current);
    if (current.rubric?.revision !== input.expectedRevision ||
      (input.expectedRubricId && current.rubric?.id !== input.expectedRubricId)) {
      throw new ApiError(409, { code: 'RUBRIC_REVISION_CONFLICT', message: 'This rubric changed after you opened it. Reload the latest version before approving.' });
    }
    if (!current.rubric || current.rubric.criteria.length === 0 ||
      current.rubric.criteria.some((criterion) => weightCents(criterion.weight) === null) ||
      current.rubric.criteria.reduce((total, criterion) => total + (weightCents(criterion.weight) ?? 0), 0) !== 10000) {
      throw new ApiError(422, { code: 'RUBRIC_WEIGHTS_INVALID', message: 'Rubric weights must be positive and total exactly 100%.', fieldErrors: { criteria: 'Weights must total exactly 100%.' } });
    }
    const updated = updatedCopy({
      ...current,
      rubric: { ...current.rubric, status: 'Approved', revision: current.rubric.revision + 1, approvedAt: new Date().toISOString() },
    });
    saveJob(updated);
    return structuredClone(updated);
  },

  async startRubricDraft(jobId: string): Promise<JobResponse> {
    await waitForMockResponse('startRubricDraft');
    const current = getRecord(jobId);
    if (current.status === 'Closed') throw new ApiError(409, { code: 'JOB_CLOSED', message: 'Closed jobs cannot edit their rubric.' });
    if (current.status !== 'Published') throw new ApiError(409, { code: 'JOB_NOT_PUBLISHED', message: 'Rubric drafts are only available for Published jobs.' });
    if (current.draftRubric) return structuredClone(current);
    if (!current.rubric) throw new ApiError(409, { code: 'RUBRIC_NOT_FOUND', message: 'Active rubric not found.' });
    const draftId = `mock-rubric-${jobId}-v${current.rubric.versionNumber + 1}-${nextId++}`;
    const draft: RubricResponse = {
      id: draftId,
      versionNumber: current.rubric.versionNumber + 1,
      revision: 1,
      status: 'Draft',
      approvedAt: null,
      criteria: current.rubric.criteria.map((criterion, index) => ({
        ...structuredClone(criterion),
        id: `${draftId}-criterion-${index + 1}`,
      })),
    };
    const updated = updatedCopy({ ...current, draftRubric: draft });
    saveJob(updated);
    return structuredClone(updated);
  },

  async updateRubricDraft(jobId: string, input: RubricDraftUpdateRequest): Promise<JobResponse> {
    await waitForMockResponse('updateRubricDraft');
    const current = getRecord(jobId);
    if (current.status === 'Closed') throw new ApiError(409, { code: 'JOB_CLOSED', message: 'Closed jobs cannot edit their rubric.' });
    if (!current.draftRubric || current.draftRubric.revision !== input.expectedRevision ||
      (input.expectedRubricId && current.draftRubric.id !== input.expectedRubricId)) {
      throw new ApiError(409, { code: 'RUBRIC_REVISION_CONFLICT', message: 'This rubric draft was modified by another request.' });
    }
    const updated = updatedCopy({
      ...current,
      draftRubric: {
        ...current.draftRubric,
        revision: current.draftRubric.revision + 1,
        criteria: input.criteria.map((criterion, index) => ({
          id: criterion.id ?? `${current.draftRubric!.id}-criterion-${index + 1}-${nextId++}`,
          name: criterion.name.trim(),
          criterionType: criterion.criterionType,
          weight: String(criterion.weight).trim(),
          minMonths: criterion.criterionType === 'experience' ? criterion.minMonths ?? null : null,
          aliases: criterion.aliases ?? [],
          displayOrder: criterion.displayOrder ?? index + 1,
        })),
      },
    });
    saveJob(updated);
    return structuredClone(updated);
  },

  async discardRubricDraft(jobId: string, input: RubricDraftApproveRequest): Promise<JobResponse> {
    await waitForMockResponse('discardRubricDraft');
    const current = getRecord(jobId);
    if (current.status === 'Closed') throw new ApiError(409, { code: 'JOB_CLOSED', message: 'Closed jobs cannot edit their rubric.' });
    if (!current.draftRubric) {
      throw new ApiError(409, {
        code: 'RUBRIC_REVISION_CONFLICT',
        message: 'No edit draft exists for this job.',
      });
    }
    if (current.draftRubric.revision !== input.expectedRevision ||
      (input.expectedRubricId && current.draftRubric.id !== input.expectedRubricId)) {
      throw new ApiError(409, { code: 'RUBRIC_REVISION_CONFLICT', message: 'This rubric draft was modified by another request.' });
    }
    const updated = updatedCopy({ ...current, draftRubric: null });
    saveJob(updated);
    return structuredClone(updated);
  },

  async approveRubricDraft(jobId: string, input: RubricDraftApproveRequest): Promise<JobResponse> {
    await waitForMockResponse('approveRubricDraft');
    const current = getRecord(jobId);
    if (current.status === 'Closed') throw new ApiError(409, { code: 'JOB_CLOSED', message: 'Closed jobs cannot edit their rubric.' });
    if (!current.draftRubric || current.draftRubric.revision !== input.expectedRevision ||
      (input.expectedRubricId && current.draftRubric.id !== input.expectedRubricId)) {
      throw new ApiError(409, { code: 'RUBRIC_REVISION_CONFLICT', message: 'This rubric draft was modified by another request.' });
    }
    if (current.draftRubric.criteria.length === 0 ||
      current.draftRubric.criteria.some((criterion) => weightCents(criterion.weight) === null) ||
      current.draftRubric.criteria.reduce((total, criterion) => total + (weightCents(criterion.weight) ?? 0), 0) !== 10000) {
      throw new ApiError(422, { code: 'RUBRIC_WEIGHT_SUM_INVALID', message: 'Criterion weights must sum to exactly 100.00.', fieldErrors: { criteria: 'Weights must total exactly 100%.' } });
    }
    const updated = updatedCopy({
      ...current,
      rubric: { ...current.draftRubric, status: 'Approved', revision: current.draftRubric.revision + 1, approvedAt: new Date().toISOString() },
      draftRubric: null,
      rubricHistory: [
        ...(current.rubric?.status === 'Approved' ? [current.rubric] : []),
        ...(current.rubricHistory ?? []),
      ],
    });
    saveJob(updated);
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
      const { user } = await mockAuthApi.getSession();
      const historyEntry: JobAssignmentHistoryEntry = {
        id: nextId++,
        changedAt: new Date().toISOString(),
        changedBy: { id: user.id, name: user.name },
        previousManagers: structuredClone(current.assignedManagers),
        assignedManagers: structuredClone(nextManagers),
      };
      assignmentHistory = new Map(assignmentHistory);
      assignmentHistory.set(jobId, [...(assignmentHistory.get(jobId) ?? []), historyEntry]);
    }
    const updated = updatedCopy({ ...current, assignedManagers: nextManagers });
    saveJob(updated);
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
    persistMockJobs();
  },
};
