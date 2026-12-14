import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import { API_MODE } from '../../api/config';
import { ApiError } from '../../api/client';
import { applicantReviewApi } from '../../api/applicantReviewApi';
import type { ApplicantDetail as ApplicantDetailResponse } from '../../api/applicantReviewTypes';
import type { CriterionType } from '../../api/types';
import { useAuth } from '../../auth/AuthProvider';
import { Callout } from '../../components/Callout';
import { HrShell } from '../../components/AppShell';
import { PageHeader, Section } from '../../components/PageHeader';
import { StatusBadge } from '../../components/StatusBadge';
import { Surface } from '../../components/Surface';
import { tokens } from '../../theme';
import { formatDate } from '../../data/store';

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

function MatchingResult({ applicant }: { applicant: ApplicantDetailResponse }) {
  if (applicant.matchState === 'Pending') {
    return <Callout variant="info" role="status" title="Matching is pending">Matching score: N/A</Callout>;
  }
  if (applicant.matchState === 'Failed') {
    return <Callout variant="warning" role="status" title="Matching failed">Matching score: N/A</Callout>;
  }
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
        <strong className="tabular" style={{ fontSize: 32 }}>{applicant.matchScore === null ? 'N/A' : `${applicant.matchScore}%`}</strong>
        <span style={{ color: tokens.textSecondary }}>Completed</span>
      </div>
      {applicant.evidence.length === 0 ? (
        <p style={{ margin: '4px 0 0', color: tokens.textMuted, fontSize: 13 }}>No criterion evidence was returned.</p>
      ) : (
        <ol aria-label="Criterion evidence" style={{ margin: '12px 0 0', padding: 0, listStyle: 'none' }} role="list">
          {applicant.evidence.map((criterion) => (
            <li key={criterion.criterionId} style={{ padding: '12px 0', borderTop: `1px solid ${tokens.border}`, overflowWrap: 'anywhere' }}>
              <h3 style={{ margin: 0, fontSize: 14 }}>{criterion.criterionLabel}</h3>
              <p style={{ margin: '4px 0 0', color: tokens.textSecondary, fontSize: 13 }}>
                {CRITERION_TYPE_LABELS[criterion.criterionType]} · Weight {criterion.weightPercent}% · <strong>{criterion.outcome}</strong>
              </p>
              {criterion.evidenceNotFound || !criterion.evidenceExcerpt ? (
                <p style={{ margin: '8px 0 0', color: tokens.textMuted }}>No evidence found.</p>
              ) : (
                <blockquote style={{ margin: '8px 0 0', paddingInlineStart: 12, borderInlineStart: `2px solid ${tokens.border}`, whiteSpace: 'pre-wrap' }}>
                  {criterion.evidenceExcerpt}
                </blockquote>
              )}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

export function ProductApplicantDetail() {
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
  }, []);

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
  }, [applicationId, retryKey, refreshKey, user?.id, refreshSession]);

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

  return (
    <HrShell breadcrumb={<span><RouterLink to="/applicants">Applicants</RouterLink> / {applicant.referenceCode}</span>}>
      <PageHeader
        title={applicant.fullName}
        description={`${applicant.jobTitle} · Application ${applicant.referenceCode}`}
        meta={<div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}><StatusBadge status={applicant.status} /><span style={{ color: tokens.textSecondary }}>Submitted {formatDate(applicant.submittedAt)}</span><span style={{ color: tokens.textMuted }}>Job: {applicant.jobStatus}</span></div>}
        actions={<Button variant="outlined" component={RouterLink} to="/applicants">Back to inbox</Button>}
      />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0,1.4fr) minmax(280px,0.8fr)' }, gap: 2.5, alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 20 }}>
          <Section title="Matching result" id="product-applicant-matching">
            <Surface><MatchingResult applicant={applicant} /></Surface>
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
      </Box>
    </HrShell>
  );
}
