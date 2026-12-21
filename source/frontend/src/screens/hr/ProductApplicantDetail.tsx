import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import useMediaQuery from '@mui/material/useMediaQuery';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import { API_MODE } from '../../api/config';
import { ApiError } from '../../api/client';
import { APPLICANT_STATUS_CHANGED_EVENT, applicantReviewApi } from '../../api/applicantReviewApi';
import type { ApplicantDetail as ApplicantDetailResponse, ApplicationStatus, StatusHistoryItem } from '../../api/applicantReviewTypes';
import type { CriterionType } from '../../api/types';
import { useAuth } from '../../auth/AuthProvider';
import { Callout } from '../../components/Callout';
import { HrShell } from '../../components/AppShell';
import { PageHeader, Section } from '../../components/PageHeader';
import { StatusBadge } from '../../components/StatusBadge';
import { Surface } from '../../components/Surface';
import { tokens } from '../../theme';
import { formatDate } from '../../data/store';
import { ApplicantEmailDelivery } from './ApplicantEmailDelivery';
import { ApplicantStatusForm } from './StatusUpdate';
import type { ApplicantReviewPanel } from './MockApplicantReview';

const MockApplicantReview = lazy(() => import('./MockApplicantReview'));
const RealApplicantReview = lazy(() => import('./RealApplicantReview'));

const CRITERION_TYPE_LABELS: Record<CriterionType, string> = {
  required_skill: 'Required skill',
  preferred_skill: 'Preferred skill',
  experience: 'Experience',
};

function errorTitle(error: unknown) {
  if (error instanceof ApiError && error.status === 401) return 'Your session has expired';
  if (error instanceof ApiError && error.status === 403) return 'Applicant access denied';
  if (error instanceof ApiError && error.status === 404) return 'Applicant not found';
  return 'Could not load this applicant';
}

function MatchingResult({ applicant, refresh }: { applicant: ApplicantDetailResponse; refresh: () => void }) {
  const { csrfToken } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const review = applicant.matchingReview;

  useEffect(() => {
    if (!review?.queued) return;
    const timer = window.setInterval(refresh, 3000);
    return () => window.clearInterval(timer);
  }, [review?.queued, refresh]);

  async function submit(criterionId?: string, accepted = false) {
    if (!csrfToken || busy || !review || review.queued) return;
    setBusy(true);
    setError('');
    try {
      const decision = criterionId && review.resultId
        ? { criterionId, accepted, resultId: review.resultId } : undefined;
      await applicantReviewApi.updateMatching(applicant.id, csrfToken, decision);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update matching.');
    } finally {
      refresh();
      setBusy(false);
    }
  }

  const controls = review && (
    <Button size="small" sx={{ ml: 'auto' }} variant="outlined" disabled={busy || review.queued}
      onClick={() => void submit()}>
      {review.queued ? 'Matching queued…' : 'Run matching again'}
    </Button>
  );
  const feedback = error && <p role="alert">{error}</p>;
  const history = review && review.history.length > 0 && (
    <details style={{ paddingBlock: 12, borderTop: `1px solid ${tokens.border}` }}>
      <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Review history ({review.history.length})</summary>
      {[...review.history].reverse().map(entry => (
        <div key={entry.at} style={{ marginTop: 12, overflowWrap: 'anywhere' }}>
          <strong>{entry.label} · {entry.accepted ? 'Accepted' : 'Rejected'}</strong>
          <div>{entry.reviewer} · {historyDateTime.format(new Date(entry.at))}</div>
          <q>{entry.quote}</q>
          <div>{entry.reason}</div>
        </div>
      ))}
    </details>
  );
  const rubricLabel = `Rubric v${applicant.rubricVersion ?? 1}`;
  if (applicant.matchState === 'Pending') {
    return (
      <>
        <Callout variant="info" role="status" title="Matching is pending">
          Matching score: N/A · {rubricLabel}
        </Callout>
        {controls}
        {feedback}
      </>
    );
  }
  if (applicant.matchState === 'Failed') {
    return (
      <>
        <Callout variant="warning" role="status" title="Matching failed">
          Matching score: N/A · {rubricLabel}
        </Callout>
        {controls}
        {feedback}
        {history}
      </>
    );
  }
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <strong className="tabular" style={{ fontSize: 32 }}>{applicant.matchScore === null ? 'N/A' : `${applicant.matchScore}%`}</strong>
        <span style={{ color: tokens.textSecondary }}>Completed · {rubricLabel}</span>
        {controls}
      </div>
      {feedback}
      {review?.state === 'Unavailable' && (
        <Callout variant="warning" title="AI unavailable">Showing keyword matches only. Run matching again to retry.</Callout>
      )}
      {applicant.evidence.length === 0 ? (
        <p style={{ margin: '4px 0 0', color: tokens.textMuted, fontSize: 13 }}>No criterion evidence was returned.</p>
      ) : (
        <ol aria-label="Criterion evidence" style={{ margin: '12px 0 0', padding: 0, listStyle: 'none' }} role="list">
          {applicant.evidence.map((criterion) => {
            const proposal = review?.suggestions[criterion.criterionId];
            const pending = proposal && !proposal.decision;
            const matched = criterion.outcome === 'Matched';
            const label = proposal ? 'AI Evidence' : matched ? (review ? 'Keyword Match' : 'Matched') : 'Missing';
            return (
              <li key={criterion.criterionId} style={{ padding: '12px 0', borderTop: `1px solid ${tokens.border}`, overflowWrap: 'anywhere' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                  <h3 style={{ margin: 0, fontSize: 15 }}>{criterion.criterionLabel}</h3>
                  <Box component="span" sx={{ fontSize: 12, fontWeight: 600, borderRadius: 1, px: 1, py: 0.3,
                    bgcolor: pending ? '#fff3cd' : matched ? '#dff5ec' : '#eef1f5',
                    color: pending ? '#814600' : matched ? '#065946' : '#434d60' }}>
                    {label}{proposal && ` · ${proposal.decision ?? 'Needs Review'}`}
                  </Box>
                </Box>
                <p style={{ margin: '4px 0 0', color: tokens.textSecondary, fontSize: 13 }}>
                  {CRITERION_TYPE_LABELS[criterion.criterionType]} · Weight {criterion.weightPercent}% · <strong>{pending ? 'Awaiting decision' : criterion.outcome}</strong>
                </p>
                {proposal ? (
                  <Box sx={{ mt: 1, p: 1.5, borderRadius: 1.5, bgcolor: '#f5f7fc', color: '#263652' }}>
                    <q>{proposal.quote}</q>
                    <p style={{ fontSize: 13, margin: '8px 0 0' }}>{proposal.reason}</p>
                    {pending && (
                      <Box sx={{ display: 'flex', gap: 1, mt: 1.5, flexWrap: 'wrap' }}>
                        <Button size="small" variant="contained" disabled={busy || review?.queued}
                          onClick={() => void submit(criterion.criterionId, true)}>Accept (+{criterion.weightPercent}%)</Button>
                        <Button size="small" variant="outlined" disabled={busy || review?.queued}
                          onClick={() => void submit(criterion.criterionId, false)}>Reject</Button>
                      </Box>
                    )}
                  </Box>
                ) : criterion.evidenceNotFound || !criterion.evidenceExcerpt ? (
                  <p style={{ margin: '8px 0 0', color: tokens.textMuted }}>No evidence found.</p>
                ) : (
                  <blockquote style={{ margin: '8px 0 0', paddingInlineStart: 12, borderInlineStart: `2px solid ${tokens.border}`, whiteSpace: 'pre-wrap' }}>
                    {criterion.evidenceExcerpt}
                  </blockquote>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {history}
      <p style={{ margin: '4px 0 0', color: tokens.textMuted, fontSize: 13 }}>Matching supports human review. The application status is decided separately.</p>
    </>
  );
}

const historyDateTime = new Intl.DateTimeFormat('en', {
  year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

function ApplicantStatusHistory({ items, error, onRetry }: {
  items: StatusHistoryItem[] | null;
  error: unknown;
  onRetry: () => void;
}) {
  return (
    <Section title="Status history" id="product-applicant-status-history">
      <Surface>
        {error ? (
          <>
            <Callout variant="error" role="alert" title="Could not load status history">
              {error instanceof Error ? error.message : 'The status history request failed.'}
            </Callout>
            <Button sx={{ mt: 1 }} variant="outlined" onClick={onRetry}>Retry history</Button>
          </>
        ) : items === null ? <p role="status">Loading status history…</p> : items.length === 0 ? (
          <p style={{ margin: 0, color: tokens.textSecondary }}>No status changes yet.</p>
        ) : (
          <Box component="ol" sx={{ listStyle: 'none', p: 0, m: 0, '& li + li': { borderTop: `1px solid ${tokens.border}`, pt: 1.5, mt: 1.5 } }}>
            {items.map((item) => (
              <li key={item.id}>
                <strong>{item.fromStatus} → {item.toStatus}</strong>
                <div style={{ marginTop: 4, color: tokens.textSecondary }}>
                  {item.changedByName} · <time dateTime={item.changedAt}>{historyDateTime.format(new Date(item.changedAt))}</time>
                </div>
              </li>
            ))}
          </Box>
        )}
      </Surface>
    </Section>
  );
}

type StatusFeedback = { status: ApplicationStatus } | { error: unknown };

export function ProductApplicantDetail({ review }: { review?: ApplicantReviewPanel }) {
  const { applicationId } = useParams<{ applicationId: string }>();
  const { user } = useAuth();
  return (
    <ApplicantDetailContent
      key={JSON.stringify([applicationId, user?.id, user?.role, review])}
      applicationId={applicationId}
      review={review}
    />
  );
}

function ApplicantDetailContent({ applicationId, review }: {
  applicationId?: string;
  review?: ApplicantReviewPanel;
}) {
  const { user, csrfToken, refreshSession } = useAuth();
  const [applicant, setApplicant] = useState<ApplicantDetailResponse | null>(null);
  const latestApplicant = useRef<ApplicantDetailResponse | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const refreshPending = useRef(false);
  const [history, setHistory] = useState<StatusHistoryItem[] | null>(null);
  const [historyError, setHistoryError] = useState<unknown>(null);
  const [statusFeedback, setStatusFeedback] = useState<StatusFeedback | null>(null);
  const [savingStatus, setSavingStatus] = useState(false);
  const statusSaveLock = useRef(false);
  const [cvBusy, setCvBusy] = useState<'view' | 'download' | null>(null);
  const [cvError, setCvError] = useState<unknown>(null);
  const [cvPreviewUrl, setCvPreviewUrl] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const cvRequest = useRef<AbortController | null>(null);
  const fullScreenCv = useMediaQuery('(max-width: 600px)');

  const closeCvPreview = useCallback(() => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setCvPreviewUrl(null);
    setCvError(null);
  }, []);

  const refreshApplicant = useCallback(() => {
    if (refreshPending.current) return;
    refreshPending.current = true;
    setRefreshing(true);
    setRefreshKey((current) => current + 1);
  }, []);

  useEffect(() => {
    // Mock assignments and saved reviews live in this tab. Save rechecks mock scope.
    if (review && API_MODE === 'mock') return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !statusSaveLock.current) refreshApplicant();
    };
    window.addEventListener('focus', handleVisibilityChange);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('focus', handleVisibilityChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [review, refreshApplicant]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    refreshPending.current = true;
    setLoadError(null);
    setHistoryError(null);
    setCvError(null);
    setCvBusy(null);
    setCvPreviewUrl(null);
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    if (!applicationId) {
      refreshPending.current = false;
      setLoadError(new ApiError(404, { code: 'APPLICATION_NOT_FOUND', message: 'The applicant was not found.' }));
      return () => { active = false; controller.abort(); };
    }
    const options = { mockUser: user, signal: controller.signal };
    applicantReviewApi.get(applicationId, options).then((result) => {
      if (!active) return;
      latestApplicant.current = result;
      setApplicant(result);
      if (review) return;
      void applicantReviewApi.getStatusHistory(applicationId, options).then((response) => {
        if (active) setHistory(response.items);
      }).catch((cause: unknown) => {
        if (active) {
          setHistory(null);
          setHistoryError(cause);
          if (API_MODE === 'real' && cause instanceof ApiError && cause.status === 401) void refreshSession();
        }
      });
    }).catch((cause: unknown) => {
      if (active) {
        latestApplicant.current = null;
        setApplicant(null);
        setHistory(null);
        setLoadError(cause);
        if (API_MODE === 'real' && cause instanceof ApiError && cause.status === 401) void refreshSession();
      }
    }).finally(() => {
      if (active) {
        refreshPending.current = false;
        setRefreshing(false);
      }
    });
    return () => {
      active = false;
      controller.abort();
      cvRequest.current?.abort();
      cvRequest.current = null;
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, [applicationId, refreshKey, review, user?.id, refreshSession]);

  const canUpdateStatus = user?.role === 'Recruiter' && Boolean(applicant?.permissions.canUpdateStatus && applicant.permissions.allowedTransitions.length);

  const confirmStatus = async (status: ApplicationStatus) => {
    const current = latestApplicant.current;
    if (!applicationId || user?.role !== 'Recruiter' || !current?.permissions.canUpdateStatus ||
      !current.permissions.allowedTransitions.includes(status) || refreshPending.current || statusSaveLock.current) return;
    if (!csrfToken) {
      setStatusFeedback({ error: new Error('Your session is missing its CSRF token. Sign in again to change the status.') });
      return false;
    }
    statusSaveLock.current = true;
    setSavingStatus(true);
    setStatusFeedback(null);
    try {
      const result = await applicantReviewApi.updateStatus(applicationId, {
        expectedStatus: current.status, status, confirmed: true,
      }, csrfToken, { mockUser: user });
      setStatusFeedback({ status: result.status });
      refreshApplicant();
      window.dispatchEvent(new Event(APPLICANT_STATUS_CHANGED_EVENT));
      return true;
    } catch (error) {
      setStatusFeedback({ error });
      if (error instanceof ApiError) {
        if ([403, 404, 409].includes(error.status)) refreshApplicant();
        if (error.status === 409) window.dispatchEvent(new Event(APPLICANT_STATUS_CHANGED_EVENT));
        if (API_MODE === 'real' && error.status === 401) void refreshSession();
      }
      return false;
    } finally {
      statusSaveLock.current = false;
      setSavingStatus(false);
    }
  };

  const requestCv = async (mode: 'view' | 'download') => {
    if (!applicationId || !applicant?.permissions.canViewCv || refreshPending.current || cvRequest.current) return;
    const controller = new AbortController();
    cvRequest.current = controller;
    setCvBusy(mode);
    setCvError(null);
    try {
      const result = await applicantReviewApi.getCv(applicationId, mode === 'download', {
        mockUser: user,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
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
      if (controller.signal.aborted) return;
      setCvError(cause);
      if (API_MODE === 'real' && cause instanceof ApiError && cause.status === 401) void refreshSession();
    } finally {
      if (cvRequest.current === controller) {
        cvRequest.current = null;
        setCvBusy(null);
      }
    }
  };

  if (!applicant && !loadError) {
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
          <Button variant="outlined" onClick={refreshApplicant}>Try again</Button>
          <Button variant="text" component={RouterLink} to="/applicants">Back to inbox</Button>
        </div>
      </HrShell>
    );
  }

  const detailPath = `/applicants/${encodeURIComponent(applicant.id)}`;
  const statusError = statusFeedback && 'error' in statusFeedback ? statusFeedback.error : null;
  const conflict = statusError instanceof ApiError && statusError.status === 409;
  const statusHistory = <ApplicantStatusHistory items={history} error={historyError} onRetry={refreshApplicant} />;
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

      {!review && user?.role === 'Recruiter' && (
        <Box sx={{ mb: 3 }}>
          {statusFeedback && 'status' in statusFeedback ? (
            <Callout variant="success" role="status" title="Status saved">Status updated to {statusFeedback.status}.</Callout>
          ) : null}
          {statusError ? (
            <Callout variant={conflict ? 'warning' : 'error'} role="alert" title={conflict ? 'Status update conflict' : 'Could not update status'}>
              {conflict ? 'Review the current status and choose a valid transition before trying again.'
                : statusError instanceof Error ? statusError.message : 'The status update request failed.'}
            </Callout>
          ) : null}
          <ApplicantStatusForm
            applicant={applicant}
            canUpdateStatus={canUpdateStatus}
            busy={savingStatus}
            refreshing={refreshing}
            fieldError={statusError instanceof ApiError ? statusError.fieldErrors.status ?? statusError.fieldErrors.expectedStatus : undefined}
            onConfirm={confirmStatus}
          />
        </Box>
      )}

      {review ? (
        <Section title={reviewTitle} id={`product-applicant-${review}`}>
          {!canUseReview || !user ? (
            <Callout variant="warning" role="alert" title={`${reviewTitle} access denied`}>
              You do not have permission to use this feature for this application.
            </Callout>
          ) : (
            <Suspense fallback={<p role="status">Loading review…</p>}>
              {API_MODE === 'real'
                ? <RealApplicantReview key={[applicant.id, user.id, review].join(':')} applicant={applicant} user={user} panel={review} />
                : <MockApplicantReview key={[applicant.id, user.id, review].join(':')} applicant={applicant} user={user} panel={review} />}
            </Suspense>
          )}
        </Section>
      ) : <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0,1.4fr) minmax(280px,0.8fr)' }, gap: 2.5, alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 20 }}>
          <Section title="Matching result" id="product-applicant-matching">
            <Surface><MatchingResult applicant={applicant} refresh={refreshApplicant} /></Surface>
          </Section>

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
          {statusHistory}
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

          {API_MODE === 'real' && user?.role === 'Recruiter' && (
            <ApplicantEmailDelivery key={applicant.id} applicationId={applicant.id} />
          )}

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
                  <Button variant="outlined" size="small" aria-haspopup="dialog" aria-disabled={cvBusy !== null || refreshing} onClick={() => void requestCv('view')}>{cvBusy === 'view' ? 'Loading PDF…' : 'View CV'}</Button>
                  <Button variant="text" size="small" disabled={cvBusy !== null || refreshing} onClick={() => void requestCv('download')}>{!cvPreviewUrl && cvBusy === 'download' ? 'Preparing download…' : 'Download CV'}</Button>
                </div>
              ) : <p role="status" style={{ margin: '12px 0 0', color: tokens.textSecondary }}>Your account cannot view this CV.</p>}
              {!cvPreviewUrl && cvError ? <div style={{ marginTop: 12 }}><Callout variant="error" role="alert" title={errorTitle(cvError)}>{cvError instanceof Error ? cvError.message : 'The CV request failed.'}</Callout></div> : null}
              <Dialog open={Boolean(cvPreviewUrl)} onClose={closeCvPreview} aria-labelledby="cv-preview-heading" fullScreen={fullScreenCv} fullWidth maxWidth="lg">
                <DialogTitle id="cv-preview-heading" sx={{ overflowWrap: 'anywhere' }}>{`CV preview for ${applicant.fullName}`}</DialogTitle>
                <DialogContent dividers sx={{ display: 'flex', flexDirection: 'column', gap: 1, p: { xs: 1, sm: 2 } }}>
                  {cvError ? <Callout variant="error" role="alert" title={errorTitle(cvError)}>{cvError instanceof Error ? cvError.message : 'The CV request failed.'}</Callout> : null}
                  {cvPreviewUrl && (
                    <Box component="iframe" title={`CV preview for ${applicant.fullName}`} src={cvPreviewUrl}
                      sx={{ width: '100%', height: { xs: '100%', sm: 'min(70dvh, 880px)' }, border: 0, background: tokens.canvas }}
                    />
                  )}
                </DialogContent>
                <DialogActions>
                  <Button onClick={() => void requestCv('download')} aria-disabled={cvBusy !== null || refreshing}>
                    {cvBusy === 'download' ? 'Preparing download…' : 'Download CV'}
                  </Button>
                  <Button onClick={closeCvPreview} variant="outlined" autoFocus>Close</Button>
                </DialogActions>
              </Dialog>
            </Surface>
          </Section>
        </div>
      </Box>}
    </HrShell>
  );
}
