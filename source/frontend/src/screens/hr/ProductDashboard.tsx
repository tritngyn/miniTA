import { useEffect, useState } from 'react';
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
import AssessmentOutlinedIcon from '@mui/icons-material/AssessmentOutlined';
import { API_MODE } from '../../api/config';
import { ApiError } from '../../api/client';
import { getDashboard, getHiringManagerDashboard, type DashboardResponse, type HiringManagerDashboardResponse } from '../../api/dashboard';
import { useAuth } from '../../auth/AuthProvider';
import { HrShell } from '../../components/AppShell';
import { Callout } from '../../components/Callout';
import { EmptyState } from '../../components/EmptyState';
import { Field } from '../../components/FormField';
import { PageHeader, Section } from '../../components/PageHeader';
import { JobStatusBadge } from '../../components/StatusBadge';
import { Surface } from '../../components/Surface';
import { DASHBOARD_STATUSES, summarizeDashboard, type DashboardDataset } from '../../data/dashboardMetrics';
import { formatShortDate } from '../../data/store';
import { tokens } from '../../theme';

type DashboardLoad =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; dataset: DashboardDataset };

const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const reportDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

export function ProductDashboard() {
  const { user } = useAuth();
  const isHiringManager = user?.role === 'HiringManager';

  return (
    <HrShell breadcrumb="Dashboard">
      <PageHeader
        title={isHiringManager ? 'Hiring Manager dashboard' : 'Recruitment dashboard'}
        description={
          isHiringManager
            ? 'Review shortlisted candidates and scorecard progress for jobs assigned to you.'
            : API_MODE === 'mock'
              ? 'Demo data from the PA4 TC-25 fixture.'
              : undefined
        }
        actions={<Button variant="outlined" component={RouterLink} to="/applicants">Open applicant inbox</Button>}
      />
      {isHiringManager ? (
        <HiringManagerDashboardView />
      ) : API_MODE === 'mock' ? (
        <MockDashboard />
      ) : (
        <RealDashboard />
      )}
    </HrShell>
  );
}

function HiringManagerDashboardView() {
  const { refreshSession } = useAuth();
  const [jobFilter, setJobFilter] = useState('all');
  const [jobs, setJobs] = useState<JobOption[]>([]);
  const [load, setLoad] = useState<
    | { state: 'loading' }
    | { state: 'error'; message: string }
    | { state: 'ready'; data: HiringManagerDashboardResponse }
  >({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (API_MODE === 'mock') {
      setLoad({
        state: 'ready',
        data: {
          summary: { assignedJobCount: 0, shortlistedCount: 0, pendingScorecardCount: 0, reviewedByMeCount: 0 },
          assignedJobs: [],
          reviewQueue: [],
        },
      });
      return;
    }
    const controller = new AbortController();
    void getHiringManagerDashboard(jobFilter === 'all' ? null : jobFilter, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        if (jobFilter === 'all') {
          setJobs(data.assignedJobs.map(({ jobId, jobTitle }) => ({ id: jobId, title: jobTitle })));
        }
        setLoad({ state: 'ready', data });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({
          state: 'error',
          message: error instanceof Error ? error.message : 'Try loading the dashboard again.',
        });
        if (error instanceof ApiError && error.status === 401) void refreshSession();
      });
    return () => controller.abort();
  }, [jobFilter, attempt, refreshSession]);

  return (
    <>
      <DashboardJobFilter
        jobFilter={jobFilter}
        jobs={jobs}
        onChange={(value) => {
          if (value === jobFilter) return;
          setLoad({ state: 'loading' });
          setJobFilter(value);
        }}
      />
      {load.state === 'loading' && <p role="status">Loading dashboard data…</p>}
      {load.state === 'error' && (
        <DashboardError
          message={load.message}
          onRetry={() => {
            setLoad({ state: 'loading' });
            setAttempt((current) => current + 1);
          }}
        />
      )}
      {load.state === 'ready' && (
        <>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr))' },
              gap: 2,
              mt: 3,
            }}
          >
            {[
              { label: 'Assigned jobs', value: load.data.summary.assignedJobCount },
              { label: 'Shortlisted candidates', value: load.data.summary.shortlistedCount },
              { label: 'Awaiting my scorecard', value: load.data.summary.pendingScorecardCount },
              { label: 'Reviewed by me', value: load.data.summary.reviewedByMeCount },
            ].map((card) => (
              <Surface key={card.label}>
                <div style={{ fontSize: 13, color: tokens.textSecondary }}>{card.label}</div>
                <div className="tabular" style={{ fontSize: 28, fontWeight: 600, marginTop: 6 }}>
                  {card.value}
                </div>
              </Surface>
            ))}
          </Box>

          <Section title="Assigned jobs" id="hm-dashboard-jobs">
            {load.data.assignedJobs.length === 0 ? (
              <EmptyState
                icon={AssessmentOutlinedIcon}
                title="No assigned jobs yet"
                description="Jobs assigned to you by a Recruiter will appear here."
              />
            ) : (
              <TableContainer
                sx={{
                  background: tokens.surface,
                  border: `1px solid ${tokens.border}`,
                  borderRadius: '10px',
                }}
              >
                <Table size="small" aria-label="Assigned jobs">
                  <TableHead>
                    <TableRow>
                      <TableCell>Job</TableCell>
                      <TableCell>Status</TableCell>
                      <TableCell align="right">Shortlisted</TableCell>
                      <TableCell align="right">Awaiting my scorecard</TableCell>
                      <TableCell align="right">Reviewed by me</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {load.data.assignedJobs.map((job) => (
                      <TableRow key={job.jobId}>
                        <TableCell>
                          <div style={{ fontWeight: 500 }}>{job.jobTitle}</div>
                          <div style={{ fontSize: 12.5, color: tokens.textMuted }}>
                            {job.department} · {job.location}
                          </div>
                        </TableCell>
                        <TableCell><JobStatusBadge status={job.jobStatus} /></TableCell>
                        <TableCell align="right" className="tabular">{job.shortlistedCount}</TableCell>
                        <TableCell align="right" className="tabular">{job.pendingScorecardCount}</TableCell>
                        <TableCell align="right" className="tabular">{job.reviewedByMeCount}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Section>

          <Section
            title="Shortlisted review queue"
            description="Only Shortlisted applicants for your assigned jobs are shown here."
            id="hm-dashboard-queue"
          >
            {load.data.reviewQueue.length === 0 ? (
              <EmptyState
                icon={AssessmentOutlinedIcon}
                title="No shortlisted candidates waiting"
                description="Shortlisted applicants for your assigned jobs will appear here for scorecard review."
              />
            ) : (
              <TableContainer
                sx={{
                  background: tokens.surface,
                  border: `1px solid ${tokens.border}`,
                  borderRadius: '10px',
                }}
              >
                <Table size="small" aria-label="Shortlisted review queue">
                  <TableHead>
                    <TableRow>
                      <TableCell>Candidate</TableCell>
                      <TableCell>Job</TableCell>
                      <TableCell>Submitted</TableCell>
                      <TableCell align="right">Matching score</TableCell>
                      <TableCell>My scorecard</TableCell>
                      <TableCell align="right">Action</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {load.data.reviewQueue.map((item) => (
                      <TableRow key={item.applicationId} hover>
                        <TableCell>
                          <div style={{ fontWeight: 500 }}>{item.fullName}</div>
                          <div style={{ fontSize: 12.5, color: tokens.textMuted }}>{item.referenceCode}</div>
                        </TableCell>
                        <TableCell>{item.jobTitle}</TableCell>
                        <TableCell className="tabular">{formatShortDate(item.submittedAt)}</TableCell>
                        <TableCell align="right" className="tabular">
                          {item.matchState === 'Completed' && item.matchScore !== null
                            ? `${item.matchScore}%`
                            : 'N/A'}
                        </TableCell>
                        <TableCell>
                          {item.hasMyScorecard ? item.myRecommendation ?? 'Submitted' : 'Pending review'}
                        </TableCell>
                        <TableCell align="right">
                          <Box sx={{ display: 'inline-flex', gap: 1.5 }}>
                            <RouterLink to={`/applicants/${encodeURIComponent(item.applicationId)}`}>
                              Details
                            </RouterLink>
                            <RouterLink
                              to={`/hiring-manager/applicants/${encodeURIComponent(item.applicationId)}/scorecard`}
                            >
                              Scorecard
                            </RouterLink>
                          </Box>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Section>
        </>
      )}
    </>
  );
}

type Metrics = ReturnType<typeof summarizeDashboard>;
type JobOption = Pick<Metrics['jobs'][number], 'id' | 'title'>;

function metricsFromApi(data: DashboardResponse): Metrics {
  const jobs = data.byJob.map(({ jobId, jobTitle, counts, total }) => ({
    id: jobId, title: jobTitle, counts, total,
  }));
  const counts: Metrics['counts'] = { Applied: 0, 'Under Review': 0, Shortlisted: 0, Hired: 0, Rejected: 0 };
  for (const job of jobs) for (const status of DASHBOARD_STATUSES) counts[status] += job.counts[status];

  return {
    jobs,
    counts,
    total: jobs.reduce((total, job) => total + job.total, 0),
    scoreBuckets: data.scoreDistribution.bands.map(({ minScore, maxScore, maxInclusive, count }) => ({
      label: '[' + minScore + ', ' + maxScore + (maxInclusive ? ']' : ')'),
      min: minScore,
      max: maxScore,
      count,
    })),
    pending: data.scoreDistribution.pending,
    failed: data.scoreDistribution.failed,
    funnel: data.conversion.stages.map(({ status, reached }) => {
      const percent = data.conversion.steps.find((step) => step.toStatus === status)?.percent;
      return { stage: status, reached, conversion: percent == null ? null : percent / 100 };
    }),
  };
}

function DashboardJobFilter({ jobFilter, jobs, onChange }: {
  jobFilter: string;
  jobs: JobOption[];
  onChange: (value: string) => void;
}) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
      <Field id="product-dashboard-job" select label="Job" value={jobFilter}
        onChange={(event) => onChange(event.target.value)} sx={{ width: 320, maxWidth: '100%' }}>
        <MenuItem value="all">All jobs</MenuItem>
        {jobs.map(({ id, title }) => <MenuItem key={id} value={id}>{title}</MenuItem>)}
      </Field>
      {jobFilter !== 'all' && <Button variant="text" onClick={() => onChange('all')}>Clear job filter</Button>}
    </Box>
  );
}

function DashboardError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Callout variant="error" role="alert" title="Dashboard data could not be loaded"
      action={<Button variant="outlined" onClick={onRetry}>Retry</Button>}>
      {message}
    </Callout>
  );
}

function RealDashboard() {
  const { refreshSession } = useAuth();
  const [jobFilter, setJobFilter] = useState('all');
  const [jobs, setJobs] = useState<JobOption[]>([]);
  const [load, setLoad] = useState<
    { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; data: DashboardResponse }
  >({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void getDashboard(jobFilter === 'all' ? null : jobFilter, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      if (jobFilter === 'all') {
        setJobs(data.byJob.map(({ jobId, jobTitle }) => ({ id: jobId, title: jobTitle })));
      }
      setLoad({ state: 'ready', data });
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      setLoad({ state: 'error', message: error instanceof Error ? error.message : 'Try loading the dashboard again.' });
      if (error instanceof ApiError && error.status === 401) void refreshSession();
    });
    return () => controller.abort();
  }, [jobFilter, attempt, refreshSession]);

  return (
    <>
      <DashboardJobFilter jobFilter={jobFilter} jobs={jobs} onChange={(value) => {
        if (value === jobFilter) return;
        setLoad({ state: 'loading' });
        setJobFilter(value);
      }} />
      {load.state === 'loading' && <p role="status">Loading dashboard data…</p>}
      {load.state === 'error' && <DashboardError message={load.message} onRetry={() => {
        setLoad({ state: 'loading' });
        setAttempt((current) => current + 1);
      }} />}
      {load.state === 'ready' && <DashboardMetrics metrics={metricsFromApi(load.data)} jobFilter={jobFilter}
        cohortDays={load.data.conversion.cohortDays} />}
    </>
  );
}

function MockDashboard() {
  const [jobFilter, setJobFilter] = useState('all');
  const [load, setLoad] = useState<DashboardLoad>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    import('../../api/mockDashboard').then(({ loadMockDashboard }) => {
      if (active) setLoad({ state: 'ready', dataset: loadMockDashboard() });
    }).catch((error: unknown) => {
      if (active) setLoad({ state: 'error', message: error instanceof Error ? error.message : 'Try loading the dashboard again.' });
    });
    return () => { active = false; };
  }, [attempt]);

  if (load.state === 'loading') return <p role="status">Loading dashboard data…</p>;
  if (load.state === 'error') {
    return <DashboardError message={load.message} onRetry={() => {
      setLoad({ state: 'loading' });
      setAttempt((current) => current + 1);
    }} />;
  }

  const { dataset } = load;
  return (
    <>
      <DashboardJobFilter jobFilter={jobFilter} jobs={dataset.jobs} onChange={setJobFilter} />
      <DashboardMetrics metrics={summarizeDashboard(dataset, jobFilter)} jobFilter={jobFilter} cohortDays={30}
        cohortDescription={'Mock reporting window ending ' + reportDate.format(new Date(dataset.asOf)) + ' UTC.'} />
    </>
  );
}

function DashboardMetrics({ metrics, jobFilter, cohortDays, cohortDescription }: {
  metrics: Metrics;
  jobFilter: string;
  cohortDays: number;
  cohortDescription?: string;
}) {
  const conversionTitle = cohortDays + '-day pipeline conversion';
  const rows = [...metrics.jobs, { id: 'total', title: 'All shown jobs', counts: metrics.counts, total: metrics.total }];
  const maxBucket = Math.max(1, ...metrics.scoreBuckets.map(({ count }) => count));

  return (
    <>
      {metrics.total === 0 && (
        <Box sx={{ mt: 3 }}>
          <EmptyState
            icon={AssessmentOutlinedIcon}
            title={jobFilter === 'all' ? 'No applications yet' : 'No applications for this job yet'}
            description={jobFilter === 'all' ? 'Metrics will appear when applications are available.' : 'Choose another job or clear the filter.'}
          />
        </Box>
      )}
      <Section title="Applications by job and status" id="product-dashboard-counts">
        <TableContainer sx={{ background: tokens.surface, border: `1px solid ${tokens.border}`, borderRadius: '10px' }}>
          <Table size="small" aria-label="Applications by job and status" sx={{ minWidth: 610 }}>
            <TableHead>
              <TableRow>
                <TableCell scope="col">Job</TableCell>
                {DASHBOARD_STATUSES.map((status) => <TableCell key={status} scope="col" align="right">{status}</TableCell>)}
                <TableCell scope="col" align="right">Total</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map(({ id, title, counts, total }) => (
                <TableRow key={id}>
                  <TableCell component="th" scope="row">{title}</TableCell>
                  {DASHBOARD_STATUSES.map((status) => <TableCell key={status} align="right" className="tabular">{counts[status]}</TableCell>)}
                  <TableCell align="right" className="tabular" sx={{ fontWeight: 600 }}>{total}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Section>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' }, columnGap: 2.5 }}>
        <Section title="Matching score distribution" description="Completed scores in percent." id="product-dashboard-scores">
          <Surface>
            <Box component="ul" aria-label="Completed score ranges" role="list"
              sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gap: 1.25 }}>
              {metrics.scoreBuckets.map(({ label, count }) => (
                <Box component="li" key={label} sx={{ display: 'grid', gridTemplateColumns: '80px 1fr 32px', alignItems: 'center', gap: 1 }}>
                  <span>{label}</span>
                  <Box aria-hidden sx={{ height: 8, borderRadius: 999, background: tokens.surfaceSunken }}>
                    <Box sx={{ height: '100%', width: `${(count / maxBucket) * 100}%`, borderRadius: 999, background: tokens.ink }} />
                  </Box>
                  <span className="tabular" style={{ textAlign: 'right' }}>{count}</span>
                </Box>
              ))}
            </Box>
            <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 1, mb: 0, mt: 2, pt: 2, borderTop: `1px solid ${tokens.border}` }}>
              <dt>Pending</dt><dd className="tabular" style={{ margin: 0 }}>{metrics.pending}</dd>
              <dt>Failed / N/A</dt><dd className="tabular" style={{ margin: 0 }}>{metrics.failed}</dd>
            </Box>
          </Surface>
        </Section>

        <Section title={conversionTitle} description={cohortDescription}
          id="product-dashboard-conversion">
          <TableContainer sx={{ background: tokens.surface, border: `1px solid ${tokens.border}`, borderRadius: '10px' }}>
            <Table size="small" aria-label={conversionTitle}>
              <TableHead>
                <TableRow>
                  <TableCell scope="col">Stage</TableCell>
                  <TableCell scope="col" align="right">Reached</TableCell>
                  <TableCell scope="col" align="right">From previous stage</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {metrics.funnel.map(({ stage, reached, conversion }) => (
                  <TableRow key={stage}>
                    <TableCell component="th" scope="row">{stage}</TableCell>
                    <TableCell align="right" className="tabular">{reached}</TableCell>
                    <TableCell align="right" className="tabular">{conversion === null ? 'N/A' : percent.format(conversion)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Section>
      </Box>
    </>
  );
}
