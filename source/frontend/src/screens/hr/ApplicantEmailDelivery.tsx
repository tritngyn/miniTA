import { useCallback, useEffect, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import { applicationEmailDeliveryApi, type EmailDeliveryStatus } from '../../api/applicationEmailDelivery';
import { ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthProvider';
import { Callout } from '../../components/Callout';
import { Section } from '../../components/PageHeader';
import { Surface } from '../../components/Surface';

export function ApplicantEmailDelivery({ applicationId }: { applicationId: string }) {
  const { csrfToken, refreshSession } = useAuth();
  const [status, setStatus] = useState<EmailDeliveryStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pendingRequest = useRef<AbortController | null>(null);

  const requestDelivery = useCallback(async (resendToken?: string) => {
    if (pendingRequest.current) return;

    const controller = new AbortController();
    const { signal } = controller;
    pendingRequest.current = controller;
    setBusy(true);
    setError(null);

    try {
      if (resendToken) {
        try {
          await applicationEmailDeliveryApi.resend(applicationId, resendToken, signal);
          if (!signal.aborted) setStatus('Queued');
          return;
        } catch (cause) {
          if (!(cause instanceof ApiError && cause.status === 409 && cause.code === 'EMAIL_RESEND_NOT_ALLOWED')) {
            throw cause;
          }
        }
      }

      const result = await applicationEmailDeliveryApi.get(applicationId, signal);
      if (!signal.aborted) setStatus(result.emailDeliveryStatus);
    } catch (cause) {
      if (signal.aborted) return;
      setStatus(null);
      setError(cause instanceof Error ? cause.message : 'The email delivery request failed.');
      if (cause instanceof ApiError && cause.status === 401) void refreshSession();
    } finally {
      if (pendingRequest.current === controller) {
        pendingRequest.current = null;
        setBusy(false);
      }
    }
  }, [applicationId, refreshSession]);

  useEffect(() => {
    void requestDelivery();
    return () => {
      pendingRequest.current?.abort();
      pendingRequest.current = null;
    };
  }, [requestDelivery]);

  useEffect(() => {
    // The worker can report Unknown while SMTP is still in progress.
    if (status !== 'Queued' && status !== 'Unknown') return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void requestDelivery();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [status, requestDelivery]);

  const canResend = status === 'Failed' && !busy && Boolean(csrfToken);

  return (
    <Section title="Email delivery" id="product-applicant-email-delivery">
      <Surface>
        <Box sx={{ display: 'grid', gap: 1.5 }}>
          <p role="status" style={{ margin: 0 }}>{status ?? (error ? 'Unavailable' : 'Loading email delivery status…')}</p>
          {error && <Callout variant="error" role="alert" title="Email delivery request failed">{error}</Callout>}
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            <Button variant="outlined" size="small" disabled={!canResend} onClick={() => {
              if (canResend && csrfToken) void requestDelivery(csrfToken);
            }}>Resend</Button>
            <Button variant="text" size="small" disabled={busy} onClick={() => void requestDelivery()}>Refresh status</Button>
          </Box>
        </Box>
      </Surface>
    </Section>
  );
}
