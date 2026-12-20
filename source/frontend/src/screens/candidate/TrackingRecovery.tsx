import { useEffect, useRef, useState, type FormEvent } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import { trackingApi } from '../../api/tracking';
import { Callout } from '../../components/Callout';
import { Field } from '../../components/FormField';
import { Surface } from '../../components/Surface';

export function TrackingRecovery({ expiredToken }: { expiredToken?: string }) {
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current) return;
    const email = String(new FormData(event.currentTarget).get('email') ?? '').trim();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(false);
    try {
      await trackingApi.requestRecovery(expiredToken ? { token: expiredToken } : { email }, controller.signal);
      if (!controller.signal.aborted) setAccepted(true);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  return (
    <Surface sx={{ mt: 2 }}>
      {accepted ? (
        <Callout variant="info" role="status" title="Check your email">
          If a matching application is found, we’ll email your tracking links. Check your spam folder too.
        </Callout>
      ) : (
        <Box component="form" onSubmit={(event) => void submit(event)} aria-busy={busy} sx={{ display: 'grid', gap: 2 }}>
          {!expiredToken && (
            <Field
              id="recovery-email"
              name="email"
              label="Email address you applied with"
              type="email"
              autoComplete="email"
              required
              disabled={busy}
              inputProps={{ maxLength: 255 }}
            />
          )}
          {error && <Callout variant="error" role="alert">Could not request tracking links. Try again.</Callout>}
          <Box>
            <Button type="submit" variant="contained" disabled={busy}>
              {busy ? 'Sending…' : expiredToken ? 'Send a new tracking link' : 'Send tracking links'}
            </Button>
          </Box>
        </Box>
      )}
    </Surface>
  );
}
