import { useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import MenuItem from '@mui/material/MenuItem';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import InboxOutlinedIcon from '@mui/icons-material/InboxOutlined';
import { API_MODE } from '../../api/config';
import { APPLICANT_STATUS_CHANGED_EVENT, applicantReviewApi } from '../../api/applicantReviewApi';
import { jobsApi } from '../../api/jobs';
import { ApiError } from '../../api/client';
import type { ApplicationListQuery, ApplicationSort, ApplicationStatus, ApplicantListResponse } from '../../api/applicantReviewTypes';
import type { JobResponse } from '../../api/types';
import { useAuth } from '../../auth/AuthProvider';
import { Callout } from '../../components/Callout';
import { EmptyState } from '../../components/EmptyState';
import { Field } from '../../components/FormField';
import { HrShell } from '../../components/AppShell';
import { PageHeader } from '../../components/PageHeader';
import { StatusBadge } from '../../components/StatusBadge';
import { tokens } from '../../theme';
import { jobs as prototypeJobs } from '../../data/fixtures';
import { formatShortDate } from '../../data/store';

const STATUS_OPTIONS: ApplicationStatus[] = ['Applied', 'Under Review', 'Shortlisted', 'Hired', 'Rejected'];

function requestTitle(error: unknown) {
  if (error instanceof ApiError && error.status === 401) return 'Your session has expired';
  if (error instanceof ApiError && error.status === 403) return 'Applicant access denied';
  return 'Could not load applicants';
}

function matchingCell(status: ApplicantListResponse['items'][number]['matchState'], score: number | null) {
  const scoreLabel = status === 'Completed' && score !== null ? `${score}%` : 'N/A';
  return (
    <>
      <div className="tabular">{scoreLabel}</div>
      <div style={{ marginTop: 2, fontSize: 12, color: tokens.textMuted }}>{status}</div>
    </>
  );
}

export function ProductApplicantInbox() {
  const { user, refreshSession } = useAuth();
  const [query, setQuery] = useState<ApplicationListQuery>({ sort: 'newest', page: 1, pageSize: 20 });
  const [refreshKey, setRefreshKey] = useState(0);
  const [response, setResponse] = useState<ApplicantListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [jobs, setJobs] = useState<JobResponse[]>([]);
  const [jobsError, setJobsError] = useState<string | null>(null);

  useEffect(() => {
    const refreshWhenVisible = () => setRefreshKey((current) => current + 1);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshWhenVisible();
    };
    window.addEventListener('focus', refreshWhenVisible);
    window.addEventListener(APPLICANT_STATUS_CHANGED_EVENT, refreshWhenVisible);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('focus', refreshWhenVisible);
      window.removeEventListener(APPLICANT_STATUS_CHANGED_EVENT, refreshWhenVisible);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setResponse(null);
    applicantReviewApi.list(query, { mockUser: user, signal: controller.signal }).then((result) => {
      if (active) setResponse(result);
    }).catch((cause: unknown) => {
      if (active) {
        setError(cause);
        if (API_MODE === 'real' && cause instanceof ApiError && cause.status === 401) void refreshSession();
      }
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; controller.abort(); };
  }, [query, user?.id, refreshKey, refreshSession]);

  useEffect(() => {
    let active = true;
    jobsApi.list().then((result) => {
      if (!active) return;
      const options = API_MODE === 'mock' && user?.role === 'HiringManager'
        ? result.filter((job) => prototypeJobs.find((fixture) => fixture.id === job.id)?.hiringManagers.includes(user.name))
        : result;
      setJobs(options);
      setJobsError(null);
    }).catch((cause: unknown) => {
      if (active) setJobsError(cause instanceof Error ? cause.message : 'Job filters are unavailable.');
    });
    return () => { active = false; };
  }, [user?.id, refreshKey]);

  const filtersActive = Boolean(query.q?.trim() || query.jobId || query.status);
  const pages = Math.max(1, Math.ceil((response?.total ?? 0) / (response?.pageSize ?? query.pageSize ?? 20)));
  const outOfRange = Boolean(response && response.total > 0 && response.items.length === 0 && response.page > pages);
  const setFilter = (patch: Partial<ApplicationListQuery>) => {
    setQuery((current) => ({ ...current, ...patch, page: 1 }));
  };
  const rows = useMemo(() => response?.items ?? [], [response]);
  const clearFilters = () => setQuery((current) => ({ sort: 'newest', page: 1, pageSize: current.pageSize ?? 20 }));

  return (
    <HrShell breadcrumb="Applicants">
      <PageHeader
        title="Applicant Inbox"
        description="Review applications you are authorized to access. Matching results support review and never change official status."
      />

      <Box sx={{ background: tokens.surface, border: `1px solid ${tokens.border}`, borderRadius: '10px', padding: '20px 20px 16px' }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2,minmax(0,1fr))', lg: '1.4fr 1.2fr 1fr 0.9fr' }, gap: 2, alignItems: 'end' }}>
          <Field
            id="product-applicant-search"
            type="search"
            label="Search applicants"
            value={query.q ?? ''}
            onChange={(event) => setFilter({ q: event.target.value || undefined })}
            helperText="Search by candidate name or email."
          />
          <Field id="product-applicant-job" select label="Job" value={query.jobId ?? 'all'} onChange={(event) => setFilter({ jobId: event.target.value === 'all' ? undefined : event.target.value })} helperText={jobsError ?? 'Combine with the other filters.'}>
            <MenuItem value="all">All jobs</MenuItem>
            {jobs.map((job) => <MenuItem key={job.id} value={job.id}>{job.title}</MenuItem>)}
          </Field>
          <Field id="product-applicant-status" select label="Application status" value={query.status ?? 'all'} onChange={(event) => setFilter({ status: event.target.value === 'all' ? undefined : event.target.value as ApplicationStatus })} helperText="Filter by official status.">
            <MenuItem value="all">All statuses</MenuItem>
            {STATUS_OPTIONS.map((status) => <MenuItem key={status} value={status}>{status}</MenuItem>)}
          </Field>
          <Field id="product-applicant-sort" select label="Sort by" value={query.sort ?? 'newest'} onChange={(event) => setQuery((current) => ({ ...current, sort: event.target.value as ApplicationSort, page: 1 }))} helperText="Matching score is provisional.">
            <MenuItem value="newest">Newest first</MenuItem>
            <MenuItem value="oldest">Oldest first</MenuItem>
            <MenuItem value="match_score" disabled={API_MODE === 'real'}>Matching score{API_MODE === 'real' ? ' (unavailable)' : ''}</MenuItem>
          </Field>
        </Box>

        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', mt: 1 }}>
          <p aria-live="polite" style={{ margin: 0, fontSize: 13, color: tokens.textSecondary }}>
            {loading ? 'Loading applicant results…' : `Showing ${rows.length} of ${response?.total ?? 0} applications`}
          </p>
          {filtersActive ? <Button size="small" variant="text" onClick={clearFilters}>Clear filters</Button> : null}
        </Box>
      </Box>

      {loading ? <p role="status" aria-live="polite" style={{ marginTop: 24, color: tokens.textSecondary }}>Loading applicants…</p> : null}
      {error ? (
        <div style={{ marginTop: 24 }}>
          <Callout variant="error" role="alert" title={requestTitle(error)}>
            {error instanceof Error ? error.message : 'The applicant list request failed.'}
          </Callout>
          <Button sx={{ mt: 1 }} variant="outlined" onClick={() => setQuery((current) => ({ ...current }))}>Try again</Button>
        </div>
      ) : null}

      {!loading && !error && response && outOfRange ? (
        <div style={{ marginTop: 24 }}>
          <Callout variant="info" role="status" title="Page is out of range">There are {response.total} matching applications. Go back to the last available page.</Callout>
          <Button sx={{ mt: 1 }} variant="outlined" onClick={() => setQuery((current) => ({ ...current, page: pages }))}>Go to page {pages}</Button>
        </div>
      ) : null}

      {!loading && !error && response && response.total === 0 ? (
        <div style={{ marginTop: 24 }}>
          <EmptyState
            icon={InboxOutlinedIcon}
            title={filtersActive ? 'No applications match these filters' : 'No applications in your inbox'}
            description={filtersActive ? 'Try a different name or email, job, or status.' : 'Applications will appear here when they are available to your account.'}
            action={filtersActive ? <Button variant="outlined" onClick={clearFilters}>Clear filters</Button> : undefined}
          />
        </div>
      ) : null}

      {!loading && !error && response && !outOfRange && response.total > 0 && rows.length === 0 ? (
        <div role="status" style={{ marginTop: 24 }}><Callout variant="info" title="No applications on this page">This page has no rows. Move to an available page.</Callout></div>
      ) : null}

      {!loading && !error && rows.length > 0 ? (
        <TableContainer sx={{ mt: 3, background: tokens.surface, border: `1px solid ${tokens.border}`, borderRadius: '10px' }}>
          <Table aria-label="Applicant inbox results">
            <TableHead><TableRow>
              <TableCell>Candidate</TableCell><TableCell>Job</TableCell><TableCell>Official status</TableCell>
              <TableCell>Submitted</TableCell><TableCell align="right">Matching score</TableCell><TableCell align="right">Action</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {rows.map((applicant) => (
                <TableRow key={applicant.id} hover>
                  <TableCell><div style={{ fontWeight: 500 }}>{applicant.fullName}</div><div style={{ fontSize: 13, color: tokens.textMuted }}>{applicant.email}</div></TableCell>
                  <TableCell>{applicant.jobTitle}</TableCell>
                  <TableCell><StatusBadge status={applicant.status} /></TableCell>
                  <TableCell className="tabular">{formatShortDate(applicant.submittedAt)}</TableCell>
                  <TableCell align="right">{matchingCell(applicant.matchState, applicant.matchScore)}</TableCell>
                  <TableCell align="right"><RouterLink to={`/applicants/${encodeURIComponent(applicant.id)}`} aria-label={`Open applicant ${applicant.fullName}`}>Open</RouterLink></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      ) : null}

      {!loading && !error && response && response.total > 0 && !outOfRange ? (
        <nav aria-label="Applicant pages" style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12, marginTop: 16 }}>
          <span aria-live="polite">Page {response.page} of {pages}</span>
          <Button aria-label="Previous page" variant="outlined" size="small" disabled={response.page <= 1} onClick={() => setQuery((current) => ({ ...current, page: response.page - 1 }))}>Previous</Button>
          <Button aria-label="Next page" variant="outlined" size="small" disabled={response.page >= pages} onClick={() => setQuery((current) => ({ ...current, page: response.page + 1 }))}>Next</Button>
          <Field id="product-applicant-page-size" select label="Rows per page" value={query.pageSize ?? 20} onChange={(event) => setQuery((current) => ({ ...current, pageSize: Number(event.target.value), page: 1 }))}>
            {[1, 5, 10, 20, 50].map((size) => <MenuItem value={size} key={size}>{size}</MenuItem>)}
          </Field>
        </nav>
      ) : null}
    </HrShell>
  );
}
