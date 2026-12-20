import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormGroup from '@mui/material/FormGroup';
import MenuItem from '@mui/material/MenuItem';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import AddIcon from '@mui/icons-material/Add';
import WorkOutlineIcon from '@mui/icons-material/WorkOutline';
import { ApiError } from '../../api/client';
import { jobsApi } from '../../api/jobs';
import type { AssignedManagerResponse, JobAssignmentHistoryEntry, JobPublishResponse, JobResponse } from '../../api/types';
import { useAuth } from '../../auth/AuthProvider';
import { Callout } from '../../components/Callout';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState } from '../../components/EmptyState';
import { Field } from '../../components/FormField';
import { HrShell } from '../../components/AppShell';
import { PageHeader, Section } from '../../components/PageHeader';
import { Surface } from '../../components/Surface';
import { JobStatusBadge } from '../../components/StatusBadge';
import { useScreenNavigate, useScreenSearchParams } from '../../routing';
import { formatDate, formatShortDate } from '../../data/store';
import { tokens } from '../../theme';

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'The request could not be completed. Try again.';
}

function shortDate(value?: string) {
  return value ? formatShortDate(value) : 'Not provided by the jobs API';
}

function jobDetailDate(job: JobResponse) {
  return job.updatedAt ? formatDate(job.updatedAt) : 'Not provided by the jobs API';
}

function publicationWeightCents(value: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const weight = Number(value);
  return Number.isFinite(weight) && weight > 0 ? Math.round(weight * 100) : null;
}

function publishReadinessMessage(job: JobResponse) {
  if (!job.title.trim() || !job.description.trim()) return 'Add a job title and description before publishing.';
  if (!job.rubric || job.rubric.criteria.length === 0) return 'Create a rubric with at least one criterion before publishing.';
  const weights = job.rubric.criteria.map((criterion) => publicationWeightCents(criterion.weight));
  if (weights.some((weight) => weight === null) || weights.reduce<number>((total, weight) => total + (weight ?? 0), 0) !== 10000) {
    return 'Rubric weights must all be positive and total exactly 100% before publishing.';
  }
  if (job.rubric.status !== 'Approved') return 'Approve the rubric before publishing this job.';
  return null;
}

function appPublicPath(publish: JobPublishResponse) {
  try {
    const apiPath = new URL(publish.publicUrl, window.location.origin).pathname;
    if (apiPath === `/jobs/${publish.slug}` || apiPath === `/public/jobs/${publish.slug}`) {
      return `/public/jobs/${encodeURIComponent(publish.slug)}`;
    }
  } catch {
    return null;
  }
  return null;
}

export function ProductJobList() {
  const [jobs, setJobs] = useState<JobResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [departmentFilter, setDepartmentFilter] = useState('all');

  useEffect(() => {
    let active = true;
    jobsApi.list().then((result) => {
      if (active) setJobs(result);
    }).catch((cause: unknown) => {
      if (active) setError(errorMessage(cause));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  const departments = useMemo(() => [...new Set(jobs.map((job) => job.department))].sort(), [jobs]);
  const filtered = jobs.filter((job) =>
    (statusFilter === 'all' || job.status === statusFilter) &&
    (departmentFilter === 'all' || job.department === departmentFilter),
  );

  return (
    <HrShell breadcrumb="Job postings">
      <PageHeader
        title="Job postings"
        description="Review job status, assigned Hiring Managers and recent updates."
        actions={<Button variant="contained" startIcon={<AddIcon />} component={RouterLink} to="/jobs/new">Create job posting</Button>}
      />

      {error ? <div style={{ marginBottom: 20 }}><Callout variant="error" role="alert" title="Could not load job postings">{error}</Callout></div> : null}

      <Box sx={{ background: tokens.surface, border: `1px solid ${tokens.border}`, borderRadius: '10px', padding: '16px 20px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: '220px 220px 1fr', gap: 16, alignItems: 'end' }}>
          <Field id="product-job-filter-status" select label="Status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
            <MenuItem value="all">All statuses</MenuItem>
            <MenuItem value="Draft">Draft</MenuItem>
            <MenuItem value="Published">Published</MenuItem>
            <MenuItem value="Closed">Closed</MenuItem>
          </Field>
          <Field id="product-job-filter-department" select label="Department" value={departmentFilter} onChange={(event) => setDepartmentFilter(event.target.value)}>
            <MenuItem value="all">All departments</MenuItem>
            {departments.map((department) => <MenuItem key={department} value={department}>{department}</MenuItem>)}
          </Field>
          <p aria-live="polite" style={{ margin: '0 0 10px', fontSize: 13, color: tokens.textSecondary }}>
            Showing <strong className="tabular">{loading ? '—' : filtered.length}</strong> of <strong className="tabular">{loading ? '—' : jobs.length}</strong> postings
          </p>
        </div>
      </Box>

      {loading ? <p role="status" style={{ marginTop: 24, color: tokens.textSecondary }}>Loading job postings…</p> : null}

      {!loading && !error && jobs.length === 0 ? (
        <div style={{ marginTop: 24 }}>
          <EmptyState
            icon={WorkOutlineIcon}
            title="No job postings yet"
            description="Create a job posting and save it as a draft."
            action={<Button variant="contained" startIcon={<AddIcon />} component={RouterLink} to="/jobs/new">Create job posting</Button>}
          />
        </div>
      ) : null}

      {!loading && !error && jobs.length > 0 && filtered.length === 0 ? (
        <div style={{ marginTop: 24 }}>
          <EmptyState
            icon={WorkOutlineIcon}
            title="No job postings match these filters"
            description="Change the filters to see more job postings."
            action={<Button variant="outlined" onClick={() => { setStatusFilter('all'); setDepartmentFilter('all'); }}>Clear filters</Button>}
          />
        </div>
      ) : null}

      {!loading && !error && filtered.length > 0 ? (
        <TableContainer sx={{ marginTop: '24px', background: tokens.surface, border: `1px solid ${tokens.border}`, borderRadius: '10px' }}>
          <Table aria-label="Job postings">
            <TableHead><TableRow>
              <TableCell>Job</TableCell><TableCell sx={{ width: 130 }}>Status</TableCell>
              <TableCell sx={{ width: 200 }}>Hiring Manager</TableCell><TableCell sx={{ width: 130 }}>Updated</TableCell>
              <TableCell align="right" sx={{ width: 90 }}>Action</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {filtered.map((job) => (
                <TableRow key={job.id} hover>
                  <TableCell><div style={{ fontWeight: 500 }}>{job.title}</div><div style={{ fontSize: 13, color: tokens.textMuted }}>{job.department} · {job.location}</div></TableCell>
                  <TableCell><JobStatusBadge status={job.status} /></TableCell>
                  <TableCell>{job.assignedManagers.length ? job.assignedManagers.map((manager) => manager.name).join(', ') : 'Unassigned'}</TableCell>
                  <TableCell className="tabular">{shortDate(job.updatedAt)}</TableCell>
                  <TableCell align="right"><RouterLink to={`/jobs/${encodeURIComponent(job.id)}`} style={{ fontSize: 14, fontWeight: 500 }} aria-label={`Open ${job.title}`}>Open</RouterLink></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      ) : null}
    </HrShell>
  );
}

interface JobFormValues {
  title: string;
  department: string;
  location: string;
  employmentType: string;
  description: string;
  requiredQualifications: string;
  preferredQualifications: string;
  responsibilities: string;
}

const emptyForm: JobFormValues = {
  title: '',
  department: 'Engineering',
  location: '',
  employmentType: 'Full-time',
  description: '',
  requiredQualifications: '',
  preferredQualifications: '',
  responsibilities: '',
};
const departments = ['Design', 'Engineering', 'Marketing', 'Operations', 'Sales'];
const employmentTypes = ['Full-time', 'Part-time', 'Contract', 'Internship'];

export function ProductJobForm() {
  const location = useLocation();
  const [searchParams] = useScreenSearchParams();
  const navigate = useScreenNavigate();
  const { csrfToken } = useAuth();
  const isNew = location.pathname === '/jobs/new' || searchParams.get('state') === 'new';
  const jobId = isNew ? null : searchParams.get('job');
  const [job, setJob] = useState<JobResponse | null>(null);
  const [form, setForm] = useState<JobFormValues>(emptyForm);
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const saveLock = useRef(false);

  useEffect(() => {
    if (isNew) return;
    let active = true;
    if (!jobId) {
      setError('A job ID is required to edit a posting.');
      setLoading(false);
      return;
    }
    jobsApi.get(jobId).then((result) => {
      if (!active) return;
      setJob(result);
      setForm({
        title: result.title,
        department: result.department,
        location: result.location,
        employmentType: result.employmentType,
        description: result.description,
        requiredQualifications: result.requiredQualifications ?? '',
        preferredQualifications: result.preferredQualifications ?? '',
        responsibilities: result.responsibilities ?? '',
      });
    }).catch((cause: unknown) => {
      if (active) setError(errorMessage(cause));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [isNew, jobId]);

  const titleError = attempted && !form.title.trim() ? 'Enter a job title.' : undefined;
  const locationError = attempted && !form.location.trim() ? 'Enter a job location.' : undefined;
  const descriptionError = attempted && !form.description.trim() ? 'Enter a job description.' : undefined;
  const apiError = error && !fieldErrors.title && !fieldErrors.location && !fieldErrors.description ? error : null;

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saveLock.current) return;
    setAttempted(true);
    setNotice(null);
    setError(null);
    const nextFieldErrors: Record<string, string> = {};
    if (!form.title.trim()) nextFieldErrors.title = 'Enter a job title.';
    if (!form.location.trim()) nextFieldErrors.location = 'Enter a job location.';
    if (!form.description.trim()) nextFieldErrors.description = 'Enter a job description.';
    setFieldErrors(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length > 0) return;
    if (!csrfToken) {
      setError('Your session is missing its CSRF token. Sign in again before saving.');
      return;
    }

    saveLock.current = true;
    setSaving(true);
    const body = {
      title: form.title.trim(),
      department: form.department.trim(),
      location: form.location.trim(),
      employmentType: form.employmentType.trim(),
      description: form.description.trim(),
      requiredQualifications: form.requiredQualifications.trim() || null,
      preferredQualifications: form.preferredQualifications.trim() || null,
      responsibilities: form.responsibilities.trim() || null,
    };
    try {
      if (isNew) {
        const created = await jobsApi.create(body, csrfToken);
        navigate(`/jobs/${encodeURIComponent(created.id)}`);
      } else if (jobId) {
        const updated = await jobsApi.update(jobId, body, csrfToken);
        setJob(updated);
        setForm({
          title: updated.title,
          department: updated.department,
          location: updated.location,
          employmentType: updated.employmentType,
          description: updated.description,
          requiredQualifications: updated.requiredQualifications ?? '',
          preferredQualifications: updated.preferredQualifications ?? '',
          responsibilities: updated.responsibilities ?? '',
        });
        setNotice('Job details saved. The job status and rubric were not changed.');
      }
    } catch (cause) {
      setError(errorMessage(cause));
      setFieldErrors(cause instanceof ApiError ? cause.fieldErrors : {});
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  };

  if (loading) return <HrShell breadcrumb="Job postings"><p role="status">Loading job details…</p></HrShell>;
  if (!isNew && !job) {
    return <HrShell breadcrumb="Job postings"><Callout variant="error" role="alert" title="Could not load job details">{error ?? 'The requested job is unavailable.'}</Callout></HrShell>;
  }

  return (
    <HrShell breadcrumb={<span><RouterLink to="/jobs">Job postings</RouterLink> / {isNew ? 'New posting' : job?.title}</span>}>
      <PageHeader title={isNew ? 'Create job posting' : 'Edit job posting'} description="Save job details without changing the job lifecycle or evaluation rubric." />
      {apiError ? <div style={{ maxWidth: 800, marginBottom: 20 }}><Callout variant="error" role="alert" title="Could not save job details">{apiError}</Callout></div> : null}
      {notice ? <div style={{ maxWidth: 800, marginBottom: 20 }}><Callout variant="success" role="status">{notice}</Callout></div> : null}
      {job ? <p style={{ marginTop: -12, marginBottom: 20, color: tokens.textSecondary }}>Current status: <JobStatusBadge status={job.status} /></p> : null}
      <Box component="form" noValidate onSubmit={(event) => void save(event)} sx={{ maxWidth: 800 }} aria-busy={saving}>
        <Section title="Job details" description="Required fields cannot be empty or whitespace only." id="job-details">
          <div style={{ display: 'grid', gap: 16 }}>
            <Field id="job-title" label="Job title" required value={form.title} disabled={saving} onChange={(event) => setForm({ ...form, title: event.target.value })} error={Boolean(titleError || fieldErrors.title)} helperText={titleError ?? fieldErrors.title ?? 'For example: Software Engineer (Frontend).'} />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <Field id="job-department" select label="Department" value={form.department} disabled={saving} onChange={(event) => setForm({ ...form, department: event.target.value })}>
                {departments.map((department) => <MenuItem key={department} value={department}>{department}</MenuItem>)}
              </Field>
              <Field id="job-employment-type" select label="Employment type" value={form.employmentType} disabled={saving} onChange={(event) => setForm({ ...form, employmentType: event.target.value })}>
                {employmentTypes.map((type) => <MenuItem key={type} value={type}>{type}</MenuItem>)}
              </Field>
            </div>
            <Field id="job-location" label="Location" required value={form.location} disabled={saving} onChange={(event) => setForm({ ...form, location: event.target.value })} error={Boolean(locationError || fieldErrors.location)} helperText={locationError ?? fieldErrors.location} />
          </div>
        </Section>
        <Section title="Job description" description="Full public posting content (company overview, role details, benefits, how to apply)." id="job-description">
          <Field id="job-description-input" label="Job description" required multiline minRows={8} value={form.description} disabled={saving} onChange={(event) => setForm({ ...form, description: event.target.value })} error={Boolean(descriptionError || fieldErrors.description)} helperText={descriptionError ?? fieldErrors.description} />
        </Section>
        <Section
          title="Scoring requirements (for AI rubric)"
          description="Optional structured sections sent to the AI rubric assistant so company overview, benefits, and application instructions never distort scoring criteria."
          id="job-scoring-requirements"
        >
          <div style={{ display: 'grid', gap: 16 }}>
            <Field
              id="job-required-qualifications"
              label="Required qualifications"
              multiline
              minRows={4}
              value={form.requiredQualifications}
              disabled={saving}
              onChange={(event) => setForm({ ...form, requiredQualifications: event.target.value })}
              error={Boolean(fieldErrors.requiredQualifications)}
              helperText={fieldErrors.requiredQualifications ?? 'Must-have skills and explicit duration requirements.'}
            />
            <Field
              id="job-preferred-qualifications"
              label="Preferred qualifications"
              multiline
              minRows={3}
              value={form.preferredQualifications}
              disabled={saving}
              onChange={(event) => setForm({ ...form, preferredQualifications: event.target.value })}
              error={Boolean(fieldErrors.preferredQualifications)}
              helperText={fieldErrors.preferredQualifications ?? 'Nice-to-have skills or bonus qualifications.'}
            />
            <Field
              id="job-responsibilities"
              label="Responsibilities (context only)"
              multiline
              minRows={3}
              value={form.responsibilities}
              disabled={saving}
              onChange={(event) => setForm({ ...form, responsibilities: event.target.value })}
              error={Boolean(fieldErrors.responsibilities)}
              helperText={fieldErrors.responsibilities ?? 'Used only to interpret requirements, not to invent standalone mandatory criteria.'}
            />
          </div>
        </Section>
        {error && !apiError ? <Alert severity="error" role="alert" sx={{ mb: 2 }}>{error}</Alert> : null}
        <div style={{ display: 'flex', gap: 10, marginTop: 24 }}>
          <Button type="submit" variant="contained" disabled={saving}>{saving ? 'Saving…' : isNew ? 'Save as draft' : 'Save changes'}</Button>
          <Button component={RouterLink} to={job ? `/jobs/${encodeURIComponent(job.id)}` : '/jobs'} disabled={saving}>Cancel</Button>
        </div>
      </Box>
    </HrShell>
  );
}

export function ProductJobDetail() {
  const [searchParams] = useScreenSearchParams();
  const jobId = searchParams.get('job');
  const { csrfToken } = useAuth();
  const [job, setJob] = useState<JobResponse | null>(null);
  const [managerOptions, setManagerOptions] = useState<AssignedManagerResponse[]>([]);
  const [assignmentHistory, setAssignmentHistory] = useState<JobAssignmentHistoryEntry[]>([]);
  const [selectedManagers, setSelectedManagers] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [managerOptionsError, setManagerOptionsError] = useState<string | null>(null);
  const [assignmentHistoryError, setAssignmentHistoryError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savingAssignments, setSavingAssignments] = useState(false);
  const [assignmentFieldError, setAssignmentFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const assignmentSaveLock = useRef(false);
  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const publishingRef = useRef(false);
  const [publishBlocker, setPublishBlocker] = useState<string | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [publishRefreshFailed, setPublishRefreshFailed] = useState(false);
  const [publishResult, setPublishResult] = useState<JobPublishResponse | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [closeDialogOpen, setCloseDialogOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closeRefreshFailed, setCloseRefreshFailed] = useState(false);

  useEffect(() => {
    let active = true;
    if (!jobId) {
      setError('A job ID is required to view this posting.');
      setLoading(false);
      return;
    }
    Promise.allSettled([
      jobsApi.get(jobId),
      jobsApi.listHiringManagers(),
      jobsApi.listAssignmentHistory(jobId),
    ]).then(([jobResult, managerResult, historyResult]) => {
      if (!active) return;
      if (jobResult.status === 'fulfilled') {
        setJob(jobResult.value);
        setPublishRefreshFailed(false);
        setSelectedManagers(jobResult.value.assignedManagers.map((manager) => manager.id));
      } else {
        setError(errorMessage(jobResult.reason));
      }
      if (managerResult.status === 'fulfilled') setManagerOptions(managerResult.value);
      else setManagerOptionsError(errorMessage(managerResult.reason));
      if (historyResult.status === 'fulfilled') setAssignmentHistory(historyResult.value);
      else setAssignmentHistoryError(errorMessage(historyResult.reason));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [jobId]);

  const assignedIds = job?.assignedManagers.map((manager) => manager.id).sort().join('|') ?? '';
  const selectedIds = [...selectedManagers].sort().join('|');
  const saveAssignments = async () => {
    if (assignmentSaveLock.current || closingRef.current) return;
    if (!job || !csrfToken) {
      setError(job ? 'Your session is missing its CSRF token. Sign in again before saving.' : 'Job details are unavailable.');
      return;
    }
    assignmentSaveLock.current = true;
    setSavingAssignments(true);
    setError(null);
    setAssignmentFieldError(null);
    setNotice(null);
    try {
      const updated = await jobsApi.setAssignments(job.id, { hiringManagerIds: selectedManagers }, csrfToken);
      setJob(updated);
      setSelectedManagers(updated.assignedManagers.map((manager) => manager.id));
      setNotice('Hiring Manager assignment saved. Job status and rubric remain unchanged.');
      try {
        setAssignmentHistory(await jobsApi.listAssignmentHistory(job.id));
        setAssignmentHistoryError(null);
      } catch (historyCause) {
        setAssignmentHistoryError(errorMessage(historyCause));
      }
    } catch (cause) {
      setError(errorMessage(cause));
      if (cause instanceof ApiError) setAssignmentFieldError(cause.fieldErrors.hiringManagerIds ?? null);
    } finally {
      assignmentSaveLock.current = false;
      setSavingAssignments(false);
    }
  };

  const canRequestPublish = job?.status === 'Draft' && job.id === jobId && !publishRefreshFailed;
  const readinessBlocker = job?.status === 'Draft' ? publishReadinessMessage(job) : null;
  const canConfirmPublish = canRequestPublish && !readinessBlocker;
  const visiblePublishBlocker = publishBlocker ?? readinessBlocker;

  const requestPublish = () => {
    if (!canConfirmPublish || publishingRef.current) return;
    setPublishError(null);
    setPublishBlocker(null);
    setPublishDialogOpen(true);
  };

  const confirmPublish = async () => {
    if (!job || !canConfirmPublish || publishingRef.current) return;
    if (!csrfToken) {
      setPublishError('Your session is missing its CSRF token. Sign in again before publishing.');
      return;
    }
    publishingRef.current = true;
    setPublishing(true);
    setPublishError(null);
    setPublishBlocker(null);
    setCopyFeedback(null);
    try {
      const result = await jobsApi.publish(job.id, csrfToken);
      if (result.status !== 'Published') throw new ApiError(502, { code: 'INVALID_PUBLISH_RESPONSE', message: 'The API did not confirm that the job was published.' });
      setPublishResult(result);
      setJob((current) => current ? { ...current, status: result.status, publishedAt: result.publishedAt } : current);
      setPublishDialogOpen(false);
      const publicPath = appPublicPath(result);
      setNotice(publicPath
        ? 'Job published. The public job page is ready.'
        : 'Job published, but the API returned a public URL that does not match the product route. Contact the API owner.');
    } catch (cause) {
      const message = errorMessage(cause);
      if (cause instanceof ApiError && cause.status === 409) {
        try {
          const current = await jobsApi.get(job.id);
          const blocker = current.status === 'Draft' ? publishReadinessMessage(current) : null;
          setJob(current);
          setPublishBlocker(blocker);
          if (current.status !== 'Draft') setPublishDialogOpen(false);
        } catch {
          setPublishRefreshFailed(true);
          setPublishError(`${message} Could not refresh the job. Reload this page to check its current status before trying again.`);
          return;
        }
      }
      setPublishError(message);
    } finally {
      publishingRef.current = false;
      setPublishing(false);
    }
  };

  const canRequestClose = Boolean(csrfToken) && job?.status === 'Published' && job.id === jobId &&
    !closeRefreshFailed && !savingAssignments;

  const confirmClose = async () => {
    if (!job || !csrfToken || !canRequestClose || closingRef.current || assignmentSaveLock.current) return;
    closingRef.current = true;
    setClosing(true);
    setCloseError(null);
    setNotice(null);
    try {
      const closed = await jobsApi.close(job.id, csrfToken);
      setJob(closed);
      setCloseDialogOpen(false);
      setNotice('Job closed. The public job page no longer accepts applications.');
    } catch (cause) {
      const message = errorMessage(cause);
      if (cause instanceof ApiError && cause.status === 409) {
        try {
          const current = await jobsApi.get(job.id);
          setJob(current);
          if (current.status !== 'Published') setCloseDialogOpen(false);
        } catch {
          setCloseRefreshFailed(true);
          setCloseError(`${message} Could not refresh the job. Reopen it from Job postings to check its current status.`);
          return;
        }
      }
      setCloseError(message);
    } finally {
      closingRef.current = false;
      setClosing(false);
    }
  };

  const copyPublicLink = async (path: string) => {
    setCopyFeedback(null);
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).toString());
      setCopyFeedback('Public link copied.');
    } catch {
      setCopyFeedback('Could not copy the public link. Copy the URL from the link field.');
    }
  };

  if (loading) return <HrShell breadcrumb="Job postings"><p role="status">Loading job details…</p></HrShell>;
  if (error && !job) return <HrShell breadcrumb="Job postings"><Callout variant="error" role="alert" title="Could not load job details">{error}</Callout></HrShell>;
  if (!job) return <HrShell breadcrumb="Job postings"><Callout variant="error" role="alert" title="Job details unavailable">The job response was empty.</Callout></HrShell>;

  const eligibleIds = new Set(managerOptions.map((manager) => manager.id));
  const unavailableManagers = job.assignedManagers.filter((manager) => !eligibleIds.has(manager.id));
  const assignmentChoices = [...managerOptions, ...unavailableManagers];
  const canEditAssignments = !managerOptionsError && assignmentChoices.length > 0;
  const hasRubric = Boolean(job.rubric);
  const editPath = `/jobs/${encodeURIComponent(job.id)}/edit`;
  const publicPath = publishResult ? appPublicPath(publishResult) : job.status !== 'Draft' ? `/public/jobs/${encodeURIComponent(job.slug)}` : null;

  return (
    <HrShell breadcrumb={<span><RouterLink to="/jobs">Job postings</RouterLink> / {job.title}</span>}>
      <PageHeader title={job.title} description={`${job.department} · ${job.location} · ${job.employmentType}`} actions={<Button variant="outlined" component={RouterLink} to={editPath}>Edit job details</Button>} />
      {error ? <div style={{ marginBottom: 20 }}><Callout variant="error" role="alert" title="Could not save Hiring Manager assignments">{error}</Callout></div> : null}
      {notice ? <div style={{ marginBottom: 20 }}><Callout variant="success" role="status">{notice}</Callout></div> : null}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(300px, 0.8fr)', gap: 20, alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 20 }}>
          <Section title="Job details" id="job-detail-summary">
            <Surface>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}><JobStatusBadge status={job.status} /><span style={{ color: tokens.textSecondary, fontSize: 13 }}>Last updated: {jobDetailDate(job)}</span></div>
              <h2 style={{ margin: '0 0 8px', fontSize: 17, fontWeight: 600 }}>Job description</h2>
              <p style={{ whiteSpace: 'pre-wrap', margin: 0, lineHeight: 1.7, color: tokens.textSecondary }}>{job.description}</p>
              {(job.requiredQualifications || job.preferredQualifications || job.responsibilities) ? (
                <div style={{ marginTop: 20, paddingTop: 16, borderTop: `1px solid ${tokens.border}`, display: 'grid', gap: 12 }}>
                  <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Structured scoring requirements</h3>
                  {job.requiredQualifications ? (
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>Required qualifications</div>
                      <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0', fontSize: 13.5, lineHeight: 1.6, color: tokens.textSecondary }}>{job.requiredQualifications}</p>
                    </div>
                  ) : null}
                  {job.preferredQualifications ? (
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>Preferred qualifications</div>
                      <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0', fontSize: 13.5, lineHeight: 1.6, color: tokens.textSecondary }}>{job.preferredQualifications}</p>
                    </div>
                  ) : null}
                  {job.responsibilities ? (
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>Responsibilities (context only)</div>
                      <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0', fontSize: 13.5, lineHeight: 1.6, color: tokens.textSecondary }}>{job.responsibilities}</p>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {job.status === 'Draft' ? <Button sx={{ mt: 2 }} variant="contained" onClick={requestPublish} disabled={publishing || !canConfirmPublish}>
                {publishing ? 'Publishing…' : 'Publish job'}
              </Button> : null}
              {job.status === 'Published' ? (
                <Box sx={{ mt: 2 }}>
                  <Button
                    color="error"
                    variant="outlined"
                    disabled={!canRequestClose || closing}
                    onClick={() => {
                      setCloseError(null);
                      setCloseDialogOpen(true);
                    }}
                  >
                    Close job
                  </Button>
                </Box>
              ) : null}
              {!closeDialogOpen && closeError ? (
                <Box sx={{ mt: 2 }}><Callout variant="error" role="alert" title="Could not close job">{closeError}</Callout></Box>
              ) : null}
              {!publishDialogOpen && visiblePublishBlocker ? (
                <div style={{ marginTop: 16 }}>
                  <Callout variant="warning" role="alert" title="Job is not ready to publish">{visiblePublishBlocker}</Callout>
                  <Button sx={{ mt: 1 }} size="small" component={RouterLink} to={visiblePublishBlocker.startsWith('Add a job title') ? editPath : `/jobs/${encodeURIComponent(job.id)}/rubric`}>
                    {visiblePublishBlocker.startsWith('Add a job title') ? 'Edit job details' : 'Review rubric'}
                  </Button>
                </div>
              ) : null}
              {!publishDialogOpen && publishError ? <div style={{ marginTop: 16 }}><Callout variant="error" role="alert" title="Could not publish job">{publishError}</Callout></div> : null}
              {publicPath ? (
                <div style={{ marginTop: 20, paddingTop: 16, borderTop: `1px solid ${tokens.border}` }}>
                  <h3 style={{ margin: '0 0 8px', fontSize: 14, fontWeight: 600 }}>Public job link</h3>
                  <p style={{ margin: '0 0 12px', overflowWrap: 'anywhere', fontSize: 13, color: tokens.textSecondary }}>
                    <RouterLink to={publicPath}>{new URL(publicPath, window.location.origin).toString()}</RouterLink>
                  </p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <Button size="small" variant="outlined" onClick={() => void copyPublicLink(publicPath)}>Copy public link</Button>
                    <Button size="small" variant="text" component={RouterLink} to={publicPath}>Open public page</Button>
                  </div>
                  {copyFeedback ? <p role="status" aria-live="polite" style={{ margin: '8px 0 0', fontSize: 13, color: copyFeedback.startsWith('Could not') ? tokens.danger : tokens.success }}>{copyFeedback}</p> : null}
                </div>
              ) : null}
            </Surface>
          </Section>

          <Section title="Evaluation rubric" id="job-rubric-summary">
            <Surface>
              {hasRubric ? (
                <>
                  <div style={{ fontSize: 14.5, fontWeight: 500 }}>
                    {job.rubric?.status} · v{job.rubric?.versionNumber ?? 1}
                    {job.draftRubric ? ` (Draft v${job.draftRubric.versionNumber} in progress)` : ''}
                  </div>
                  <div style={{ fontSize: 13, color: tokens.textMuted, marginTop: 4 }}>
                    {job.rubric?.criteria.length ?? 0} criteria{job.rubric?.approvedAt ? ` · Approved ${formatDate(job.rubric.approvedAt)}` : ''}
                  </div>
                  <Button sx={{ mt: 1.5 }} size="small" variant="outlined" component={RouterLink} to={`/jobs/${encodeURIComponent(job.id)}/rubric`}>
                    {job.status === 'Draft'
                      ? 'Edit rubric'
                      : job.status === 'Published'
                        ? job.draftRubric ? `Continue editing draft v${job.draftRubric.versionNumber}` : 'Edit rubric'
                        : 'View rubric'}
                  </Button>
                  {job.status === 'Published' ? (
                    <p style={{ margin: '8px 0 0', fontSize: 13, color: tokens.textSecondary }}>
                      Editing creates a new draft version while v{job.rubric?.versionNumber ?? 1} stays active for incoming applications until approved.
                    </p>
                  ) : null}
                  {job.status === 'Closed' ? (
                    <p style={{ margin: '8px 0 0', fontSize: 13, color: tokens.textSecondary }}>Rubric editing is unavailable after closure.</p>
                  ) : null}
                </>
              ) : <>
                <p style={{ margin: 0, color: tokens.textSecondary }}>No rubric has been created for this job.</p>
                {job.status === 'Draft' ? <Button sx={{ mt: 1.5 }} size="small" variant="outlined" component={RouterLink} to={`/jobs/${encodeURIComponent(job.id)}/rubric`}>Create rubric</Button> : null}
              </>}
              {job.status === 'Draft' ? (
                <Button sx={{ mt: 1.5, ml: 1 }} size="small" variant="outlined" component={RouterLink} to={`/jobs/${encodeURIComponent(job.id)}/rubric/ai`}>
                  Draft rubric with AI
                </Button>
              ) : null}
            </Surface>
          </Section>
        </div>

        <div style={{ display: 'grid', gap: 20 }}>
          <Section title="Hiring Manager assignments" id="job-assignments">
            <Surface>
              <p style={{ margin: '0 0 12px', color: tokens.textSecondary, fontSize: 13.5 }}>Recruiters can change assignments while a job is Draft, Published or Closed.</p>
              {managerOptionsError ? <Callout variant="info" role="status" title="Hiring Manager choices unavailable">{managerOptionsError}</Callout> : null}
              {canEditAssignments ? (
                <FormGroup aria-label="Hiring Managers">
                  {assignmentChoices.map((manager) => {
                    const selected = selectedManagers.includes(manager.id);
                    const eligible = eligibleIds.has(manager.id);
                    return (
                      <FormControlLabel
                        key={manager.id}
                        control={<Checkbox checked={selected} disabled={savingAssignments || (!eligible && !selected)} onChange={(event) => setSelectedManagers((current) => event.target.checked ? [...current, manager.id] : current.filter((id) => id !== manager.id))} />}
                        label={`${manager.name} (${manager.email})${eligible ? '' : ' — unavailable, remove to save'}`}
                      />
                    );
                  })}
                </FormGroup>
              ) : (
                <p style={{ margin: '8px 0 0', fontSize: 14 }}>{job.assignedManagers.length ? job.assignedManagers.map((manager) => manager.name).join(', ') : 'Unassigned'}</p>
              )}
              {assignmentFieldError ? <p role="alert" style={{ margin: '8px 0 0', color: tokens.danger }}>{assignmentFieldError}</p> : null}
              {canEditAssignments ? <Button sx={{ mt: 1 }} variant="contained" onClick={() => void saveAssignments()} disabled={savingAssignments || closing || selectedIds === assignedIds || selectedManagers.some((id) => !eligibleIds.has(id))}>{savingAssignments ? 'Saving…' : 'Save assignments'}</Button> : null}
              <div style={{ marginTop: 16 }}>
                {assignmentHistoryError ? (
                  <Callout variant="info" role="status" title="Assignment history unavailable">{assignmentHistoryError}</Callout>
                ) : assignmentHistory.length === 0 ? (
                  <p role="status" style={{ margin: 0, color: tokens.textSecondary, fontSize: 13 }}>No assignment changes recorded yet.</p>
                ) : (
                  <div aria-label="Assignment history">
                    <h3 style={{ margin: '0 0 8px', fontSize: 14, fontWeight: 600 }}>Assignment history</h3>
                    <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 8 }}>
                      {[...assignmentHistory].reverse().map((entry) => (
                        <li key={entry.id} style={{ color: tokens.textSecondary, fontSize: 13 }}>
                          <time dateTime={entry.changedAt}>{formatDate(entry.changedAt)}</time>{' · '}
                          <span>{entry.changedBy.name}</span>{' · '}
                          <span>
                            {entry.previousManagers.map((manager) => manager.name).join(', ') || 'Unassigned'}{' → '}
                            {entry.assignedManagers.map((manager) => manager.name).join(', ') || 'Unassigned'}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            </Surface>
          </Section>

          <Section title="Job metadata" id="job-metadata">
            <Surface>
              <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: '1fr auto', gap: '10px 16px', fontSize: 13.5 }}>
                <dt style={{ color: tokens.textSecondary }}>Job ID</dt><dd style={{ margin: 0, fontFamily: 'monospace' }}>{job.id}</dd>
                <dt style={{ color: tokens.textSecondary }}>Slug</dt><dd style={{ margin: 0 }}>{job.slug}</dd>
                <dt style={{ color: tokens.textSecondary }}>Assigned managers</dt><dd style={{ margin: 0 }}>{job.assignedManagers.length}</dd>
              </dl>
            </Surface>
          </Section>
        </div>
      </div>
      <ConfirmDialog
        open={publishDialogOpen}
        title="Publish this job?"
        description={`“${job.title}” will become visible to Candidates at its public job link. Approved rubric v${job.rubric?.versionNumber ?? 1} will be used for incoming applications; you can still create a new rubric version later.`}
        confirmLabel={publishing ? 'Publishing…' : 'Confirm publish'}
        confirmDisabled={publishing || !canConfirmPublish}
        onClose={() => { if (!publishingRef.current) setPublishDialogOpen(false); }}
        onConfirm={() => void confirmPublish()}
      >
        {publishError ? (
          <Box sx={{ mt: 2 }}>
            <Callout variant="error" role="alert" title="Could not publish job">
              {publishError}
              {publishBlocker ? <p style={{ margin: '8px 0 0' }}>{publishBlocker}</p> : null}
            </Callout>
          </Box>
        ) : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={closeDialogOpen}
        title="Close this job?"
        description={`“${job.title}” will stop accepting applications. Its public page will remain available.`}
        confirmLabel={closing ? 'Closing…' : 'Confirm close'}
        confirmDisabled={closing || !canRequestClose}
        cancelDisabled={closing}
        destructive
        onClose={() => { if (!closingRef.current) setCloseDialogOpen(false); }}
        onConfirm={() => void confirmClose()}
      >
        {closeError ? (
          <Box sx={{ mt: 2 }}><Callout variant="error" role="alert" title="Could not close job">{closeError}</Callout></Box>
        ) : null}
      </ConfirmDialog>
    </HrShell>
  );
}

