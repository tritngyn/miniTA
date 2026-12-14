import { useEffect, useState, type ReactNode } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import Button from '@mui/material/Button';
import { ApiError } from '../../api/client';
import { trackingApi } from '../../api/tracking';
import type { TrackingResponse } from '../../api/types';
import { CandidateShell } from '../../components/AppShell';
import { Callout } from '../../components/Callout';
import { StageRail } from '../../components/StageRail';
import { StatusBadge } from '../../components/StatusBadge';
import { Surface } from '../../components/Surface';
import type { ApplicationStatus } from '../../data/types';
import { statusStyle, tokens } from '../../theme';
import { ProductLinkUnavailable } from './LinkUnavailable';

type TrackingResult =
  | { kind: 'success'; referenceCode: string; officialStatus: string }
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
  if (typeof response?.referenceCode !== 'string' || typeof response.officialStatus !== 'string') {
    return { kind: 'error', network: false };
  }
  return { kind: 'success', referenceCode: response.referenceCode, officialStatus: response.officialStatus };
}

function isApplicationStatus(status: string): status is ApplicationStatus {
  return Object.prototype.hasOwnProperty.call(statusStyle, status);
}

function TrackingLayout({ children }: { children: ReactNode }) {
  return (
    <CandidateShell breadcrumb="Application status">
      <div style={{ maxWidth: 720 }}>{children}</div>
    </CandidateShell>
  );
}

export function ProductStatusPortal() {
  const location = useLocation();
  const token = new URLSearchParams(location.hash.slice(1)).get('token');
  const [attempt, setAttempt] = useState(0);
  const [lookup, setLookup] = useState<{ location: typeof location; result: TrackingResult } | null>(null);

  useEffect(() => {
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
          Use the link in your application status email to see your current status.
        </Callout>
        <Button component={RouterLink} to="/candidate/tracking/unavailable" variant="outlined" sx={{ mt: 2 }}>Recover your tracking link</Button>
      </TrackingLayout>
    );
  }

  const result = lookup?.location === location ? lookup.result : null;
  if (!result) {
    return <TrackingLayout><p role="status">Loading application status…</p></TrackingLayout>;
  }
  if (result.kind === 'unavailable') return <ProductLinkUnavailable reason={result.reason} />;
  if (result.kind === 'error') {
    return (
      <TrackingLayout>
        <Callout variant="error" role="alert" title="Could not load application status">
          {result.network ? 'Check your internet connection and try again.' : 'Application tracking is temporarily unavailable. Try again.'}
        </Callout>
        <Button variant="outlined" sx={{ mt: 2 }} onClick={() => {
          setLookup(null);
          setAttempt((current) => current + 1);
        }}>Try again</Button>
      </TrackingLayout>
    );
  }

  const { referenceCode, officialStatus } = result;
  const status = isApplicationStatus(officialStatus) ? officialStatus : null;
  return (
    <TrackingLayout>
      <p style={{ margin: 0, fontSize: 13, color: tokens.textSecondary }}>Application status</p>
      <h1 style={{ margin: '4px 0 20px', fontSize: 28, fontWeight: 600, letterSpacing: '-0.02em', overflowWrap: 'anywhere' }}>
        {referenceCode}
      </h1>
      <Surface>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Official status</h2>
          {status ? <StatusBadge status={status} /> : <span>{officialStatus}</span>}
        </div>
        <p style={{ margin: '0 0 16px', fontSize: 13.5, color: tokens.textSecondary }}>
          Only a recruiter can change this status.
        </p>
        {status ? <StageRail status={status} /> : null}
      </Surface>
    </TrackingLayout>
  );
}
