import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import { API_MODE } from '../../api/config';
import { ApiError } from '../../api/client';
import { applicantReviewApi } from '../../api/applicantReviewApi';
import type { ApplicantDetail as ApplicantDetailResponse } from '../../api/applicantReviewTypes';
import { useAuth } from '../../auth/AuthProvider';
import { Callout } from '../../components/Callout';
import { HrShell } from '../../components/AppShell';
import { PageHeader, Section } from '../../components/PageHeader';
import { StatusBadge } from '../../components/StatusBadge';
import { Surface } from '../../components/Surface';
import { tokens } from '../../theme';
import { formatDate } from '../../data/store';
import { ProductApplicantStatus } from './ProductApplicantStatus';
import type { ApplicantReviewPanel } from './MockApplicantReview';

const MockApplicantReview = lazy(() => import('./MockApplicantReview'));

function errorTitle(error: unknown) {
  if (error instanceof ApiError && error.status === 401) return 'Your session has expired';
  if (error instanceof ApiError && error.status === 403) return 'Applicant access denied';
  if (error instanceof ApiError && error.status === 404) return 'Applicant not found';
  return 'Could not load this applicant';
}

function MatchingResult({ applicant }: { applicant: ApplicantDetailResponse }) {
  if (applicant.matchState === 'Pending') {
    return <Callout variant="info" role="status" title="Matching is pending">No completed matching score is available yet.</Callout>;
  }
  if (applicant.matchState === 'Failed') {
    return <Callout variant="warning" role="status" title="Matching unavailable">N/A</Callout>;
  }
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
        <strong className="tabular" style={{ fontSize: 32 }}>{applicant.matchScore === null ? 'Unavailable' : `${applicant.matchScore}%`}</strong>
        <span style={{ color: tokens.textSecondary }}>matching score</span>
      </div>
      {applicant.evidence.length ? (
        <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 12 }}>
          {applicant.evidence.map((item) => (
            <li key={item.criterionId}>
              <strong>{item.criterionLabel}</strong>
              <span style={{ marginLeft: 8, color: tokens.textSecondary }}>{item.outcome} · {item.weightPercent}% weight</span>
              {item.evidenceExcerpt !== null ? (
                <blockquote style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{item.evidenceExcerpt}</blockquote>
              ) : <p style={{ margin: '4px 0 0', color: tokens.textSecondary }}>No evidence found in the CV.</p>}
            </li>
          ))}
        </ul>
      ) : (
        <p style={{ margin: '4px 0 0', color: tokens.textMuted, fontSize: 13 }}>No criterion evidence was returned.</p>
      )}
      <p style={{ margin: '4px 0 0', color: tokens.textMuted, fontSize: 13 }}>Matching supports human review. The application status is decided separately.</p>
    </>
  );
}

export function ProductApplicantDetail({ review }: { review?: ApplicantReviewPanel }) {
  const { applicationId } = useParams<{ applicationId: string }>();
  const { user, refreshSession } = useAuth();
  const [applicant, setApplicant] = useState<ApplicantDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  const [cvBusy, setCvBusy] = useState<'view' | 'download' | null>(null);
  const [cvError, setCvError] = useState<unknown>(null);
  const [cvPreviewUrl, setCvPreviewUrl] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    // Mock assignments and saved reviews live in this tab. Save rechecks mock scope.
    if (review && API_MODE === 'mock') return;
    const refreshWhenVisible = () => setRefreshKey((current) => current + 1);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshWhenVisible();
    };
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [review]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setApplicant(null);
    setLoading(true);
    setLoadError(null);
    setCvError(null);
    setCvPreviewUrl(null);
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    if (!applicationId) {
      setLoadError(new ApiError(404, { code: 'APPLICATION_NOT_FOUND', message: 'The applicant was not found.' }));
      setLoading(false);
      return () => { active = false; controller.abort(); };
    }
    applicantReviewApi.get(applicationId, { mockUser: user, signal: controller.signal }).then((result) => {
      if (active) setApplicant(result);
    }).catch((cause: unknown) => {
      if (active) {
        setLoadError(cause);
        if (API_MODE === 'real' && cause instanceof ApiError && cause.status === 401) void refreshSession();
      }
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
      controller.abort();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, [applicationId, review, retryKey, refreshKey, user?.id, refreshSession]);

  const requestCv = async (mode: 'view' | 'download') => {
    if (!applicationId || !applicant?.permissions.canViewCv || cvBusy) return;
    setCvBusy(mode);
    setCvError(null);
    try {
      const result = await applicantReviewApi.getCv(applicationId, mode === 'download', { mockUser: user });
      const objectUrl = URL.createObjectURL(result.blob);
      if (mode === 'view') {
        if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = objectUrl;
        setCvPreviewUrl(objectUrl);
      } else {
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = result.filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      }
    } catch (cause) {
      setCvError(cause);
      if (API_MODE === 'real' && cause instanceof ApiError && cause.status === 401) void refreshSession();
    } finally {
      setCvBusy(null);
    }
  };

  if (loading) {
    return <HrShell breadcrumb="Applicants"><p role="status" aria-live="polite">Loading applicant…</p></HrShell>;
  }
  if (loadError || !applicant) {
    return (
      <HrShell breadcrumb="Applicants">
        <PageHeader title={errorTitle(loadError)} description="The exact application requested could not be displayed." />
        <Callout variant="error" role="alert" title={errorTitle(loadError)}>
          {loadError instanceof Error ? loadError.message : 'The applicant request failed.'}
        </Callout>
        <div style={{ display: 'flex', gap: 12, marginTop: 16 }}>
          <Button variant="outlined" onClick={() => setRetryKey((current) => current + 1)}>Try again</Button>
          <Button variant="text" component={RouterLink} to="/applicants">Back to inbox</Button>
        </div>
      </HrShell>
    );
  }

  const detailPath = `/applicants/${encodeURIComponent(applicant.id)}`;
  const isHiringManager = user?.role === 'HiringManager';
  const canUseNotes = user?.role === 'Recruiter' && (applicant.permissions.canReadNotes || applicant.permissions.canAddNote);
  const canUseScorecard = applicant.permissions.canSubmitScorecard && (!isHiringManager || applicant.status === 'Shortlisted');
  const scorecardPath = `${isHiringManager ? '/hiring-manager' : ''}${detailPath}/scorecard`;
  const reviewTitle = review === 'notes' ? 'Internal notes' : 'Human scorecard';
  const canUseReview = review === 'notes' ? canUseNotes : canUseScorecard;

  return (
    <HrShell breadcrumb={<span><RouterLink to="/applicants">Applicants</RouterLink> / {applicant.referenceCode}</span>}>
      <PageHeader
        title={applicant.fullName}
        description={`${applicant.jobTitle} · Application ${applicant.referenceCode}`}
        meta={<div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}><StatusBadge status={applicant.status} /><span style={{ color: tokens.textSecondary }}>Submitted {formatDate(applicant.submittedAt)}</span><span style={{ color: tokens.textMuted }}>Job: {applicant.jobStatus}</span></div>}
        actions={review ? (
          <Button variant="outlined" component={RouterLink} to={detailPath}>Back to applicant</Button>
        ) : (
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            {canUseNotes && <Button variant="outlined" component={RouterLink} to={`${detailPath}/notes`}>Internal notes</Button>}
            {canUseScorecard && <Button variant="outlined" component={RouterLink} to={scorecardPath}>Human scorecard</Button>}
            <Button variant="outlined" component={RouterLink} to="/applicants">Back to inbox</Button>
          </Box>
        )}
      />

      {review ? (
        <Section title={reviewTitle} id={`product-applicant-${review}`}>
          {!canUseReview || !user ? (
            <Callout variant="warning" role="alert" title={`${reviewTitle} access denied`}>
              You do not have permission to use this feature for this application.
            </Callout>
          ) : API_MODE === 'real' ? (
            <Callout variant="info" role="status" title={`${reviewTitle} unavailable`}>
              This feature is waiting for its backend API.
            </Callout>
          ) : (
            <Suspense fallback={<p role="status">Loading review…</p>}>
              <MockApplicantReview key={`${applicant.id}:${user.id}:${review}`} applicant={applicant} user={user} panel={review} />
            </Suspense>
          )}
        </Section>
      ) : <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0,1.4fr) minmax(280px,0.8fr)' }, gap: 2.5, alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 20 }}>
          <Section title="Matching result" id="product-applicant-matching">
            <Surface><MatchingResult applicant={applicant} /></Surface>
          </Section>

          {API_MODE === 'real' ? (
            <ProductApplicantStatus applicant={applicant} onReload={() => setRefreshKey((current) => current + 1)} />
          ) : null}
          <Section title="Screening answers" id="product-applicant-answers">
            <Surface>
              {applicant.answers.length ? (
                <dl style={{ display: 'grid', gap: 16, margin: 0 }}>
                  {applicant.answers.map((answer) => (
                    <div key={answer.questionId}>
                      <dt style={{ fontWeight: 600, fontSize: 14 }}>{answer.prompt}</dt>
                      <dd style={{ margin: '5px 0 0', color: tokens.textSecondary, lineHeight: 1.65, whiteSpace: 'pre-wrap' }}>{answer.answer || 'No answer provided.'}</dd>
                    </div>
                  ))}
                </dl>
              ) : <p style={{ margin: 0, color: tokens.textSecondary }}>No screening answers were returned.</p>}
            </Surface>
          </Section>
        </div>

        <div style={{ display: 'grid', gap: 20 }}>
          <Section title="Candidate" id="product-applicant-candidate">
            <Surface>
              <dl style={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0,1fr)', gap: '10px 16px', margin: 0, overflowWrap: 'anywhere' }}>
                <dt style={{ color: tokens.textSecondary }}>Email</dt><dd style={{ margin: 0 }}>{applicant.email}</dd>
                <dt style={{ color: tokens.textSecondary }}>Phone</dt><dd style={{ margin: 0 }}>{applicant.phone}</dd>
                <dt style={{ color: tokens.textSecondary }}>Application</dt><dd style={{ margin: 0, fontFamily: 'monospace' }}>{applicant.id}</dd>
                <dt style={{ color: tokens.textSecondary }}>Job</dt><dd style={{ margin: 0 }}>{applicant.jobTitle}</dd>
              </dl>
            </Surface>
          </Section>

          <Section title="Private CV" id="product-applicant-cv">
            <Surface>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <DescriptionOutlinedIcon sx={{ fontSize: 20, color: tokens.textSecondary }} />
                <div>
                  <div style={{ fontSize: 14, fontWeight: 500 }}>{applicant.cv.filename}</div>
                  <div style={{ fontSize: 12.5, color: tokens.textMuted }}>{applicant.cv.sizeBytes.toLocaleString()} bytes</div>
                </div>
              </div>
              {applicant.permissions.canViewCv ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
                  <Button variant="outlined" size="small" disabled={cvBusy !== null} onClick={() => void requestCv('view')}>{cvBusy === 'view' ? 'Loading PDF…' : 'View CV'}</Button>
                  <Button variant="text" size="small" disabled={cvBusy !== null} onClick={() => void requestCv('download')}>{cvBusy === 'download' ? 'Preparing download…' : 'Download CV'}</Button>
                </div>
              ) : <p role="status" style={{ margin: '12px 0 0', color: tokens.textSecondary }}>Your account cannot view this CV.</p>}
              {cvError ? <div style={{ marginTop: 12 }}><Callout variant="error" role="alert" title={errorTitle(cvError)}>{cvError instanceof Error ? cvError.message : 'The CV request failed.'}</Callout></div> : null}
              {cvPreviewUrl ? (
                <div style={{ marginTop: 16 }}>
                  <h3 style={{ fontSize: 14, margin: '0 0 8px' }}>CV preview</h3>
                  <iframe title={`CV preview for ${applicant.fullName}`} src={cvPreviewUrl} style={{ width: '100%', minHeight: 480, border: `1px solid ${tokens.border}`, borderRadius: 8 }} />
                </div>
              ) : null}
            </Surface>
          </Section>
        </div>
      </Box>}
    </HrShell>
  );
}
