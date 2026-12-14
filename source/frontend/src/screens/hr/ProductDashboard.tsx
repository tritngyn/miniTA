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
import { HrShell } from '../../components/AppShell';
import { Callout } from '../../components/Callout';
import { EmptyState } from '../../components/EmptyState';
import { Field } from '../../components/FormField';
import { PageHeader, Section } from '../../components/PageHeader';
import { Surface } from '../../components/Surface';
import { DASHBOARD_STATUSES, summarizeDashboard, type DashboardDataset } from '../../data/dashboardMetrics';
import { tokens } from '../../theme';

type DashboardLoad =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; dataset: DashboardDataset };

const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const reportDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

export function ProductDashboard() {
  return (
    <HrShell breadcrumb="Dashboard">
      <PageHeader
        title="Recruitment dashboard"
        description={API_MODE === 'mock' ? 'Demo data from the PA4 TC-25 fixture.' : undefined}
        actions={<Button variant="outlined" component={RouterLink} to="/applicants">Open applicant inbox</Button>}
      />
      {API_MODE === 'mock' ? (
        <MockDashboard />
      ) : (
        <Callout variant="info" role="status" title="Dashboard data unavailable">
          Dashboard metrics are waiting for the backend API.
        </Callout>
      )}
    </HrShell>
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
    return (
      <Callout
        variant="error"
        role="alert"
        title="Dashboard data could not be loaded"
        action={<Button variant="outlined" onClick={() => {
          setLoad({ state: 'loading' });
          setAttempt((current) => current + 1);
        }}>Retry</Button>}
      >
        {load.message}
      </Callout>
    );
  }

  const { dataset } = load;
  const metrics = summarizeDashboard(dataset, jobFilter);
  const rows = [...metrics.jobs, { id: 'total', title: 'All shown jobs', counts: metrics.counts, total: metrics.total }];
  const maxBucket = Math.max(1, ...metrics.scoreBuckets.map(({ count }) => count));

  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        <Field id="product-dashboard-job" select label="Job" value={jobFilter}
          onChange={(event) => setJobFilter(event.target.value)} sx={{ width: 320, maxWidth: '100%' }}>
          <MenuItem value="all">All jobs</MenuItem>
          {dataset.jobs.map(({ id, title }) => <MenuItem key={id} value={id}>{title}</MenuItem>)}
        </Field>
        {jobFilter !== 'all' && <Button variant="text" onClick={() => setJobFilter('all')}>Clear job filter</Button>}
      </Box>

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

        <Section title="30-day pipeline conversion"
          description={`Mock reporting window ending ${reportDate.format(new Date(dataset.asOf))} UTC.`}
          id="product-dashboard-conversion">
          <TableContainer sx={{ background: tokens.surface, border: `1px solid ${tokens.border}`, borderRadius: '10px' }}>
            <Table size="small" aria-label="30-day pipeline conversion">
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
