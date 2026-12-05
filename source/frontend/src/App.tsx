import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ApplicantInbox } from './screens/hr/ApplicantInbox';
import { RubricBuilder } from './screens/hr/RubricBuilder';
import { ApplicationForm } from './screens/candidate/ApplicationForm';
import { Gallery } from './gallery/Gallery';
import { PlaceholderScreen } from './screens/Placeholder';
import { LoginScreen, AccessDeniedScreen } from './screens/auth/AuthScreens';
import { JobForm } from './screens/hr/JobForm';
import { JobList } from './screens/hr/JobList';
import { JobDetail } from './screens/hr/JobDetail';
import { AiDraftInput } from './screens/hr/AiDraftInput';
import { ApplicationSubmitted } from './screens/candidate/ApplicationSubmitted';
import { StatusPortal } from './screens/candidate/StatusPortal';
import { LinkUnavailable } from './screens/candidate/LinkUnavailable';
import { PublicJob } from './screens/candidate/PublicJob';
import { ApplicantDetail } from './screens/hr/ApplicantDetail';
import { InternalNotes } from './screens/hr/InternalNotes';
import { Scorecard } from './screens/hr/Scorecard';
import { StatusUpdate } from './screens/hr/StatusUpdate';
import { Dashboard } from './screens/hr/Dashboard';
import { HomePage } from './screens/public/HomePage';
import { aiDraftForFrontend } from './data/fixtures';
import { ProtectedRoute } from './routing';
import type { StaffRole } from './api/types';

function ProductScreen({ screenId, parameter, scenario }: { screenId: string; parameter?: 'job' | 'application' | 'slug'; scenario?: string }) {
  const params = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const value = parameter === 'job' ? params.jobId
    : parameter === 'application' ? params.applicationId
      : parameter === 'slug' ? params.slug : undefined;
  useEffect(() => {
    if ((!parameter || !value || searchParams.get(parameter) === value) &&
      (!scenario || searchParams.get('state') === scenario)) return;
    const nextParams = new URLSearchParams(searchParams);
    if (parameter && value) nextParams.set(parameter, value);
    if (scenario) nextParams.set('state', scenario);
    setSearchParams(nextParams, { replace: true });
  }, [parameter, scenario, searchParams, setSearchParams, value]);
  return <ScreenForId screenId={screenId} />;
}

function StaffScreen({ screenId, roles, parameter, scenario }: { screenId: string; roles?: StaffRole[]; parameter?: 'job' | 'application'; scenario?: string }) {
  return (
    <ProtectedRoute roles={roles}>
      <ProductScreen screenId={screenId} parameter={parameter} scenario={scenario} />
    </ProtectedRoute>
  );
}

function ScreenForId({ screenId }: { screenId: string }) {
  switch (screenId) {
    case 'SCR-01':
      return <LoginScreen />;
    case 'SCR-02':
      return <LoginScreen forcedError />;
    case 'SCR-03':
      return <AccessDeniedScreen />;
    case 'SCR-04':
      return <ApplicantInbox />;
    case 'SCR-05':
      return <JobForm />;
    case 'SCR-06':
      return <JobList />;
    case 'SCR-07':
      return <JobDetail />;
    case 'SCR-08':
      return <RubricBuilder />;
    case 'SCR-09':
      return <RubricBuilder forceState="error" />;
    case 'SCR-10':
      return <AiDraftInput />;
    case 'SCR-11':
      return <RubricBuilder initialRubric={aiDraftForFrontend} aiReview idPrefix="scr11" heading="Review AI rubric draft" />;
    case 'SCR-12':
      return <ApplicationForm />;
    case 'SCR-13':
      return <ApplicationForm forceError />;
    case 'SCR-14':
      return <ApplicationSubmitted />;
    case 'SCR-15':
      return <StatusPortal />;
    case 'SCR-16':
      return <LinkUnavailable />;
    case 'SCR-17':
      return <ApplicantDetail />;
    case 'SCR-18':
      return <InternalNotes />;
    case 'SCR-19':
      return <Scorecard />;
    case 'SCR-20':
      return <StatusUpdate />;
    case 'SCR-21':
      return <Dashboard />;
    case 'SCR-22':
      return <PublicJob />;
    default:
      return <PlaceholderScreen />;
  }
}

function ScreenHost() {
  const { screenId } = useParams();
  return <ScreenForId screenId={screenId ?? ''} />;
}

export default function App() {
  const location = useLocation();

  useEffect(() => {
    const shot = new URLSearchParams(location.search).get('shot') === '1';
    if (shot) document.documentElement.dataset.shot = 'true';
    else delete document.documentElement.dataset.shot;
    window.scrollTo(0, 0);
  }, [location.pathname, location.search]);

  useEffect(() => {
    document.documentElement.dataset.appReady = 'true';
  }, []);

  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/gallery" element={<Gallery />} />
      <Route path="/login" element={<LoginScreen />} />
      <Route path="/access-denied" element={<ProtectedRoute><AccessDeniedScreen /></ProtectedRoute>} />
      <Route path="/dashboard" element={<StaffScreen screenId="SCR-21" roles={['Recruiter']} />} />
      <Route path="/jobs" element={<StaffScreen screenId="SCR-06" roles={['Recruiter']} />} />
      <Route path="/jobs/new" element={<StaffScreen screenId="SCR-05" roles={['Recruiter']} scenario="new" />} />
      <Route path="/jobs/:jobId/edit" element={<StaffScreen screenId="SCR-05" roles={['Recruiter']} parameter="job" />} />
      <Route path="/jobs/:jobId" element={<StaffScreen screenId="SCR-07" roles={['Recruiter']} parameter="job" />} />
      <Route path="/applicants" element={<StaffScreen screenId="SCR-04" />} />
      <Route path="/applicants/:applicationId/scorecard" element={<StaffScreen screenId="SCR-19" parameter="application" />} />
      <Route path="/applicants/:applicationId" element={<StaffScreen screenId="SCR-17" parameter="application" />} />
      <Route path="/public/jobs/:slug/apply" element={<ProductScreen screenId="SCR-12" parameter="slug" />} />
      <Route path="/public/jobs/:slug" element={<ProductScreen screenId="SCR-22" parameter="slug" />} />
      <Route path="/candidate/tracking" element={<ScreenForId screenId="SCR-15" />} />
      <Route path="/screens/:screenId" element={<ScreenHost />} />
      <Route path="*" element={<Navigate to="/gallery" replace />} />
    </Routes>
  );
}
