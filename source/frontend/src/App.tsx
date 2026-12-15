import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { ApplicantInbox } from './screens/hr/ApplicantInbox';
import { RubricBuilder } from './screens/hr/RubricBuilder';
import { ApplicationForm } from './screens/candidate/ApplicationForm';
import { Gallery } from './gallery/Gallery';
import { PlaceholderScreen } from './screens/Placeholder';
import { LoginScreen, AccessDeniedScreen, SignupScreen } from './screens/auth/AuthScreens';
import { TeamInvitations } from './screens/hr/TeamInvitations';
import { JobForm } from './screens/hr/JobForm';
import { JobList } from './screens/hr/JobList';
import { JobDetail } from './screens/hr/JobDetail';
import { AiDraftInput } from './screens/hr/AiDraftInput';
import { ProductAiDraftInput, ProductAiRubricReview } from './screens/hr/ProductAiRubric';
import { ApplicationSubmitted } from './screens/candidate/ApplicationSubmitted';
import { StatusPortal } from './screens/candidate/StatusPortal';
import { LinkUnavailable, ProductLinkUnavailable } from './screens/candidate/LinkUnavailable';
import { ProductStatusPortal } from './screens/candidate/ProductStatusPortal';
import { PublicJob } from './screens/candidate/PublicJob';
import { ApplicantDetail } from './screens/hr/ApplicantDetail';
import { ProductApplicantDetail } from './screens/hr/ProductApplicantDetail';
import { InternalNotes } from './screens/hr/InternalNotes';
import { Scorecard } from './screens/hr/Scorecard';
import { StatusUpdate } from './screens/hr/StatusUpdate';
import { Dashboard } from './screens/hr/Dashboard';
import { ProductDashboard } from './screens/hr/ProductDashboard';
import { HomePage } from './screens/public/HomePage';
import { aiDraftForFrontend } from './data/fixtures';
import { ProtectedRoute, useProductMode, useScreenSearchParams } from './routing';
import type { AiRubricPreview, StaffRole } from './api/types';
import { API_MODE } from './api/config';
import { ProductJobDetail, ProductJobForm, ProductJobList } from './screens/hr/JobManagementScreens';
import { ProductRubricBuilder } from './screens/hr/ProductRubricBuilder';
import { ProductPublicApplication, ProductPublicJob } from './screens/candidate/ProductPublicJob';

function ScreenHost({ screenId: providedScreenId, scenario }: { screenId?: string; scenario?: string }) {
  const { screenId: routeScreenId, applicationId } = useParams();
  const [searchParams] = useScreenSearchParams(scenario);
  const productMode = useProductMode();
  const { state } = useLocation();
  const screenId = providedScreenId ?? routeScreenId;
  switch (screenId) {
    case 'SCR-01':
      return searchParams.get('state') === 'error' ? <LoginScreen forcedError /> : <LoginScreen />;
    case 'SCR-02':
      return <LoginScreen forcedError />;
    case 'SCR-03':
      return <AccessDeniedScreen />;
    case 'SCR-04':
      return <ApplicantInbox />;
    case 'SCR-05':
      return productMode ? <ProductJobForm /> : <JobForm />;
    case 'SCR-06':
      return productMode ? <ProductJobList /> : <JobList />;
    case 'SCR-07':
      return productMode ? <ProductJobDetail key={searchParams.get('job')} /> : <JobDetail />;
    case 'SCR-08':
      return productMode
        ? <ProductRubricBuilder key={searchParams.get('job')} />
        : searchParams.get('state') === 'error' ? <RubricBuilder forceState="error" /> : <RubricBuilder />;
    case 'SCR-09':
      return productMode ? <ProductRubricBuilder key={searchParams.get('job')} /> : <RubricBuilder forceState="error" />;
    case 'SCR-10': {
      const jobId = searchParams.get('job');
      return productMode && API_MODE === 'real' && jobId
        ? <Navigate to={`/jobs/${encodeURIComponent(jobId)}/rubric`} replace />
        : productMode ? <ProductAiDraftInput /> : <AiDraftInput />;
    }
    case 'SCR-11': {
      if (productMode && API_MODE === 'real') {
        const jobId = searchParams.get('job');
        const preview = state as AiRubricPreview | null;
        if (!jobId || preview?.jobId !== jobId || !Array.isArray(preview.criteria) || !preview.criteria.length) {
          return <Navigate to={jobId ? `/jobs/${encodeURIComponent(jobId)}/rubric` : '/jobs'} replace />;
        }
        return <ProductRubricBuilder key={jobId} aiCriteria={preview.criteria} aiManualReviewItems={preview.manualReviewItems} />;
      }
      if (productMode) return <ProductAiRubricReview />;
      return <RubricBuilder initialRubric={aiDraftForFrontend} aiReview idPrefix="scr11" heading="Review AI rubric draft" />;
    }
    case 'SCR-12':
      return productMode
        ? <ProductPublicApplication />
        : searchParams.get('state') === 'error' ? <ApplicationForm forceError /> : <ApplicationForm />;
    case 'SCR-13':
      return <ApplicationForm forceError />;
    case 'SCR-14':
      return <ApplicationSubmitted />;
    case 'SCR-15':
      return productMode && API_MODE === 'real' ? <ProductStatusPortal /> : <StatusPortal />;
    case 'SCR-16':
      return productMode && API_MODE === 'real' ? <ProductLinkUnavailable /> : <LinkUnavailable />;
    case 'SCR-17':
      return <ApplicantDetail />;
    case 'SCR-18':
      return productMode ? <ProductApplicantDetail key={applicationId} review="notes" /> : <InternalNotes />;
    case 'SCR-19':
      return productMode ? <ProductApplicantDetail key={applicationId} review="scorecard" /> : <Scorecard />;
    case 'SCR-20':
      return productMode ? <ProductApplicantDetail editStatus /> : <StatusUpdate />;
    case 'SCR-21':
      return productMode ? <ProductDashboard /> : <Dashboard />;
    case 'SCR-22':
      return productMode ? <ProductPublicJob /> : <PublicJob />;
    default:
      return <PlaceholderScreen />;
  }
}

function StaffRoute({ screenId, roles, scenario }: { screenId: string; roles?: StaffRole[]; scenario?: string }) {
  return (
    <ProtectedRoute roles={roles}>
      <ScreenHost screenId={screenId} scenario={scenario} />
    </ProtectedRoute>
  );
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
      <Route path="/screens/:screenId" element={<ScreenHost />} />
      <Route path="/login" element={<ScreenHost screenId="SCR-01" />} />
      <Route path="/signup" element={<SignupScreen />} />
      <Route path="/team" element={<ProtectedRoute roles={['Recruiter']}><TeamInvitations /></ProtectedRoute>} />
      <Route path="/access-denied" element={<StaffRoute screenId="SCR-03" />} />
      <Route path="/dashboard" element={<StaffRoute screenId="SCR-21" roles={['Recruiter', 'HiringManager']} />} />
      <Route path="/jobs" element={<StaffRoute screenId="SCR-06" roles={['Recruiter']} />} />
      <Route path="/jobs/new" element={<StaffRoute screenId="SCR-05" roles={['Recruiter']} scenario="new" />} />
      <Route path="/jobs/:jobId/edit" element={<StaffRoute screenId="SCR-05" roles={['Recruiter']} />} />
      <Route path="/jobs/:jobId/rubric/ai/review" element={<StaffRoute screenId="SCR-11" roles={['Recruiter']} />} />
      <Route path="/jobs/:jobId/rubric/ai" element={<StaffRoute screenId="SCR-10" roles={['Recruiter']} />} />
      <Route path="/jobs/:jobId/rubric" element={<StaffRoute screenId="SCR-08" roles={['Recruiter']} />} />
      <Route path="/jobs/:jobId" element={<StaffRoute screenId="SCR-07" roles={['Recruiter']} />} />
      <Route path="/applicants" element={<StaffRoute screenId="SCR-04" />} />
      <Route path="/hiring-manager/applicants/:applicationId/scorecard" element={<StaffRoute screenId="SCR-19" roles={['HiringManager']} />} />
      <Route path="/applicants/:applicationId/notes" element={<StaffRoute screenId="SCR-18" roles={['Recruiter']} />} />
      <Route path="/applicants/:applicationId/scorecard" element={<StaffRoute screenId="SCR-19" roles={['Recruiter']} />} />
      <Route path="/applicants/:applicationId/status" element={<StaffRoute screenId="SCR-20" roles={['Recruiter']} />} />
      <Route path="/applicants/:applicationId" element={<StaffRoute screenId="SCR-17" />} />
      <Route path="/public/jobs/:slug/apply" element={<ScreenHost screenId="SCR-12" />} />
      <Route path="/public/jobs/:slug" element={<ScreenHost screenId="SCR-22" />} />
      <Route path="/candidate/application-submitted" element={<ScreenHost screenId="SCR-14" />} />
      <Route path="/candidate/applications/:applicationId/submitted" element={<ScreenHost screenId="SCR-14" />} />
      <Route path="/candidate/tracking/unavailable" element={<ScreenHost screenId="SCR-16" />} />
      <Route path="/candidate/tracking" element={<ScreenHost screenId="SCR-15" />} />
      <Route path="*" element={<Navigate to="/gallery" replace />} />
    </Routes>
  );
}
