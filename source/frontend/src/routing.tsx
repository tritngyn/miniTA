import { forwardRef, type ReactNode } from 'react';
import {
  Link as RouterLink,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
  type LinkProps,
  type NavigateOptions,
  type To,
} from 'react-router-dom';
import Button from '@mui/material/Button';
import { Callout } from './components/Callout';
import { useAuth } from './auth/AuthProvider';
import type { StaffRole } from './api/types';
import { jobs as prototypeJobs } from './data/fixtures';

/** Map prototype screen URLs to product routes while keeping /screens/* available to the gallery. */
export function productPathForScreen(to: To, productMode: boolean): To {
  if (!productMode || typeof to !== 'string' || !to.startsWith('/screens/')) return to;

  const [pathname, query = ''] = to.split('?');
  const screenId = pathname.split('/').at(-1);
  const params = new URLSearchParams(query);
  const jobId = params.get('job') ?? 'JOB-FE';
  const applicationId = params.get('application') ?? 'APP-1041';
  const state = params.get('state');
  let path: string;

  switch (screenId) {
    case 'SCR-01': path = '/login'; break;
    case 'SCR-02': path = '/login'; params.set('state', 'error'); break;
    case 'SCR-03': path = '/access-denied'; break;
    case 'SCR-04': path = '/applicants'; break;
    case 'SCR-05': path = state === 'new' ? '/jobs/new' : `/jobs/${encodeURIComponent(jobId)}/edit`; break;
    case 'SCR-06': path = '/jobs'; break;
    case 'SCR-07': path = `/jobs/${encodeURIComponent(jobId)}`; break;
    case 'SCR-08': path = `/jobs/${encodeURIComponent(jobId)}/rubric`; break;
    case 'SCR-09': path = `/jobs/${encodeURIComponent(jobId)}/rubric`; params.set('state', 'error'); break;
    case 'SCR-10': path = `/jobs/${encodeURIComponent(jobId)}/rubric/ai`; break;
    case 'SCR-11': path = `/jobs/${encodeURIComponent(jobId)}/rubric/ai/review`; break;
    case 'SCR-12': path = `/public/jobs/${encodeURIComponent(jobId)}/apply`; break;
    case 'SCR-13': path = `/public/jobs/${encodeURIComponent(jobId)}/apply`; params.set('state', 'error'); break;
    case 'SCR-14': path = params.has('application')
      ? `/candidate/applications/${encodeURIComponent(applicationId)}/submitted`
      : '/candidate/application-submitted';
      break;
    case 'SCR-15': path = '/candidate/tracking'; break;
    case 'SCR-16': path = '/candidate/tracking/unavailable'; break;
    case 'SCR-17': path = `/applicants/${encodeURIComponent(applicationId)}`; break;
    case 'SCR-18': path = `/applicants/${encodeURIComponent(applicationId)}/notes`; break;
    case 'SCR-19': path = state === 'hiring-manager'
      ? `/hiring-manager/applicants/${encodeURIComponent(applicationId)}/scorecard`
      : `/applicants/${encodeURIComponent(applicationId)}/scorecard`;
      break;
    case 'SCR-20': path = `/applicants/${encodeURIComponent(applicationId)}/status`; break;
    case 'SCR-21': path = '/dashboard'; break;
    case 'SCR-22': {
      const prototypeJob = prototypeJobs.find((job) => job.id === params.get('job'));
      const pathSlug = prototypeJob?.publicPath.split('/').filter(Boolean).at(-1) ?? params.get('job') ?? 'software-engineer-frontend';
      path = `/public/jobs/${encodeURIComponent(pathSlug)}`;
      break;
    }
    default: return to;
  }

  if (['SCR-05', 'SCR-07', 'SCR-08', 'SCR-10', 'SCR-11', 'SCR-12', 'SCR-22'].includes(screenId ?? '')) {
    params.delete('job');
  }
  if (['SCR-14', 'SCR-17', 'SCR-18', 'SCR-19', 'SCR-20'].includes(screenId ?? '')) {
    params.delete('application');
  }
  const suffix = params.toString();
  return `${path}${suffix ? `?${suffix}` : ''}`;
}

export const ScreenLink = forwardRef<HTMLAnchorElement, LinkProps>(function ScreenLink({ to, ...props }, ref) {
  const productMode = useProductMode();
  return <RouterLink ref={ref} to={productPathForScreen(to, productMode)} {...props} />;
});

export function useScreenNavigate() {
  const navigate = useNavigate();
  const productMode = useProductMode();
  return (to: To, options?: NavigateOptions) => {
    navigate(productPathForScreen(to, productMode), options);
  };
}

export function useProductMode() {
  const { pathname } = useLocation();
  return !pathname.startsWith('/screens/') && pathname !== '/gallery';
}

/** Product path parameters are exposed under the query keys already used by the prototype screens. */
export function useScreenSearchParams(scenario?: string): [URLSearchParams] {
  const [searchParams] = useSearchParams();
  const routeParams = useParams();
  const merged = new URLSearchParams(searchParams);
  const values: [string, string | undefined][] = [
    ['job', routeParams.jobId ?? routeParams.slug],
    ['application', routeParams.applicationId],
  ];
  values.forEach(([key, value]) => { if (value) merged.set(key, value); });
  if (scenario && !merged.has('state')) merged.set('state', scenario);
  return [merged];
}

function defaultPathForRole(_role: StaffRole) {
  return '/dashboard';
}

export function defaultStaffPath(role: StaffRole) {
  return defaultPathForRole(role);
}

export interface RedirectLocationLike {
  pathname?: unknown;
  search?: unknown;
  hash?: unknown;
}

/**
 * Resolve where an authenticated staff user should land after sign in.
 * Preserves authorized internal deep links while ignoring stale demo, public, or auth routes.
 */
export function resolvePostLoginTarget(
  from: RedirectLocationLike | null | undefined,
  role: StaffRole,
): string {
  const path = typeof from?.pathname === 'string' ? from.pathname : '';
  if (!path.startsWith('/') || path.startsWith('//')) {
    return defaultStaffPath(role);
  }
  if (
    path === '/' ||
    path === '/login' ||
    path === '/signup' ||
    path === '/access-denied' ||
    path === '/gallery' ||
    path.startsWith('/screens/') ||
    path.startsWith('/public/') ||
    path.startsWith('/candidate/')
  ) {
    return defaultStaffPath(role);
  }

  const applicantRoute = path === '/applicants' || path.startsWith('/applicants/');
  const recruiterOnlyApplicantSubroute =
    applicantRoute &&
    (path.endsWith('/notes') || path.endsWith('/scorecard') || path.endsWith('/status'));
  const sharedRoute =
    path === '/dashboard' || (applicantRoute && !recruiterOnlyApplicantSubroute);
  const recruiterOnly =
    path === '/jobs' || path.startsWith('/jobs/') || path === '/team' || recruiterOnlyApplicantSubroute;
  const managerScorecard =
    path.startsWith('/hiring-manager/applicants/') && path.endsWith('/scorecard');
  const managerOnly = path.startsWith('/hiring-manager/');

  const canReturn =
    sharedRoute ||
    (recruiterOnly && role === 'Recruiter') ||
    (managerScorecard && role === 'HiringManager');
  if (canReturn) {
    const search = typeof from?.search === 'string' ? from.search : '';
    const hash = typeof from?.hash === 'string' ? from.hash : '';
    return `${path}${search}${hash}`;
  }

  const deniedByRole =
    (recruiterOnly && role !== 'Recruiter') || (managerOnly && role !== 'HiringManager');
  return deniedByRole ? '/access-denied' : defaultStaffPath(role);
}

export function scorecardScreenPath(applicationId: string, role?: StaffRole) {
  const params = new URLSearchParams({ application: applicationId });
  if (role === 'HiringManager') params.set('state', 'hiring-manager');
  return `/screens/SCR-19?${params.toString()}`;
}

export function ProtectedRoute({ children, roles }: { children: ReactNode; roles?: StaffRole[] }) {
  const { status, user, error, refreshSession } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return <main role="status" aria-live="polite" style={{ padding: 32 }}>Loading your session…</main>;
  }
  if (status === 'error') {
    return (
      <main style={{ maxWidth: 620, margin: '64px auto', padding: '0 24px' }}>
        <Callout variant="error" role="alert" title="Could not verify your session">
          {error?.message ?? 'Try again to continue.'}
        </Callout>
        <Button sx={{ mt: 2 }} variant="contained" onClick={() => void refreshSession()}>Try again</Button>
      </main>
    );
  }
  if (status !== 'authenticated' || !user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (roles && !roles.includes(user.role)) {
    return <Navigate to="/access-denied" replace state={{ from: location }} />;
  }
  return <>{children}</>;
}
