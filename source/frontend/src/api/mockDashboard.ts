import type { DashboardDataset } from '../data/dashboardMetrics';

// PA4 TC-25 specifies the rows and their relative dates. Freeze the clock for repeatable results.
export const dashboardFixture: DashboardDataset = {
  asOf: '2026-12-14T00:00:00Z',
  jobs: [
    { id: 'JOB-PUB', title: 'JOB-PUB' },
    { id: 'JOB-PUB-2', title: 'JOB-PUB-2' },
  ],
  applications: [
    {
      id: 'D1', jobId: 'JOB-PUB', status: 'Applied', matchState: 'Completed', matchScore: 0,
      submittedAt: '2026-11-14T00:00:00Z', history: [],
    },
    {
      id: 'D2', jobId: 'JOB-PUB', status: 'Under Review', matchState: 'Completed', matchScore: 70,
      submittedAt: '2026-11-23T00:00:00Z',
      history: [{ toStatus: 'Under Review', changedAt: '2026-11-24T00:00:00Z' }],
    },
    {
      id: 'D3', jobId: 'JOB-PUB', status: 'Shortlisted', matchState: 'Pending', matchScore: null,
      submittedAt: '2026-11-25T00:00:00Z',
      history: [
        { toStatus: 'Under Review', changedAt: '2026-11-27T00:00:00Z' },
        { toStatus: 'Shortlisted', changedAt: '2026-11-29T00:00:00Z' },
      ],
    },
    {
      id: 'D4', jobId: 'JOB-PUB', status: 'Hired', matchState: 'Failed', matchScore: null,
      submittedAt: '2026-12-01T00:00:00Z',
      history: [
        { toStatus: 'Under Review', changedAt: '2026-12-02T00:00:00Z' },
        { toStatus: 'Shortlisted', changedAt: '2026-12-05T00:00:00Z' },
        { toStatus: 'Hired', changedAt: '2026-12-11T00:00:00Z' },
      ],
    },
    {
      id: 'D5', jobId: 'JOB-PUB-2', status: 'Applied', matchState: 'Completed', matchScore: 100,
      submittedAt: '2026-12-02T00:00:00Z', history: [],
    },
    {
      id: 'D6', jobId: 'JOB-PUB', status: 'Applied', matchState: 'Completed', matchScore: 50,
      submittedAt: '2026-11-13T23:59:59.999Z', history: [],
    },
  ],
};

declare global {
  interface Window {
    __MINITA_DASHBOARD_MOCK_FAILURE__?: string;
    __MINITA_DASHBOARD_MOCK_EMPTY__?: boolean;
  }
}

export function loadMockDashboard(): DashboardDataset {
  const failure = window.__MINITA_DASHBOARD_MOCK_FAILURE__;
  if (failure) {
    delete window.__MINITA_DASHBOARD_MOCK_FAILURE__;
    throw new Error(failure);
  }

  return structuredClone({
    ...dashboardFixture,
    applications: window.__MINITA_DASHBOARD_MOCK_EMPTY__ ? [] : dashboardFixture.applications,
  });
}
