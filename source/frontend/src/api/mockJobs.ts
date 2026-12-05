import { ApiError } from './client';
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
  RubricUpdateRequest,
  RubricResponse,
} from './types';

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
      id: `mock-question-${jobId}-${index + 1}`, prompt: question.prompt, isRequired: true, displayOrder: index + 1,
    })),
    // Create a contract-shaped, job-owned mock rubric. Legacy group weights include a
    // screening-response score group that the backend contract does not support.
    rubric: rubricFixture ? {
      id: rubricId,
      status: rubricFixture.approvalState,
      approvedAt: rubricFixture.approvedAt ? `${rubricFixture.approvedAt}T00:00:00.000Z` : null,
      criteria: [
        { id: `${rubricId}-1`, name: rubricFixture.requiredSkills.join(', ') || 'Required skills', criterionType: 'required_skill', weight: '50', minMonths: null, displayOrder: 1 },
        { id: `${rubricId}-2`, name: rubricFixture.preferredSkills.join(', ') || 'Preferred skills', criterionType: 'preferred_skill', weight: '20', minMonths: null, displayOrder: 2 },
        { id: `${rubricId}-3`, name: rubricFixture.experienceNotes || 'Relevant experience', criterionType: 'experience', weight: '30', minMonths: Number(rubricFixture.minYears) * 12, displayOrder: 3 },
      ],
    } : null,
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

export const mockJobsApi = {
  async list(): Promise<JobResponse[]> {
    return structuredClone(records);
  },

  async get(jobId: string): Promise<JobResponse> {
    return structuredClone(getRecord(jobId));
  },

  async publish(jobId: string): Promise<JobPublishResponse> {
    const current = getRecord(jobId);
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
    records = records.map((job) => job.id === jobId ? updated : job);
    return { id: updated.id, slug: updated.slug, status: 'Published', publicUrl: `/jobs/${updated.slug}`, publishedAt };
  },

  async getPublicJob(slug: string): Promise<PublicJobResponse> {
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
    const id = `mock-job-${nextId++}`;
    const slug = (input.slug ?? input.title).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const job: JobResponse = {
      id,
      slug: slug || id,
      title: input.title.trim(),
      department: input.department?.trim() || 'Engineering',
      location: input.location?.trim() || 'Ho Chi Minh City',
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
      rubric: null,
      updatedAt: new Date().toISOString(),
    };
    records = [job, ...records];
    return structuredClone(job);
  },

  async update(jobId: string, input: JobUpdateRequest): Promise<JobResponse> {
    const current = getRecord(jobId);
    const updated = updatedCopy({
      ...current,
      ...(input.title !== undefined && input.title !== null ? { title: input.title.trim() } : {}),
      ...(input.department !== undefined && input.department !== null ? { department: input.department.trim() } : {}),
      ...(input.location !== undefined && input.location !== null ? { location: input.location.trim() } : {}),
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

  async updateRubric(jobId: string, input: RubricUpdateRequest): Promise<JobResponse> {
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
        // Editing an approved Draft rubric resets it to Draft, as the API contract specifies.
        status: 'Draft', approvedAt: null,
        criteria: input.criteria.map((criterion, index) => ({
          id: criterion.id ?? `${rubricId}-criterion-${index + 1}-${nextId++}`,
          name: criterion.name.trim(), criterionType: criterion.criterionType,
          weight: String(criterion.weight).trim(),
          minMonths: criterion.criterionType === 'experience' ? criterion.minMonths ?? null : null,
          displayOrder: criterion.displayOrder ?? index + 1,
        })),
      },
    });
    records = records.map((job) => job.id === jobId ? updated : job);
    return structuredClone(updated);
  },

  async approveRubric(jobId: string): Promise<JobResponse> {
    const current = getRecord(jobId);
    requireDraft(current);
    if (!current.rubric || current.rubric.criteria.length === 0 ||
      current.rubric.criteria.some((criterion) => weightCents(criterion.weight) === null) ||
      current.rubric.criteria.reduce((total, criterion) => total + (weightCents(criterion.weight) ?? 0), 0) !== 10000) {
      throw new ApiError(422, { code: 'RUBRIC_WEIGHTS_INVALID', message: 'Rubric weights must be positive and total exactly 100%.', fieldErrors: { criteria: 'Weights must total exactly 100%.' } });
    }
    const updated = updatedCopy({
      ...current,
      rubric: { ...current.rubric, status: 'Approved', approvedAt: new Date().toISOString() },
    });
    records = records.map((job) => job.id === jobId ? updated : job);
    return structuredClone(updated);
  },

  async setAssignments(jobId: string, input: JobAssignmentsRequest): Promise<JobResponse> {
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
