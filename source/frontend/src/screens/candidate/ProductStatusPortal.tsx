import { useEffect, useState, type ReactNode } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import { ApiError } from '../../api/client';
import { trackingApi } from '../../api/tracking';
import type { TrackingResponse } from '../../api/types';
import { CandidateShell } from '../../components/AppShell';
import { Callout } from '../../components/Callout';
import { StageRail } from '../../components/StageRail';
import { JobStatusBadge, StatusBadge } from '../../components/StatusBadge';
import { DetailList, Surface } from '../../components/Surface';
import { formatDate } from '../../data/store';
import type { ApplicationStatus } from '../../data/types';
import { statusStyle, tokens } from '../../theme';
import { ProductLinkUnavailable } from './LinkUnavailable';

type TrackingResult =
  | { kind: 'success'; profile: TrackingResponse }
  | { kind: 'unavailable'; reason: 'invalid' | 'expired' }
  | { kind: 'error'; network: boolean };

function trackingFailure(error: unknown): TrackingResult {
  if (error instanceof ApiError && error.status === 404 && error.code === 'INVALID_TRACKING_LINK') {
    return { kind: 'unavailable', reason: 'invalid' };
  }
  if (error instanceof ApiError && error.status === 410 && error.code === 'TRACKING_LINK_EXPIRED') {
    return { kind: 'unavailable', reason: 'expired' };
  }
  return { kind: 'error', network: error instanceof ApiError && error.code === 'NETWORK_ERROR' };
}

function trackingResult(response: TrackingResponse): TrackingResult {
  if (
    typeof response?.referenceCode !== 'string' ||
    typeof response.officialStatus !== 'string' ||
    typeof response.fullName !== 'string' ||
    typeof response.email !== 'string' ||
    typeof response.phone !== 'string' ||
    !response.job ||
    typeof response.job.title !== 'string' ||
    !response.cv ||
    typeof response.cv.filename !== 'string'
  ) {
    return { kind: 'error', network: false };
  }
  return { kind: 'success', profile: response };
}

function isApplicationStatus(status: string): status is ApplicationStatus {
  return Object.prototype.hasOwnProperty.call(statusStyle, status);
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return 'Unknown size';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatExpiryTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '72 hours after it was sent';
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
}

function TrackingLayout({ children }: { children: ReactNode }) {
  return (
    <CandidateShell breadcrumb="Application profile">
      <Box sx={{ width: '100%', maxWidth: 760 }}>{children}</Box>
    </CandidateShell>
  );
}

export function ProductStatusPortal() {
  const location = useLocation();
  const token = new URLSearchParams(location.hash.slice(1)).get('token');
  const [attempt, setAttempt] = useState(0);
  const [lookup, setLookup] = useState<{ location: typeof location; result: TrackingResult } | null>(null);
  const [downloadingCv, setDownloadingCv] = useState(false);
  const [cvError, setCvError] = useState<string | null>(null);

  useEffect(() => {
    setCvError(null);
    if (!token?.trim()) return;
    const controller = new AbortController();
    const finish = (result: TrackingResult) => {
      if (!controller.signal.aborted) setLookup({ location, result });
    };

    void trackingApi.view({ token }, controller.signal).then(
      (response) => finish(trackingResult(response)),
      (error: unknown) => finish(trackingFailure(error)),
    );
    return () => controller.abort();
  }, [location, token, attempt]);

  if (!token?.trim()) {
    return (
      <TrackingLayout>
        <Callout variant="info" title="Open the tracking link from your email">
          Use the link in your application status email to view your application profile and current status.
        </Callout>
        <Button component={RouterLink} to="/candidate/tracking/unavailable" variant="outlined" sx={{ mt: 2 }}>
          Find your applications
        </Button>
      </TrackingLayout>
    );
  }

  const result = lookup?.location === location ? lookup.result : null;
  if (!result) {
    return (
      <TrackingLayout>
        <p role="status">Loading application profile…</p>
      </TrackingLayout>
    );
  }
  if (result.kind === 'unavailable') {
    return <ProductLinkUnavailable reason={result.reason} expiredToken={result.reason === 'expired' ? token : undefined} />;
  }
  if (result.kind === 'error') {
    return (
      <TrackingLayout>
        <Callout variant="error" role="alert" title="Could not load application profile">
          {result.network
            ? 'Check your internet connection and try again.'
            : 'Application tracking is temporarily unavailable. Try again.'}
        </Callout>
        <Button
          variant="outlined"
          sx={{ mt: 2 }}
          onClick={() => {
            setLookup(null);
            setAttempt((current) => current + 1);
          }}
        >
          Try again
        </Button>
      </TrackingLayout>
    );
  }

  const { profile } = result;
  const status = isApplicationStatus(profile.officialStatus) ? profile.officialStatus : null;
  const isClosedJob = profile.job.status === 'Closed';

  const handleDownloadCv = async () => {
    if (!token?.trim() || downloadingCv) return;
    setDownloadingCv(true);
    setCvError(null);
    try {
      const { blob, filename } = await trackingApi.downloadCv(
        { token },
        profile.cv.filename || 'cv.pdf',
      );
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404 && cause.code === 'INVALID_TRACKING_LINK') {
        setLookup({ location, result: { kind: 'unavailable', reason: 'invalid' } });
        return;
      }
      if (cause instanceof ApiError && cause.status === 410 && cause.code === 'TRACKING_LINK_EXPIRED') {
        setLookup({ location, result: { kind: 'unavailable', reason: 'expired' } });
        return;
      }
      setCvError(
        cause instanceof Error
          ? cause.message
          : 'Could not download your submitted CV. Try again.',
      );
    } finally {
      setDownloadingCv(false);
    }
  };

  return (
    <TrackingLayout>
      <Box component="header" sx={{ mb: 2.5 }}>
        <p style={{ margin: 0, fontSize: 13, color: tokens.textSecondary }}>
          Application profile · <span className="tabular">{profile.referenceCode}</span>
        </p>
        <Box
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 1.5,
            mt: 0.75,
          }}
        >
          <h1
            style={{
              margin: 0,
              fontSize: 'clamp(24px, 4vw, 28px)',
              fontWeight: 600,
              letterSpacing: '-0.02em',
              overflowWrap: 'anywhere',
            }}
          >
            {profile.job.title}
          </h1>
          {status ? <StatusBadge status={status} /> : <span>{profile.officialStatus}</span>}
          {isClosedJob ? <JobStatusBadge status="Closed" /> : null}
        </Box>
        <p style={{ margin: '6px 0 0', fontSize: 14, color: tokens.textSecondary }}>
          {profile.job.department} · {profile.job.location} · Submitted {formatDate(profile.submittedAt)}
        </p>
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2.5 }}>
        <Surface>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.25, mb: 0.75 }}>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Official status</h2>
            {status ? <StatusBadge status={status} /> : <span>{profile.officialStatus}</span>}
          </Box>
          <p style={{ margin: '0 0 16px', fontSize: 13.5, color: tokens.textSecondary }}>
            Only a recruiter can change this status.
          </p>
          {status ? <StageRail status={status} /> : null}
        </Surface>

        <section aria-labelledby="candidate-job-details-heading">
          <Surface>
            <h2
              id="candidate-job-details-heading"
              style={{ margin: '0 0 14px', fontSize: 17, fontWeight: 600 }}
            >
              Job details
            </h2>
            <DetailList
              rows={[
                { label: 'Position', value: profile.job.title },
                { label: 'Team / Department', value: profile.job.department },
                { label: 'Location', value: profile.job.location },
                { label: 'Employment type', value: profile.job.employmentType },
                { label: 'Submitted', value: formatDate(profile.submittedAt) },
                {
                  label: 'Posting status',
                  value: isClosedJob ? 'Closed (no longer accepting new applications)' : profile.job.status,
                },
              ]}
            />
            <Box sx={{ mt: 2, pt: 2, borderTop: `1px solid ${tokens.border}` }}>
              <h3 style={{ margin: '0 0 8px', fontSize: 14.5, fontWeight: 600 }}>Job description</h3>
              <p
                style={{
                  margin: 0,
                  fontSize: 14,
                  lineHeight: 1.7,
                  color: tokens.textSecondary,
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                }}
              >
                {profile.job.description}
              </p>
            </Box>
          </Surface>
        </section>

        <section aria-labelledby="candidate-submitted-cv-heading">
          <Surface>
            <h2
              id="candidate-submitted-cv-heading"
              style={{ margin: '0 0 14px', fontSize: 17, fontWeight: 600 }}
            >
              Submitted CV
            </h2>
            <Box
              sx={{
                display: 'flex',
                flexDirection: { xs: 'column', sm: 'row' },
                alignItems: { xs: 'flex-start', sm: 'center' },
                justifyContent: 'space-between',
                gap: 2,
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
                <DescriptionOutlinedIcon sx={{ fontSize: 22, color: tokens.textSecondary, flexShrink: 0 }} />
                <Box sx={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14.5, fontWeight: 500, overflowWrap: 'anywhere' }}>
                    {profile.cv.filename}
                  </div>
                  <div className="tabular" style={{ fontSize: 13, color: tokens.textMuted }}>
                    PDF · {formatFileSize(profile.cv.sizeBytes)} ({profile.cv.sizeBytes.toLocaleString()} bytes)
                  </div>
                </Box>
              </Box>
              <Button
                variant="outlined"
                startIcon={<DownloadOutlinedIcon />}
                disabled={downloadingCv}
                onClick={() => void handleDownloadCv()}
                sx={{ width: { xs: '100%', sm: 'auto' }, flexShrink: 0 }}
              >
                {downloadingCv ? 'Downloading…' : 'Download submitted CV'}
              </Button>
            </Box>
            {cvError ? (
              <Box sx={{ mt: 2 }}>
                <Callout variant="error" role="alert" title="CV download unavailable">
                  {cvError}
                </Callout>
              </Box>
            ) : null}
            <p style={{ margin: '12px 0 0', fontSize: 12.5, color: tokens.textMuted }}>
              Read-only copy of the CV you submitted with this application.
            </p>
          </Surface>
        </section>

        <section aria-labelledby="candidate-personal-info-heading">
          <Surface>
            <h2
              id="candidate-personal-info-heading"
              style={{ margin: '0 0 14px', fontSize: 17, fontWeight: 600 }}
            >
              Personal information
            </h2>
            <DetailList
              rows={[
                { label: 'Full name', value: profile.fullName },
                { label: 'Email', value: profile.email },
                { label: 'Phone', value: profile.phone },
                { label: 'Reference code', value: <span className="tabular">{profile.referenceCode}</span> },
              ]}
            />
            {profile.answers.length > 0 ? (
              <Box sx={{ mt: 2.5, pt: 2, borderTop: `1px solid ${tokens.border}` }}>
                <h3 style={{ margin: '0 0 12px', fontSize: 14.5, fontWeight: 600 }}>Screening answers</h3>
                <dl style={{ margin: 0, display: 'grid', gap: 14 }}>
                  {profile.answers.map((item) => (
                    <div key={item.questionId}>
                      <dt style={{ fontSize: 13.5, fontWeight: 500, color: tokens.ink }}>
                        {item.prompt}
                      </dt>
                      <dd
                        style={{
                          margin: '4px 0 0',
                          fontSize: 14,
                          lineHeight: 1.65,
                          color: tokens.textSecondary,
                          whiteSpace: 'pre-wrap',
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {item.answer}
                      </dd>
                    </div>
                  ))}
                </dl>
              </Box>
            ) : null}
          </Surface>
        </section>
      </Box>

      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px 16px',
          mt: 2.5,
          fontSize: 12.5,
          color: tokens.textMuted,
        }}
      >
        <span>This link expires {formatExpiryTimestamp(profile.linkExpiresAt)}.</span>
        <RouterLink to="/candidate/tracking/unavailable">Link expired or not working?</RouterLink>
      </Box>

      <p style={{ margin: '12px 0 0', fontSize: 12.5, color: tokens.textMuted }}>
        Only your submitted details and official status are shown here. Internal notes, scorecards,
        recommendations and matching results are never shared with candidates.
      </p>
    </TrackingLayout>
  );
}
